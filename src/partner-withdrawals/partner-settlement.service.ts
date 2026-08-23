import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { ConsolePrincipal } from '../console-access/console-principal';
import { uuidv7 } from '../core/uuidv7';
import { appendPartnerFinanceEntry, PartnerFinanceOwner } from '../persistence/partner-finance-ledger';
import { PostgresService, PostgresTransaction } from '../persistence/postgres.service';

type PartnerWithdrawalState = 'pending_approval' | 'approved' | 'manual_transfer_confirmed' | 'cancelled' | 'rejected';

export interface PartnerSettlementContext {
  principal: ConsolePrincipal;
  requestId: string;
  sourceIp?: string;
}

interface BalanceRow {
  available_amount_fen: string;
}

interface DestinationRow {
  id: string;
  destination_fingerprint: string;
  display_name: string;
  status: 'published' | 'disabled';
  created_at: Date;
}

interface WithdrawalRow {
  id: string;
  owner_type: 'agent' | 'channel_partner';
  agent_id: number | null;
  channel_partner_id: number | null;
  withdrawal_no: string;
  payout_destination_id: string;
  requested_amount_fen: string;
  currency: 'CNY';
  state: PartnerWithdrawalState;
  approved_at: Date | null;
  manual_transfer_confirmed_at: Date | null;
  cancelled_at: Date | null;
  cancellation_reason: string | null;
  rejected_at: Date | null;
  rejection_reason: string | null;
  created_at: Date;
  payout_destination_display_name: string;
  external_payout_recorded_at: Date | null;
}

function safeFen(value: string, field: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error(`Database returned an unsafe ${field}.`);
  return parsed;
}

function ownerFromPrincipal(principal: ConsolePrincipal): PartnerFinanceOwner {
  if (principal.subjectType === 'agent' && principal.agentId) return { ownerType: 'agent', agentId: principal.agentId };
  if (principal.subjectType === 'channel' && principal.channelPartnerId) {
    return { ownerType: 'channel_partner', channelPartnerId: principal.channelPartnerId };
  }
  throw new ForbiddenException({ code: 'PARTNER_WITHDRAWAL_SCOPE_REQUIRED' });
}

function ownerIds(owner: PartnerFinanceOwner): { agentId: string | null; channelPartnerId: string | null } {
  return owner.ownerType === 'agent'
    ? { agentId: owner.agentId, channelPartnerId: null }
    : { agentId: null, channelPartnerId: owner.channelPartnerId };
}

function withdrawalFromRow(row: WithdrawalRow, idempotentReplay: boolean) {
  return {
    id: row.id,
    ownerType: row.owner_type,
    withdrawalNo: row.withdrawal_no,
    payoutDestinationId: row.payout_destination_id,
    payoutDestinationDisplayName: row.payout_destination_display_name,
    requestedAmountFen: row.requested_amount_fen,
    currency: row.currency,
    state: row.state,
    approvedAt: row.approved_at?.toISOString() ?? null,
    manualTransferConfirmedAt: row.manual_transfer_confirmed_at?.toISOString() ?? null,
    cancelledAt: row.cancelled_at?.toISOString() ?? null,
    cancellationReason: row.cancellation_reason,
    rejectedAt: row.rejected_at?.toISOString() ?? null,
    rejectionReason: row.rejection_reason,
    externalPayoutRecordedAt: row.external_payout_recorded_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
    idempotentReplay,
  };
}

function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && (error as { code?: string }).code === '23505');
}

@Injectable()
export class PartnerSettlementService {
  constructor(private readonly postgres: PostgresService) {}

  async availableBalance(principal: ConsolePrincipal) {
    const owner = ownerFromPrincipal(principal);
    const ids = ownerIds(owner);
    const rows = await this.postgres.query<{ available_amount_fen: string; updated_at: Date }>(`
      SELECT available_amount_fen, updated_at
      FROM partner_withdrawable_balance
      WHERE owner_type = $1
        AND agent_id IS NOT DISTINCT FROM $2::integer
        AND channel_partner_id IS NOT DISTINCT FROM $3::integer
    `, [owner.ownerType, ids.agentId, ids.channelPartnerId]);
    const row = rows[0];
    return row
      ? { amountFen: row.available_amount_fen, updatedAt: row.updated_at.toISOString() }
      : { amountFen: '0', updatedAt: null };
  }

  async payoutDestinations(principal: ConsolePrincipal) {
    const owner = ownerFromPrincipal(principal);
    return this.listDestinations(owner);
  }

  async withdrawals(principal: ConsolePrincipal, input: {
    createdFrom?: Date;
    createdTo?: Date;
    limit: number;
    offset: number;
    state?: PartnerWithdrawalState;
    withdrawalNo?: string;
  }) {
    return this.listWithdrawals(ownerFromPrincipal(principal), input);
  }

  async requestWithdrawal(input: {
    amountFen: number;
    payoutDestinationId: string;
    reason: string;
    withdrawalNo: string;
  }, context: PartnerSettlementContext) {
    const owner = ownerFromPrincipal(context.principal);
    const ids = ownerIds(owner);
    try {
      return await this.postgres.transaction(async (transaction) => {
        await this.assertActiveOwner(transaction, owner);
        const existing = await this.findWithdrawalByNo(transaction, owner, input.withdrawalNo);
        if (existing) {
          if (existing.payout_destination_id !== input.payoutDestinationId || existing.requested_amount_fen !== String(input.amountFen)) {
            throw new ConflictException({ code: 'PARTNER_WITHDRAWAL_IDEMPOTENCY_CONFLICT' });
          }
          return withdrawalFromRow(existing, true);
        }
        const destination = await transaction.query<{ id: string }>(`
          SELECT id
          FROM partner_payout_destination
          WHERE id = $1::uuid
            AND owner_type = $2
            AND agent_id IS NOT DISTINCT FROM $3::integer
            AND channel_partner_id IS NOT DISTINCT FROM $4::integer
            AND status = 'published'
          FOR KEY SHARE
        `, [input.payoutDestinationId, owner.ownerType, ids.agentId, ids.channelPartnerId]);
        if (!destination[0]) throw new ConflictException({ code: 'PARTNER_PAYOUT_DESTINATION_NOT_ACTIVE' });
        const balanceRows = await transaction.query<BalanceRow>(`
          SELECT available_amount_fen
          FROM partner_withdrawable_balance
          WHERE owner_type = $1
            AND agent_id IS NOT DISTINCT FROM $2::integer
            AND channel_partner_id IS NOT DISTINCT FROM $3::integer
          FOR UPDATE
        `, [owner.ownerType, ids.agentId, ids.channelPartnerId]);
        const availableAmountFen = safeFen(balanceRows[0]?.available_amount_fen ?? '0', 'partner available balance');
        if (availableAmountFen < input.amountFen) throw new ConflictException({ code: 'PARTNER_WITHDRAWABLE_BALANCE_INSUFFICIENT' });
        const now = new Date();
        const withdrawalId = uuidv7();
        await transaction.query(`
          INSERT INTO partner_withdrawal_application (
            id, owner_type, agent_id, channel_partner_id, withdrawal_no, payout_destination_id,
            requested_amount_fen, currency, state, requested_by_user_id, created_at, updated_at
          ) VALUES ($1, $2, $3::integer, $4::integer, $5, $6, $7, 'CNY', 'pending_approval', $8::integer, $9, $9)
        `, [
          withdrawalId, owner.ownerType, ids.agentId, ids.channelPartnerId, input.withdrawalNo,
          input.payoutDestinationId, input.amountFen, context.principal.userId, now,
        ]);
        await appendPartnerFinanceEntry(transaction, {
          description: `Withdrawal reserve for ${input.withdrawalNo}.`,
          entryType: 'withdrawal_reserve_debit',
          idempotencyKey: `partner-withdrawal-reserve:${withdrawalId}`,
          occurredAt: now,
          owner,
          referenceId: withdrawalId,
          referenceNo: input.withdrawalNo,
          referenceType: 'partner_withdrawal_application',
          signedAmountFen: -input.amountFen,
        });
        await this.writeAudit(transaction, context, {
          action: 'partner_withdrawal.requested',
          resourceId: withdrawalId,
          resourceType: 'partner_withdrawal_application',
          reason: input.reason,
          afterSummary: { amountFen: input.amountFen, ownerType: owner.ownerType, state: 'pending_approval', withdrawalNo: input.withdrawalNo },
        });
        const created = await this.lockWithdrawal(transaction, withdrawalId);
        if (!created) throw new Error('Partner withdrawal insert returned no row.');
        return withdrawalFromRow(created, false);
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException({ code: 'PARTNER_WITHDRAWAL_IDEMPOTENCY_CONFLICT' });
      throw error;
    }
  }

  async configurePayoutDestination(input: {
    owner: PartnerFinanceOwner;
    destinationFingerprint: string;
    destinationRef: string;
    displayName: string;
    reason: string;
  }, context: PartnerSettlementContext) {
    this.requirePlatform(context.principal);
    const ids = ownerIds(input.owner);
    try {
      return await this.postgres.transaction(async (transaction) => {
        await this.assertActiveOwner(transaction, input.owner);
        const now = new Date();
        const rows = await transaction.query<DestinationRow>(`
          INSERT INTO partner_payout_destination (
            id, owner_type, agent_id, channel_partner_id, destination_ref, destination_fingerprint,
            display_name, status, created_by_user_id, created_at, updated_at
          ) VALUES ($1, $2, $3::integer, $4::integer, $5, $6, $7, 'published', $8::integer, $9, $9)
          RETURNING id, destination_fingerprint, display_name, status, created_at
        `, [
          uuidv7(), input.owner.ownerType, ids.agentId, ids.channelPartnerId, input.destinationRef,
          input.destinationFingerprint, input.displayName, context.principal.userId, now,
        ]);
        const destination = rows[0];
        if (!destination) throw new Error('Partner payout destination insert returned no row.');
        await this.writeAudit(transaction, context, {
          action: 'partner_payout_destination.configured',
          resourceId: destination.id,
          resourceType: 'partner_payout_destination',
          reason: input.reason,
          afterSummary: { ownerType: input.owner.ownerType, displayName: destination.display_name, fingerprint: destination.destination_fingerprint },
        });
        return this.destinationFromRow(destination);
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException({ code: 'PARTNER_PAYOUT_DESTINATION_ALREADY_EXISTS' });
      throw error;
    }
  }

  async listPlatformWithdrawals(input: { limit: number; offset: number; state?: PartnerWithdrawalState }) {
    const rows = await this.postgres.query<WithdrawalRow>(`
      SELECT withdrawal.id, withdrawal.owner_type, withdrawal.agent_id, withdrawal.channel_partner_id,
             withdrawal.withdrawal_no, withdrawal.payout_destination_id, withdrawal.requested_amount_fen,
             withdrawal.currency, withdrawal.state, withdrawal.approved_at, withdrawal.manual_transfer_confirmed_at,
             withdrawal.cancelled_at, withdrawal.cancellation_reason, withdrawal.rejected_at, withdrawal.rejection_reason,
             withdrawal.created_at, destination.display_name AS payout_destination_display_name,
             payout.recorded_at AS external_payout_recorded_at
      FROM partner_withdrawal_application AS withdrawal
      INNER JOIN partner_payout_destination AS destination ON destination.id = withdrawal.payout_destination_id
      LEFT JOIN partner_external_payout_record AS payout ON payout.application_id = withdrawal.id
      WHERE ($1::varchar IS NULL OR withdrawal.state = $1)
      ORDER BY withdrawal.created_at DESC, withdrawal.id DESC
      LIMIT $2 OFFSET $3
    `, [input.state ?? null, input.limit, input.offset]);
    const totals = await this.postgres.query<{ total: string }>(`
      SELECT COUNT(*)::text AS total
      FROM partner_withdrawal_application
      WHERE ($1::varchar IS NULL OR state = $1)
    `, [input.state ?? null]);
    return { items: rows.map((row) => withdrawalFromRow(row, false)), total: Number(totals[0]?.total ?? '0') };
  }

  async approveWithdrawal(applicationId: string, context: PartnerSettlementContext) {
    this.requirePlatform(context.principal);
    return this.postgres.transaction(async (transaction) => {
      const withdrawal = await this.lockWithdrawal(transaction, applicationId);
      if (!withdrawal) throw new NotFoundException({ code: 'PARTNER_WITHDRAWAL_NOT_FOUND' });
      if (withdrawal.state === 'approved') return withdrawalFromRow(withdrawal, true);
      if (withdrawal.state !== 'pending_approval') throw new ConflictException({ code: 'PARTNER_WITHDRAWAL_APPROVAL_STATE_INVALID' });
      const now = new Date();
      await transaction.query(`
        UPDATE partner_withdrawal_application
        SET state = 'approved', approved_at = $2, approved_by_user_id = $3::integer, updated_at = $2
        WHERE id = $1::uuid AND state = 'pending_approval'
      `, [applicationId, now, context.principal.userId]);
      await this.writeAudit(transaction, context, {
        action: 'partner_withdrawal.approved', resourceId: applicationId, resourceType: 'partner_withdrawal_application',
        reason: 'Partner withdrawal approved by an authorized platform operator.',
        beforeSummary: { state: withdrawal.state }, afterSummary: { state: 'approved', amountFen: withdrawal.requested_amount_fen },
      });
      const approved = await this.lockWithdrawal(transaction, applicationId);
      if (!approved) throw new Error('Partner withdrawal disappeared after approval.');
      return withdrawalFromRow(approved, false);
    });
  }

  async cancelWithdrawal(applicationId: string, reason: string, context: PartnerSettlementContext) {
    this.requirePlatform(context.principal);
    return this.releaseWithdrawal(applicationId, reason, undefined, context, 'cancelled');
  }

  async rejectWithdrawal(applicationId: string, input: { internalNote?: string; reason: string }, context: PartnerSettlementContext) {
    this.requirePlatform(context.principal);
    return this.releaseWithdrawal(applicationId, input.reason, input.internalNote, context, 'rejected');
  }

  async confirmManualTransfer(applicationId: string, context: PartnerSettlementContext) {
    this.requirePlatform(context.principal);
    return this.postgres.transaction(async (transaction) => {
      const withdrawal = await this.lockWithdrawal(transaction, applicationId);
      if (!withdrawal) throw new NotFoundException({ code: 'PARTNER_WITHDRAWAL_NOT_FOUND' });
      if (withdrawal.state === 'manual_transfer_confirmed') return withdrawalFromRow(withdrawal, true);
      if (withdrawal.state !== 'approved') throw new ConflictException({ code: 'PARTNER_WITHDRAWAL_TRANSFER_STATE_INVALID' });
      const now = new Date();
      await transaction.query(`
        INSERT INTO partner_external_payout_record (
          id, application_id, external_reference, amount_fen, currency, state, recorded_by_user_id, recorded_at, created_at
        ) VALUES ($1, $2::uuid, $3, $4::bigint, 'CNY', 'human_confirmed', $5::integer, $6, $6)
      `, [uuidv7(), applicationId, `manual-confirmation:${uuidv7()}`, withdrawal.requested_amount_fen, context.principal.userId, now]);
      await transaction.query(`
        UPDATE partner_withdrawal_application
        SET state = 'manual_transfer_confirmed', manual_transfer_confirmed_at = $2,
            manual_transfer_confirmed_by_user_id = $3::integer, updated_at = $2
        WHERE id = $1::uuid AND state = 'approved'
      `, [applicationId, now, context.principal.userId]);
      await this.writeAudit(transaction, context, {
        action: 'partner_withdrawal.manual_transfer_confirmed', resourceId: applicationId,
        resourceType: 'partner_withdrawal_application', reason: 'Manual external transfer confirmation completed.',
        afterSummary: { amountFen: withdrawal.requested_amount_fen, state: 'manual_transfer_confirmed' },
      });
      const confirmed = await this.lockWithdrawal(transaction, applicationId);
      if (!confirmed) throw new Error('Partner withdrawal disappeared after transfer confirmation.');
      return withdrawalFromRow(confirmed, false);
    });
  }

  private async releaseWithdrawal(
    applicationId: string,
    reason: string,
    internalNote: string | undefined,
    context: PartnerSettlementContext,
    state: 'cancelled' | 'rejected',
  ) {
    return this.postgres.transaction(async (transaction) => {
      const withdrawal = await this.lockWithdrawal(transaction, applicationId);
      if (!withdrawal) throw new NotFoundException({ code: 'PARTNER_WITHDRAWAL_NOT_FOUND' });
      if (withdrawal.state === state) return withdrawalFromRow(withdrawal, true);
      if (state === 'rejected' && withdrawal.state !== 'pending_approval') {
        throw new ConflictException({ code: 'PARTNER_WITHDRAWAL_REJECTION_STATE_INVALID' });
      }
      if (state === 'cancelled' && withdrawal.state !== 'pending_approval' && withdrawal.state !== 'approved') {
        throw new ConflictException({ code: 'PARTNER_WITHDRAWAL_CANCELLATION_STATE_INVALID' });
      }
      if (state === 'cancelled' && withdrawal.state === 'approved'
        && (!withdrawal.approved_at || Date.now() - withdrawal.approved_at.getTime() > 12 * 60 * 60 * 1000)) {
        throw new ConflictException({ code: 'PARTNER_WITHDRAWAL_CANCELLATION_WINDOW_EXPIRED' });
      }
      const payoutRows = await transaction.query<{ id: string }>(`
        SELECT id FROM partner_external_payout_record WHERE application_id = $1::uuid FOR KEY SHARE
      `, [applicationId]);
      if (payoutRows[0]) throw new ConflictException({ code: 'PARTNER_WITHDRAWAL_EXTERNAL_RECORD_EXISTS' });
      const now = new Date();
      if (state === 'cancelled') {
        await transaction.query(`
          UPDATE partner_withdrawal_application
          SET state = 'cancelled', cancelled_at = $2, cancelled_by_user_id = $3::integer,
              cancellation_reason = $4, updated_at = $2
          WHERE id = $1::uuid
        `, [applicationId, now, context.principal.userId, reason]);
      } else {
        await transaction.query(`
          UPDATE partner_withdrawal_application
          SET state = 'rejected', rejected_at = $2, rejected_by_user_id = $3::integer,
              rejection_reason = $4, rejection_internal_note = $5, updated_at = $2
          WHERE id = $1::uuid
        `, [applicationId, now, context.principal.userId, reason, internalNote ?? null]);
      }
      const owner: PartnerFinanceOwner = withdrawal.owner_type === 'agent'
        ? { ownerType: 'agent', agentId: String(withdrawal.agent_id) }
        : { ownerType: 'channel_partner', channelPartnerId: String(withdrawal.channel_partner_id) };
      await appendPartnerFinanceEntry(transaction, {
        description: `Withdrawal reserve released for ${withdrawal.withdrawal_no}.`,
        entryType: 'withdrawal_release_credit',
        idempotencyKey: `partner-withdrawal-release:${applicationId}`,
        occurredAt: now,
        owner,
        referenceId: applicationId,
        referenceNo: withdrawal.withdrawal_no,
        referenceType: 'partner_withdrawal_application',
        signedAmountFen: withdrawal.requested_amount_fen,
      });
      await this.writeAudit(transaction, context, {
        action: `partner_withdrawal.${state}`, resourceId: applicationId, resourceType: 'partner_withdrawal_application',
        reason, beforeSummary: { state: withdrawal.state }, afterSummary: { state, amountFen: withdrawal.requested_amount_fen, internalNotePresent: Boolean(internalNote) },
      });
      const released = await this.lockWithdrawal(transaction, applicationId);
      if (!released) throw new Error('Partner withdrawal disappeared after release.');
      return withdrawalFromRow(released, false);
    });
  }

  private async listDestinations(owner: PartnerFinanceOwner) {
    const ids = ownerIds(owner);
    const rows = await this.postgres.query<DestinationRow>(`
      SELECT id, destination_fingerprint, display_name, status, created_at
      FROM partner_payout_destination
      WHERE owner_type = $1
        AND agent_id IS NOT DISTINCT FROM $2::integer
        AND channel_partner_id IS NOT DISTINCT FROM $3::integer
      ORDER BY created_at DESC, id DESC
    `, [owner.ownerType, ids.agentId, ids.channelPartnerId]);
    return rows.map((row) => this.destinationFromRow(row));
  }

  private async listWithdrawals(owner: PartnerFinanceOwner, input: {
    createdFrom?: Date;
    createdTo?: Date;
    limit: number;
    offset: number;
    state?: PartnerWithdrawalState;
    withdrawalNo?: string;
  }) {
    const ids = ownerIds(owner);
    const rows = await this.postgres.query<WithdrawalRow>(`
      SELECT withdrawal.id, withdrawal.owner_type, withdrawal.agent_id, withdrawal.channel_partner_id,
             withdrawal.withdrawal_no, withdrawal.payout_destination_id, withdrawal.requested_amount_fen,
             withdrawal.currency, withdrawal.state, withdrawal.approved_at, withdrawal.manual_transfer_confirmed_at,
             withdrawal.cancelled_at, withdrawal.cancellation_reason, withdrawal.rejected_at, withdrawal.rejection_reason,
             withdrawal.created_at, destination.display_name AS payout_destination_display_name,
             payout.recorded_at AS external_payout_recorded_at
      FROM partner_withdrawal_application AS withdrawal
      INNER JOIN partner_payout_destination AS destination ON destination.id = withdrawal.payout_destination_id
      LEFT JOIN partner_external_payout_record AS payout ON payout.application_id = withdrawal.id
      WHERE withdrawal.owner_type = $1
        AND withdrawal.agent_id IS NOT DISTINCT FROM $2::integer
        AND withdrawal.channel_partner_id IS NOT DISTINCT FROM $3::integer
        AND ($4::varchar IS NULL OR withdrawal.state = $4)
        AND ($5::varchar IS NULL OR withdrawal.withdrawal_no = $5)
        AND ($6::timestamptz IS NULL OR withdrawal.created_at >= $6)
        AND ($7::timestamptz IS NULL OR withdrawal.created_at < $7)
      ORDER BY withdrawal.created_at DESC, withdrawal.id DESC
      LIMIT $8 OFFSET $9
    `, [
      owner.ownerType, ids.agentId, ids.channelPartnerId, input.state ?? null, input.withdrawalNo ?? null,
      input.createdFrom ?? null, input.createdTo ?? null, input.limit, input.offset,
    ]);
    const totals = await this.postgres.query<{ total: string }>(`
      SELECT COUNT(*)::text AS total
      FROM partner_withdrawal_application
      WHERE owner_type = $1
        AND agent_id IS NOT DISTINCT FROM $2::integer
        AND channel_partner_id IS NOT DISTINCT FROM $3::integer
        AND ($4::varchar IS NULL OR state = $4)
        AND ($5::varchar IS NULL OR withdrawal_no = $5)
        AND ($6::timestamptz IS NULL OR created_at >= $6)
        AND ($7::timestamptz IS NULL OR created_at < $7)
    `, [
      owner.ownerType, ids.agentId, ids.channelPartnerId, input.state ?? null, input.withdrawalNo ?? null,
      input.createdFrom ?? null, input.createdTo ?? null,
    ]);
    return { items: rows.map((row) => withdrawalFromRow(row, false)), total: Number(totals[0]?.total ?? '0') };
  }

  private async findWithdrawalByNo(transaction: PostgresTransaction, owner: PartnerFinanceOwner, withdrawalNo: string) {
    const ids = ownerIds(owner);
    const rows = await transaction.query<WithdrawalRow>(`
      SELECT withdrawal.id, withdrawal.owner_type, withdrawal.agent_id, withdrawal.channel_partner_id,
             withdrawal.withdrawal_no, withdrawal.payout_destination_id, withdrawal.requested_amount_fen,
             withdrawal.currency, withdrawal.state, withdrawal.approved_at, withdrawal.manual_transfer_confirmed_at,
             withdrawal.cancelled_at, withdrawal.cancellation_reason, withdrawal.rejected_at, withdrawal.rejection_reason,
             withdrawal.created_at, destination.display_name AS payout_destination_display_name,
             payout.recorded_at AS external_payout_recorded_at
      FROM partner_withdrawal_application AS withdrawal
      INNER JOIN partner_payout_destination AS destination ON destination.id = withdrawal.payout_destination_id
      LEFT JOIN partner_external_payout_record AS payout ON payout.application_id = withdrawal.id
      WHERE withdrawal.owner_type = $1 AND withdrawal.agent_id IS NOT DISTINCT FROM $2::integer
        AND withdrawal.channel_partner_id IS NOT DISTINCT FROM $3::integer AND withdrawal.withdrawal_no = $4
      FOR UPDATE OF withdrawal
    `, [owner.ownerType, ids.agentId, ids.channelPartnerId, withdrawalNo]);
    return rows[0];
  }

  private async lockWithdrawal(transaction: PostgresTransaction, id: string) {
    const rows = await transaction.query<WithdrawalRow>(`
      SELECT withdrawal.id, withdrawal.owner_type, withdrawal.agent_id, withdrawal.channel_partner_id,
             withdrawal.withdrawal_no, withdrawal.payout_destination_id, withdrawal.requested_amount_fen,
             withdrawal.currency, withdrawal.state, withdrawal.approved_at, withdrawal.manual_transfer_confirmed_at,
             withdrawal.cancelled_at, withdrawal.cancellation_reason, withdrawal.rejected_at, withdrawal.rejection_reason,
             withdrawal.created_at, destination.display_name AS payout_destination_display_name,
             payout.recorded_at AS external_payout_recorded_at
      FROM partner_withdrawal_application AS withdrawal
      INNER JOIN partner_payout_destination AS destination ON destination.id = withdrawal.payout_destination_id
      LEFT JOIN partner_external_payout_record AS payout ON payout.application_id = withdrawal.id
      WHERE withdrawal.id = $1::uuid
      FOR UPDATE OF withdrawal
    `, [id]);
    return rows[0];
  }

  private async assertActiveOwner(transaction: PostgresTransaction, owner: PartnerFinanceOwner) {
    const rows = owner.ownerType === 'agent'
      ? await transaction.query<{ id: number }>('SELECT id FROM agent WHERE id = $1::integer AND status = \'active\' FOR KEY SHARE', [owner.agentId])
      : await transaction.query<{ id: number }>('SELECT id FROM channel_partner WHERE id = $1::integer AND status = \'active\' FOR KEY SHARE', [owner.channelPartnerId]);
    if (!rows[0]) throw new ConflictException({ code: 'PARTNER_WITHDRAWAL_OWNER_NOT_ACTIVE' });
  }

  private destinationFromRow(row: DestinationRow) {
    return {
      id: row.id,
      destinationFingerprint: row.destination_fingerprint,
      displayName: row.display_name,
      status: row.status,
      createdAt: row.created_at.toISOString(),
    };
  }

  private requirePlatform(principal: ConsolePrincipal) {
    if (principal.subjectType !== 'platform') throw new ForbiddenException({ code: 'CONSOLE_PLATFORM_SCOPE_REQUIRED' });
  }

  private async writeAudit(transaction: PostgresTransaction, context: PartnerSettlementContext, audit: {
    action: string;
    afterSummary?: Record<string, unknown>;
    beforeSummary?: Record<string, unknown>;
    reason: string;
    resourceId: string;
    resourceType: string;
  }) {
    await transaction.query(`
      INSERT INTO audit_event (
        id, request_id, actor_user_id, merchant_id, action, resource_type, resource_id, source_ip,
        reason, before_summary, after_summary, occurred_at
      ) VALUES ($1, $2, $3::integer, NULL, $4, $5, $6, $7::inet, $8, $9::jsonb, $10::jsonb, now())
    `, [
      uuidv7(), context.requestId, context.principal.userId, audit.action, audit.resourceType, audit.resourceId,
      context.sourceIp ?? null, audit.reason, JSON.stringify(audit.beforeSummary ?? null), JSON.stringify(audit.afterSummary ?? null),
    ]);
  }
}
