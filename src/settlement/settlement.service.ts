import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { ConsolePrincipal } from '../console-access/console-principal';
import { uuidv7 } from '../core/uuidv7';
import { appendMerchantFinanceEntry } from '../persistence/merchant-finance-ledger';
import { PostgresService, PostgresTransaction } from '../persistence/postgres.service';

export interface SettlementRequestContext {
  requestId: string;
  sourceIp?: string;
  principal: ConsolePrincipal;
}

export interface WithdrawalInput {
  withdrawalNo: string;
  payoutDestinationId: string;
  amountFen: number;
  reason: string;
}

export interface RefundInput {
  orderId: string;
  refundReference: string;
  refundAmountFen: number;
  merchantDebitFen: number;
  reason: string;
}

export interface ManualAdjustmentInput {
  merchantId: string;
  idempotencyKey: string;
  reason: string;
  signedAmountFen: number;
}

interface MerchantRow {
  id: number;
  status: string;
  payout_enabled: boolean;
}

interface BalanceRow {
  available_amount_fen: string;
}

interface WithdrawalRow {
  id: string;
  merchant_id: number;
  withdrawal_no: string;
  payout_destination_id: string;
  requested_amount_fen: string;
  currency: 'CNY';
  state: 'pending_approval' | 'approved' | 'manual_transfer_confirmed' | 'cancelled' | 'exception' | 'rejected';
  approved_at: Date | null;
  manual_transfer_confirmed_at: Date | null;
  created_at: Date;
}

interface PayoutDestinationRow {
  id: string;
  merchant_id: number;
  destination_fingerprint: string;
  display_name: string;
  status: 'draft' | 'published' | 'rejected' | 'disabled';
  created_by_user_id: number | null;
  published_by_user_id: number | null;
  published_at: Date | null;
  rejected_by_user_id: number | null;
  rejected_at: Date | null;
  rejection_reason: string | null;
  created_at: Date;
}

interface RefundOrderRow {
  id: string;
  merchant_id: number;
  amount_fen: string;
  merchant_settlement_fen: string;
  order_status: string;
}

interface RefundRecordRow {
  id: string;
  refund_amount_fen: string;
  merchant_debit_fen: string;
}

interface ManualAdjustmentRow {
  id: string;
  merchant_id: number;
  idempotency_key: string;
  reason: string;
  signed_amount_fen: string;
  created_at: Date;
}

interface PlatformManualAdjustmentCatalogRow extends ManualAdjustmentRow {
  merchant_display_name: string;
  merchant_no: string;
}

interface PayoutRecordRow {
  id: string;
  application_id: string;
  recording_source: 'manual' | 'telegram';
  source_event_id: string | null;
  external_reference: string;
  amount_fen: string;
  state: 'recorded' | 'human_confirmed';
  recorded_by_user_id: number | null;
}

interface WithdrawalCatalogRow extends WithdrawalRow {
  cancelled_at: Date | null;
  cancellation_reason: string | null;
  external_payout_recorded_at: Date | null;
  external_payout_state: 'human_confirmed' | 'recorded' | null;
  payout_destination_display_name: string;
  rejected_at: Date | null;
  rejection_reason: string | null;
  total?: string;
}

interface PlatformWithdrawalCatalogRow extends WithdrawalCatalogRow {
  merchant_display_name: string;
  merchant_no: string;
  rejection_internal_note: string | null;
}

interface PlatformPayoutDestinationCatalogRow extends PayoutDestinationRow {
  merchant_display_name: string;
  merchant_no: string;
}

function safeFen(value: string, field: string, allowNegative = false): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || (!allowNegative && parsed < 0)) {
    throw new Error(`Database returned an unsafe ${field}.`);
  }
  return parsed;
}

function withdrawalFromRow(row: WithdrawalRow, idempotentReplay: boolean) {
  return {
    id: row.id,
    withdrawalNo: row.withdrawal_no,
    payoutDestinationId: row.payout_destination_id,
    amountFen: safeFen(row.requested_amount_fen, 'withdrawal amount'),
    currency: row.currency,
    state: row.state,
    approvedAt: row.approved_at?.toISOString() ?? null,
    manualTransferConfirmedAt: row.manual_transfer_confirmed_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
    idempotentReplay,
  };
}

function withdrawalCatalogFromRow(row: WithdrawalCatalogRow) {
  return {
    ...withdrawalFromRow(row, false),
    cancelledAt: row.cancelled_at?.toISOString() ?? null,
    cancellationReason: row.cancellation_reason,
    payoutDestinationDisplayName: row.payout_destination_display_name,
    rejectedAt: row.rejected_at?.toISOString() ?? null,
    rejectionReason: row.rejection_reason,
    externalPayoutRecordedAt: row.external_payout_recorded_at?.toISOString() ?? null,
    externalPayoutState: row.external_payout_state,
  };
}

function platformWithdrawalCatalogFromRow(row: PlatformWithdrawalCatalogRow) {
  return {
    ...withdrawalCatalogFromRow(row),
    merchantDisplayName: row.merchant_display_name,
    merchantNo: row.merchant_no,
    rejectionInternalNote: row.rejection_internal_note,
  };
}

function destinationFromRow(row: PayoutDestinationRow) {
  return {
    id: row.id,
    merchantId: String(row.merchant_id),
    displayName: row.display_name,
    fingerprint: row.destination_fingerprint,
    status: row.status,
    createdByUserId: row.created_by_user_id === null ? null : String(row.created_by_user_id),
    publishedByUserId: row.published_by_user_id === null ? null : String(row.published_by_user_id),
    publishedAt: row.published_at?.toISOString() ?? null,
    rejectedByUserId: row.rejected_by_user_id === null ? null : String(row.rejected_by_user_id),
    rejectedAt: row.rejected_at?.toISOString() ?? null,
    rejectionReason: row.rejection_reason,
    createdAt: row.created_at.toISOString(),
  };
}

function platformDestinationCatalogFromRow(row: PlatformPayoutDestinationCatalogRow) {
  return {
    ...destinationFromRow(row),
    merchantDisplayName: row.merchant_display_name,
    merchantNo: row.merchant_no,
  };
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === '23505';
}

@Injectable()
export class SettlementService {
  constructor(private readonly postgres: PostgresService) {}

  async availableBalanceForMerchant(principal: ConsolePrincipal) {
    const merchantId = this.requireMerchantScope(principal);
    const rows = await this.postgres.query<BalanceRow>(`
      SELECT available_amount_fen
      FROM merchant_withdrawable_balance
      WHERE merchant_id = $1
    `, [merchantId]);
    return { merchantId, availableAmountFen: rows[0] ? safeFen(rows[0].available_amount_fen, 'available balance', true) : 0 };
  }

  async payoutDestinationsForMerchant(principal: ConsolePrincipal) {
    const merchantId = this.requireMerchantScope(principal);
    const rows = await this.postgres.query<PayoutDestinationRow>(`
      SELECT id, merchant_id, destination_fingerprint, display_name, status, created_by_user_id,
             published_by_user_id, published_at, rejected_by_user_id, rejected_at, rejection_reason, created_at
      FROM merchant_payout_destination
      WHERE merchant_id = $1 AND status = 'published'
      ORDER BY display_name ASC, id ASC
    `, [merchantId]);
    return { items: rows.map(destinationFromRow) };
  }

  async withdrawalsForMerchant(input: {
    afterCreatedAt?: Date;
    afterWithdrawalId?: string;
    createdFrom?: Date;
    createdTo?: Date;
    limit: number;
    offset?: number;
    principal: ConsolePrincipal;
    state?: WithdrawalRow['state'];
    withdrawalNo?: string;
  }) {
    const merchantId = this.requireMerchantScope(input.principal);
    const rows = await this.postgres.query<WithdrawalCatalogRow>(`
      SELECT settlement_application.id, settlement_application.merchant_id,
             settlement_application.withdrawal_no, settlement_application.payout_destination_id,
             settlement_application.requested_amount_fen, settlement_application.currency,
             settlement_application.state, settlement_application.approved_at,
             settlement_application.manual_transfer_confirmed_at, settlement_application.cancelled_at,
             settlement_application.cancellation_reason, settlement_application.rejected_at,
             settlement_application.rejection_reason, settlement_application.created_at,
             merchant_payout_destination.display_name AS payout_destination_display_name,
             external_payout_record.state AS external_payout_state,
             external_payout_record.recorded_at AS external_payout_recorded_at,
             COUNT(*) OVER()::bigint AS total
      FROM settlement_application
      INNER JOIN merchant_payout_destination
        ON merchant_payout_destination.id = settlement_application.payout_destination_id
       AND merchant_payout_destination.merchant_id = settlement_application.merchant_id
      LEFT JOIN external_payout_record
        ON external_payout_record.application_id = settlement_application.id
      WHERE settlement_application.merchant_id = $1
        AND ($2::varchar IS NULL OR settlement_application.state = $2)
        AND ($3::varchar IS NULL OR settlement_application.withdrawal_no = $3)
        AND ($4::timestamptz IS NULL OR settlement_application.created_at >= $4)
        AND ($5::timestamptz IS NULL OR settlement_application.created_at < $5)
        AND ($6::timestamptz IS NULL OR (settlement_application.created_at, settlement_application.id) < ($6, $7::uuid))
      ORDER BY settlement_application.created_at DESC, settlement_application.id DESC
      LIMIT $8
      OFFSET $9
    `, [
      merchantId,
      input.state ?? null,
      input.withdrawalNo ?? null,
      input.createdFrom ?? null,
      input.createdTo ?? null,
      input.afterCreatedAt ?? null,
      input.afterWithdrawalId ?? null,
      input.limit,
      input.offset ?? 0,
    ]);
    return {
      items: rows.map(withdrawalCatalogFromRow),
      total: rows[0] ? safeFen(rows[0].total ?? '0', 'merchant withdrawal total') : 0,
    };
  }

  async settlementsForPlatform(input: {
    afterApplicationId?: string;
    afterCreatedAt?: Date;
    limit: number;
    merchantNo?: string;
    state?: WithdrawalRow['state'];
  }) {
    const rows = await this.postgres.query<PlatformWithdrawalCatalogRow>(`
      SELECT settlement_application.id, settlement_application.merchant_id,
             settlement_application.withdrawal_no, settlement_application.payout_destination_id,
             settlement_application.requested_amount_fen, settlement_application.currency,
               settlement_application.state, settlement_application.approved_at,
               settlement_application.manual_transfer_confirmed_at, settlement_application.cancelled_at,
               settlement_application.cancellation_reason, settlement_application.rejected_at,
               settlement_application.rejection_reason, settlement_application.rejection_internal_note,
               settlement_application.created_at,
             merchant_payout_destination.display_name AS payout_destination_display_name,
             external_payout_record.state AS external_payout_state,
             external_payout_record.recorded_at AS external_payout_recorded_at,
             merchant.merchant_no, merchant.display_name AS merchant_display_name
      FROM settlement_application
      INNER JOIN merchant ON merchant.id = settlement_application.merchant_id
      INNER JOIN merchant_payout_destination
        ON merchant_payout_destination.id = settlement_application.payout_destination_id
       AND merchant_payout_destination.merchant_id = settlement_application.merchant_id
      LEFT JOIN external_payout_record
        ON external_payout_record.application_id = settlement_application.id
      WHERE ($1::varchar IS NULL OR settlement_application.state = $1)
        AND ($2::varchar IS NULL OR merchant.merchant_no = $2)
        AND ($3::timestamptz IS NULL OR (settlement_application.created_at, settlement_application.id) < ($3, $4::uuid))
      ORDER BY settlement_application.created_at DESC, settlement_application.id DESC
      LIMIT $5
    `, [
      input.state ?? null,
      input.merchantNo ?? null,
      input.afterCreatedAt ?? null,
      input.afterApplicationId ?? null,
      input.limit,
    ]);
    return rows.map(platformWithdrawalCatalogFromRow);
  }

  async manualAdjustmentsForPlatform(input: { limit: number; merchantNo?: string }) {
    const rows = await this.postgres.query<PlatformManualAdjustmentCatalogRow>(`
      SELECT merchant_manual_adjustment.id, merchant_manual_adjustment.merchant_id,
             merchant_manual_adjustment.idempotency_key, merchant_manual_adjustment.reason,
             merchant_manual_adjustment.signed_amount_fen, merchant_manual_adjustment.created_at,
             merchant.merchant_no, merchant.display_name AS merchant_display_name
      FROM merchant_manual_adjustment
      INNER JOIN merchant ON merchant.id = merchant_manual_adjustment.merchant_id
      WHERE ($1::varchar IS NULL OR merchant.merchant_no = $1)
      ORDER BY merchant_manual_adjustment.created_at DESC, merchant_manual_adjustment.id DESC
      LIMIT $2
    `, [input.merchantNo ?? null, input.limit]);
    return rows.map((row) => ({
      id: row.id,
      merchantDisplayName: row.merchant_display_name,
      merchantId: String(row.merchant_id),
      merchantNo: row.merchant_no,
      reason: row.reason,
      signedAmountFen: safeFen(row.signed_amount_fen, 'manual adjustment amount', true),
      createdAt: row.created_at.toISOString(),
    }));
  }

  async payoutDestinationsForPlatform(input: {
    afterCreatedAt?: Date;
    afterDestinationId?: string;
    limit: number;
    merchantNo?: string;
    status?: PayoutDestinationRow['status'];
  }) {
    const rows = await this.postgres.query<PlatformPayoutDestinationCatalogRow>(`
      SELECT merchant_payout_destination.id, merchant_payout_destination.merchant_id,
             merchant_payout_destination.destination_fingerprint, merchant_payout_destination.display_name,
             merchant_payout_destination.status, merchant_payout_destination.created_by_user_id,
             merchant_payout_destination.published_by_user_id, merchant_payout_destination.published_at,
             merchant_payout_destination.rejected_by_user_id, merchant_payout_destination.rejected_at,
             merchant_payout_destination.rejection_reason, merchant_payout_destination.created_at,
             merchant.merchant_no, merchant.display_name AS merchant_display_name
      FROM merchant_payout_destination
      INNER JOIN merchant ON merchant.id = merchant_payout_destination.merchant_id
      WHERE ($1::varchar IS NULL OR merchant_payout_destination.status = $1)
        AND ($2::varchar IS NULL OR merchant.merchant_no = $2)
        AND ($3::timestamptz IS NULL OR (merchant_payout_destination.created_at, merchant_payout_destination.id) < ($3, $4::uuid))
      ORDER BY merchant_payout_destination.created_at DESC, merchant_payout_destination.id DESC
      LIMIT $5
    `, [
      input.status ?? null,
      input.merchantNo ?? null,
      input.afterCreatedAt ?? null,
      input.afterDestinationId ?? null,
      input.limit,
    ]);
    return rows.map(platformDestinationCatalogFromRow);
  }

  async requestWithdrawal(input: WithdrawalInput, context: SettlementRequestContext) {
    const merchantId = this.requireMerchantScope(context.principal);
    return this.postgres.transaction(async (transaction) => {
      const merchant = await this.lockMerchant(transaction, merchantId);
      if (!merchant || merchant.status !== 'active' || !merchant.payout_enabled) {
        throw new ConflictException({ code: 'MERCHANT_PAYOUT_NOT_ENABLED' });
      }

      const existing = await this.findWithdrawal(transaction, merchantId, input.withdrawalNo);
      if (existing) {
        if (existing.payout_destination_id !== input.payoutDestinationId
          || existing.requested_amount_fen !== String(input.amountFen)) {
          throw new ConflictException({ code: 'WITHDRAWAL_IDEMPOTENCY_CONFLICT' });
        }
        return withdrawalFromRow(existing, true);
      }

      const destination = await transaction.query<{ id: string }>(`
        SELECT id
        FROM merchant_payout_destination
        WHERE id = $1 AND merchant_id = $2 AND status = 'published'
        FOR KEY SHARE
      `, [input.payoutDestinationId, merchantId]);
      if (!destination[0]) throw new ConflictException({ code: 'MERCHANT_PAYOUT_DESTINATION_NOT_ACTIVE' });

      const balance = await transaction.query<BalanceRow>(`
        SELECT available_amount_fen
        FROM merchant_withdrawable_balance
        WHERE merchant_id = $1
        FOR UPDATE
      `, [merchantId]);
      const availableAmountFen = balance[0] ? safeFen(balance[0].available_amount_fen, 'available balance', true) : 0;
      if (availableAmountFen < input.amountFen) {
        throw new ConflictException({ code: 'MERCHANT_WITHDRAWABLE_BALANCE_INSUFFICIENT' });
      }

      const now = new Date();
      const id = uuidv7();
      const rows = await transaction.query<WithdrawalRow>(`
        INSERT INTO settlement_application (
          id, merchant_id, withdrawal_no, payout_destination_id, requested_amount_fen, currency,
          state, requested_by_user_id, approved_at, approved_by_user_id, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, 'CNY', 'pending_approval', $6, NULL, NULL, $7, $7)
        RETURNING id, merchant_id, withdrawal_no, payout_destination_id, requested_amount_fen, currency,
          state, approved_at, manual_transfer_confirmed_at, created_at
      `, [id, merchantId, input.withdrawalNo, input.payoutDestinationId, input.amountFen, context.principal.userId, now]);
      const withdrawal = rows[0];
      if (!withdrawal) throw new Error('Withdrawal insert returned no row.');
      await appendMerchantFinanceEntry(transaction, {
        description: `Withdrawal reserve for ${input.withdrawalNo}.`,
        entryType: 'withdrawal_reserve_debit',
        idempotencyKey: `withdrawal-reserve:${id}`,
        merchantId,
        occurredAt: now,
        referenceId: id,
        referenceNo: input.withdrawalNo,
        referenceType: 'settlement_application',
        signedAmountFen: -input.amountFen,
      });
      await this.writeAudit(transaction, context, {
        merchantId,
        action: 'settlement.withdrawal_requested',
        resourceType: 'settlement_application',
        resourceId: id,
        reason: input.reason,
        afterSummary: {
          withdrawalNo: input.withdrawalNo,
          amountFen: input.amountFen,
          payoutDestinationId: input.payoutDestinationId,
          state: 'pending_approval',
        },
      });
      return withdrawalFromRow(withdrawal, false);
    });
  }

  async approveWithdrawal(applicationId: string, context: SettlementRequestContext) {
    this.requirePlatformPrincipal(context.principal);
    return this.postgres.transaction(async (transaction) => {
      const withdrawal = await this.lockWithdrawalById(transaction, applicationId);
      if (!withdrawal) throw new NotFoundException({ code: 'SETTLEMENT_APPLICATION_NOT_FOUND' });
      if (withdrawal.state === 'approved') return withdrawalFromRow(withdrawal, true);
      if (withdrawal.state !== 'pending_approval') {
        throw new ConflictException({ code: 'SETTLEMENT_APPLICATION_APPROVAL_STATE_INVALID' });
      }
      const now = new Date();
      const rows = await transaction.query<WithdrawalRow>(`
        UPDATE settlement_application
        SET state = 'approved', approved_at = $2, approved_by_user_id = $3, updated_at = $2
        WHERE id = $1 AND state = 'pending_approval'
        RETURNING id, merchant_id, withdrawal_no, payout_destination_id, requested_amount_fen, currency,
          state, approved_at, manual_transfer_confirmed_at, created_at
      `, [withdrawal.id, now, context.principal.userId]);
      const approved = rows[0];
      if (!approved) throw new ConflictException({ code: 'SETTLEMENT_APPLICATION_APPROVAL_STATE_INVALID' });
      await this.writeAudit(transaction, context, {
        merchantId: withdrawal.merchant_id,
        action: 'settlement.withdrawal_approved',
        resourceType: 'settlement_application',
        resourceId: withdrawal.id,
        reason: 'Settlement application approved by an authorized platform operator.',
        beforeSummary: { state: withdrawal.state },
        afterSummary: { state: approved.state, amountFen: safeFen(approved.requested_amount_fen, 'withdrawal amount') },
      });
      return withdrawalFromRow(approved, false);
    });
  }

  async cancelWithdrawal(applicationId: string, reason: string, context: SettlementRequestContext) {
    this.requirePlatformPrincipal(context.principal);
    return this.postgres.transaction(async (transaction) => {
      const withdrawal = await this.lockWithdrawalById(transaction, applicationId);
      if (!withdrawal) throw new NotFoundException({ code: 'SETTLEMENT_APPLICATION_NOT_FOUND' });
      if (withdrawal.state === 'cancelled') return withdrawalFromRow(withdrawal, true);
      if (withdrawal.state !== 'pending_approval' && withdrawal.state !== 'approved') {
        throw new ConflictException({ code: 'SETTLEMENT_APPLICATION_CANCELLATION_STATE_INVALID' });
      }
      if (withdrawal.state === 'approved'
        && (!withdrawal.approved_at || Date.now() - withdrawal.approved_at.getTime() > 12 * 60 * 60 * 1000)) {
        throw new ConflictException({ code: 'SETTLEMENT_APPLICATION_CANCELLATION_WINDOW_EXPIRED' });
      }
      if (await this.findPayoutRecord(transaction, withdrawal.id)) {
        throw new ConflictException({ code: 'SETTLEMENT_APPLICATION_CANCELLATION_EXTERNAL_RECORD_EXISTS' });
      }
      const now = new Date();
      const rows = await transaction.query<WithdrawalRow>(`
        UPDATE settlement_application
        SET state = 'cancelled', cancelled_at = $2, cancelled_by_user_id = $3,
            cancellation_reason = $4, updated_at = $2
        WHERE id = $1 AND state IN ('pending_approval', 'approved')
        RETURNING id, merchant_id, withdrawal_no, payout_destination_id, requested_amount_fen, currency,
          state, approved_at, manual_transfer_confirmed_at, created_at
      `, [withdrawal.id, now, context.principal.userId, reason]);
      const cancelled = rows[0];
      if (!cancelled) throw new ConflictException({ code: 'SETTLEMENT_APPLICATION_CANCELLATION_STATE_INVALID' });
      await appendMerchantFinanceEntry(transaction, {
        description: `Withdrawal reserve released for ${withdrawal.withdrawal_no}.`,
        entryType: 'withdrawal_release_credit',
        idempotencyKey: `withdrawal-release:${withdrawal.id}`,
        merchantId: String(withdrawal.merchant_id),
        occurredAt: now,
        referenceId: withdrawal.id,
        referenceNo: withdrawal.withdrawal_no,
        referenceType: 'settlement_application',
        signedAmountFen: withdrawal.requested_amount_fen,
      });
      await this.writeAudit(transaction, context, {
        merchantId: withdrawal.merchant_id,
        action: 'settlement.withdrawal_cancelled',
        resourceType: 'settlement_application',
        resourceId: withdrawal.id,
        reason,
        beforeSummary: { state: withdrawal.state, amountFen: safeFen(withdrawal.requested_amount_fen, 'withdrawal amount') },
        afterSummary: { state: cancelled.state, balanceReservationReleased: true },
      });
      return withdrawalFromRow(cancelled, false);
    });
  }

  async rejectWithdrawal(
    applicationId: string,
    input: { reason: string; internalNote?: string },
    context: SettlementRequestContext,
  ) {
    this.requirePlatformPrincipal(context.principal);
    return this.postgres.transaction(async (transaction) => {
      const withdrawal = await this.lockWithdrawalById(transaction, applicationId);
      if (!withdrawal) throw new NotFoundException({ code: 'SETTLEMENT_APPLICATION_NOT_FOUND' });
      if (withdrawal.state === 'rejected') return withdrawalFromRow(withdrawal, true);
      if (withdrawal.state !== 'pending_approval') {
        throw new ConflictException({ code: 'SETTLEMENT_APPLICATION_REJECTION_STATE_INVALID' });
      }
      // The row lock serializes this terminal transition with approval and
      // external-record creation.  Retain the explicit check as a hard guard
      // against future payout paths that could record a pending application.
      if (await this.findPayoutRecord(transaction, withdrawal.id)) {
        throw new ConflictException({ code: 'SETTLEMENT_APPLICATION_REJECTION_EXTERNAL_RECORD_EXISTS' });
      }

      const now = new Date();
      const rows = await transaction.query<WithdrawalRow>(`
        UPDATE settlement_application
        SET state = 'rejected', rejected_at = $2, rejected_by_user_id = $3,
            rejection_reason = $4, rejection_internal_note = $5, updated_at = $2
        WHERE id = $1 AND state = 'pending_approval'
        RETURNING id, merchant_id, withdrawal_no, payout_destination_id, requested_amount_fen, currency,
          state, approved_at, manual_transfer_confirmed_at, created_at
      `, [withdrawal.id, now, context.principal.userId, input.reason, input.internalNote ?? null]);
      const rejected = rows[0];
      if (!rejected) throw new ConflictException({ code: 'SETTLEMENT_APPLICATION_REJECTION_STATE_INVALID' });
      const release = await appendMerchantFinanceEntry(transaction, {
        description: `Withdrawal reserve released after rejection for ${withdrawal.withdrawal_no}.`,
        entryType: 'withdrawal_release_credit',
        idempotencyKey: `withdrawal-release:${withdrawal.id}`,
        merchantId: String(withdrawal.merchant_id),
        occurredAt: now,
        referenceId: withdrawal.id,
        referenceNo: withdrawal.withdrawal_no,
        referenceType: 'settlement_application',
        signedAmountFen: withdrawal.requested_amount_fen,
      });
      await this.writeAudit(transaction, context, {
        merchantId: withdrawal.merchant_id,
        action: 'settlement.withdrawal_rejected',
        resourceType: 'settlement_application',
        resourceId: withdrawal.id,
        reason: input.reason,
        beforeSummary: { state: withdrawal.state, amountFen: safeFen(withdrawal.requested_amount_fen, 'withdrawal amount') },
        afterSummary: {
          state: rejected.state,
          balanceReservationReleased: true,
          releaseLedgerEntryId: release.entryId,
          internalNotePresent: Boolean(input.internalNote),
        },
      });
      return withdrawalFromRow(rejected, false);
    });
  }

  async configurePayoutDestination(input: { merchantId: string; destinationRef: string; destinationFingerprint: string; displayName: string; reason: string }, context: SettlementRequestContext) {
    this.requirePlatformPrincipal(context.principal);
    try {
      return await this.postgres.transaction(async (transaction) => {
        const merchant = await this.lockMerchant(transaction, input.merchantId);
        if (!merchant || merchant.status !== 'active') throw new NotFoundException({ code: 'MERCHANT_NOT_FOUND' });
        const now = new Date();
        const rows = await transaction.query<PayoutDestinationRow>(`
          INSERT INTO merchant_payout_destination (
            id, merchant_id, destination_ref, destination_fingerprint, display_name, status,
            created_by_user_id, published_by_user_id, published_at, created_at, updated_at
          ) VALUES ($1, $2, $3, $4, $5, 'published', $6, $6, $7, $7, $7)
          RETURNING id, merchant_id, destination_fingerprint, display_name, status, created_by_user_id,
            published_by_user_id, published_at, rejected_by_user_id, rejected_at, rejection_reason, created_at
        `, [uuidv7(), input.merchantId, input.destinationRef, input.destinationFingerprint, input.displayName, context.principal.userId, now]);
        const destination = rows[0];
        if (!destination) throw new Error('Payout destination insert returned no row.');
        await this.writeAudit(transaction, context, {
          merchantId: input.merchantId,
          action: 'merchant_payout_destination.configured',
          resourceType: 'merchant_payout_destination',
          resourceId: destination.id,
          reason: input.reason,
          afterSummary: { displayName: input.displayName, fingerprint: input.destinationFingerprint, status: 'published' },
        });
        return destinationFromRow(destination);
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException({ code: 'MERCHANT_PAYOUT_DESTINATION_ALREADY_EXISTS' });
      throw error;
    }
  }

  async confirmManualTransfer(applicationId: string, context: SettlementRequestContext) {
    this.requirePlatformPrincipal(context.principal);
    return this.postgres.transaction(async (transaction) => {
      const withdrawal = await this.lockWithdrawalById(transaction, applicationId);
      if (!withdrawal) throw new NotFoundException({ code: 'SETTLEMENT_APPLICATION_NOT_FOUND' });
      if (withdrawal.state === 'manual_transfer_confirmed') {
        return { applicationId: withdrawal.id, state: withdrawal.state, idempotentReplay: true };
      }
      if (withdrawal.state !== 'approved') {
        throw new ConflictException({ code: 'SETTLEMENT_APPLICATION_TRANSFER_STATE_INVALID' });
      }
      const now = new Date();
      const existing = await this.findPayoutRecord(transaction, withdrawal.id);
      if (existing) {
        if (existing.amount_fen !== withdrawal.requested_amount_fen || existing.state !== 'recorded') {
          throw new ConflictException({ code: 'SETTLEMENT_APPLICATION_EXTERNAL_RECORD_STATE_INVALID' });
        }
        const confirmed = await transaction.query<{ id: string }>(`
          UPDATE external_payout_record
          SET state = 'human_confirmed', human_confirmed_by_user_id = $2, human_confirmed_at = $3
          WHERE id = $1 AND state = 'recorded'
          RETURNING id
        `, [existing.id, context.principal.userId, now]);
        if (!confirmed[0]) throw new ConflictException({ code: 'SETTLEMENT_APPLICATION_EXTERNAL_RECORD_STATE_INVALID' });
      } else {
        await transaction.query(`
          INSERT INTO external_payout_record (
            id, application_id, recording_source, source_event_id, external_reference, amount_fen, currency,
            state, recorded_by_user_id, recorded_at, human_confirmed_by_user_id, human_confirmed_at, created_at
          ) VALUES ($1, $2, 'manual', NULL, $3, $4, 'CNY', 'human_confirmed', $5, $6, $5, $6, $6)
        `, [
          uuidv7(),
          withdrawal.id,
          `manual-confirmation:${uuidv7()}`,
          withdrawal.requested_amount_fen,
          context.principal.userId,
          now,
        ]);
      }
      await transaction.query(`
        UPDATE settlement_application
        SET state = 'manual_transfer_confirmed', manual_transfer_confirmed_at = $2,
            manual_transfer_confirmed_by_user_id = $3, updated_at = $2
        WHERE id = $1 AND state = 'approved'
      `, [withdrawal.id, now, context.principal.userId]);
      await this.writeAudit(transaction, context, {
        merchantId: withdrawal.merchant_id,
        action: 'settlement.manual_transfer_confirmed',
        resourceType: 'settlement_application',
        resourceId: withdrawal.id,
        reason: 'Manual external transfer confirmation completed without voucher input as configured.',
        afterSummary: { amountFen: safeFen(withdrawal.requested_amount_fen, 'withdrawal amount') },
      });
      return { applicationId: withdrawal.id, state: 'manual_transfer_confirmed', idempotentReplay: false };
    });
  }

  async recordManualRefund(input: RefundInput, context: SettlementRequestContext) {
    return this.postgres.transaction(async (transaction) => {
      const order = await this.lockRefundOrder(transaction, input.orderId);
      if (!order) throw new NotFoundException({ code: 'PAYMENT_ORDER_NOT_FOUND' });
      if (order.order_status !== 'paid') throw new ConflictException({ code: 'PAYMENT_ORDER_REFUND_STATE_INVALID' });
      const existing = await transaction.query<RefundRecordRow>(`
        SELECT id, refund_amount_fen, merchant_debit_fen
        FROM collection_refund_record
        WHERE order_id = $1 AND refund_reference = $2
        FOR UPDATE
      `, [order.id, input.refundReference]);
      if (existing[0]) {
        if (existing[0].refund_amount_fen !== String(input.refundAmountFen)
          || existing[0].merchant_debit_fen !== String(input.merchantDebitFen)) {
          throw new ConflictException({ code: 'MANUAL_REFUND_IDEMPOTENCY_CONFLICT' });
        }
        return { refundId: existing[0].id, orderId: order.id, idempotentReplay: true };
      }
      const totals = await transaction.query<{ refund_amount_fen: string; merchant_debit_fen: string }>(`
        SELECT COALESCE(SUM(refund_amount_fen), 0)::text AS refund_amount_fen,
               COALESCE(SUM(merchant_debit_fen), 0)::text AS merchant_debit_fen
        FROM collection_refund_record
        WHERE order_id = $1
      `, [order.id]);
      const refundedAmountFen = safeFen(totals[0]?.refund_amount_fen ?? '0', 'refund amount');
      const debitedAmountFen = safeFen(totals[0]?.merchant_debit_fen ?? '0', 'merchant debit');
      if (refundedAmountFen + input.refundAmountFen > safeFen(order.amount_fen, 'order amount')
        || debitedAmountFen + input.merchantDebitFen > safeFen(order.merchant_settlement_fen, 'merchant settlement')) {
        throw new ConflictException({ code: 'MANUAL_REFUND_EXCEEDS_ORDER_SETTLEMENT' });
      }
      const now = new Date();
      const refundId = uuidv7();
      const orderEventId = uuidv7();
      await transaction.query(`
        INSERT INTO order_event (
          id, order_id, merchant_id, event_type, from_status, to_status, source, payload, occurred_at
        ) VALUES ($1, $2, $3, 'manual_refund_recorded', 'paid', 'paid', 'backoffice', $4::jsonb, $5)
      `, [orderEventId, order.id, order.merchant_id, JSON.stringify({
        schemaVersion: 1,
        refundId,
        refundReference: input.refundReference,
        refundAmountFen: input.refundAmountFen,
        merchantDebitFen: input.merchantDebitFen,
        recordedByUserId: context.principal.userId,
      }), now]);
      await transaction.query(`
        INSERT INTO collection_refund_record (
          id, order_id, merchant_id, refund_reference, refund_amount_fen, merchant_debit_fen,
          order_event_id, recorded_by_user_id, recorded_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      `, [refundId, order.id, order.merchant_id, input.refundReference, input.refundAmountFen, input.merchantDebitFen, orderEventId, context.principal.userId, now]);
      await transaction.query(`
        INSERT INTO merchant_position_entry (
          id, merchant_id, source_order_type, source_order_id, position_side,
          entry_type, signed_amount_fen, source_event_id, occurred_at, created_at
        ) VALUES ($1, $2, 'collection', $3, 'platform_owes_merchant',
          'collection_refund', ($4::bigint * -1), $5, $6, $6)
      `, [uuidv7(), order.merchant_id, order.id, input.merchantDebitFen, orderEventId, now]);
      await appendMerchantFinanceEntry(transaction, {
        description: `Manual collection refund ${input.refundReference}.`,
        entryType: 'collection_refund_debit',
        idempotencyKey: `collection-refund:${refundId}`,
        merchantId: String(order.merchant_id),
        occurredAt: now,
        referenceId: refundId,
        referenceNo: input.refundReference,
        referenceType: 'collection_refund',
        signedAmountFen: -input.merchantDebitFen,
        sourceEventId: orderEventId,
      });
      await this.writeAudit(transaction, context, {
        merchantId: order.merchant_id,
        action: 'collection_refund.recorded',
        resourceType: 'collection_refund_record',
        resourceId: refundId,
        reason: input.reason,
        afterSummary: { orderId: order.id, refundReference: input.refundReference, refundAmountFen: input.refundAmountFen, merchantDebitFen: input.merchantDebitFen },
      });
      return { refundId, orderId: order.id, idempotentReplay: false };
    });
  }

  async recordManualAdjustment(input: ManualAdjustmentInput, context: SettlementRequestContext) {
    this.requirePlatformPrincipal(context.principal);
    return this.postgres.transaction(async (transaction) => {
      const merchant = await this.lockMerchant(transaction, input.merchantId);
      if (!merchant) throw new NotFoundException({ code: 'MERCHANT_NOT_FOUND' });
      if (merchant.status !== 'active') throw new ConflictException({ code: 'MERCHANT_MANUAL_ADJUSTMENT_STATUS_INVALID' });

      const existing = await transaction.query<ManualAdjustmentRow>(`
        SELECT id, merchant_id, idempotency_key, reason, signed_amount_fen, created_at
        FROM merchant_manual_adjustment
        WHERE idempotency_key = $1
        FOR UPDATE
      `, [input.idempotencyKey]);
      if (existing[0]) {
        if (String(existing[0].merchant_id) !== input.merchantId
          || existing[0].signed_amount_fen !== String(input.signedAmountFen)
          || existing[0].reason !== input.reason) {
          throw new ConflictException({ code: 'MANUAL_ADJUSTMENT_IDEMPOTENCY_CONFLICT' });
        }
        return {
          adjustmentId: existing[0].id,
          merchantId: String(existing[0].merchant_id),
          signedAmountFen: safeFen(existing[0].signed_amount_fen, 'manual adjustment amount', true),
          idempotentReplay: true,
        };
      }

      const now = new Date();
      const adjustmentId = uuidv7();
      await transaction.query(`
        INSERT INTO merchant_manual_adjustment (
          id, merchant_id, idempotency_key, signed_amount_fen, reason, created_by_user_id, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7)
      `, [adjustmentId, input.merchantId, input.idempotencyKey, input.signedAmountFen, input.reason, context.principal.userId, now]);
      await appendMerchantFinanceEntry(transaction, {
        description: input.reason,
        entryType: input.signedAmountFen > 0 ? 'manual_credit' : 'manual_debit',
        idempotencyKey: `manual-adjustment:${adjustmentId}`,
        merchantId: input.merchantId,
        occurredAt: now,
        referenceId: adjustmentId,
        referenceNo: input.idempotencyKey,
        referenceType: 'merchant_manual_adjustment',
        signedAmountFen: input.signedAmountFen,
      });
      await this.writeAudit(transaction, context, {
        merchantId: input.merchantId,
        action: 'settlement.manual_adjustment_recorded',
        resourceType: 'merchant_manual_adjustment',
        resourceId: adjustmentId,
        reason: input.reason,
        afterSummary: { idempotencyKey: input.idempotencyKey, signedAmountFen: input.signedAmountFen },
      });
      return { adjustmentId, merchantId: input.merchantId, signedAmountFen: input.signedAmountFen, idempotentReplay: false };
    });
  }

  /** Internal-only contract: a future Telegram adapter must authenticate the webhook before calling this method. */
  async recordTelegramPayout(input: { applicationId: string; sourceEventId: string; externalReference: string; recordedAt: Date }) {
    return this.postgres.transaction(async (transaction) => {
      const existingByEvent = await transaction.query<PayoutRecordRow>(`
        SELECT id, application_id, recording_source, source_event_id, external_reference, amount_fen, state
        FROM external_payout_record
        WHERE recording_source = 'telegram' AND source_event_id = $1
        FOR UPDATE
      `, [input.sourceEventId]);
      const withdrawal = await this.lockWithdrawalById(transaction, input.applicationId);
      if (!withdrawal || withdrawal.state !== 'approved') throw new ConflictException({ code: 'TELEGRAM_PAYOUT_APPLICATION_STATE_INVALID' });
      if (existingByEvent[0]) {
        if (existingByEvent[0].application_id !== withdrawal.id
          || existingByEvent[0].external_reference !== input.externalReference) {
          throw new ConflictException({ code: 'TELEGRAM_PAYOUT_IDEMPOTENCY_CONFLICT' });
        }
        return { applicationId: withdrawal.id, state: existingByEvent[0].state, idempotentReplay: true };
      }
      const existingByApplication = await this.findPayoutRecord(transaction, withdrawal.id);
      if (existingByApplication) throw new ConflictException({ code: 'TELEGRAM_PAYOUT_APPLICATION_ALREADY_RECORDED' });
      const inserted = await transaction.query<{ id: string }>(`
        INSERT INTO external_payout_record (
          id, application_id, recording_source, source_event_id, external_reference, amount_fen, currency,
          state, recorded_by_user_id, recorded_at, human_confirmed_by_user_id, human_confirmed_at, created_at
        ) VALUES ($1, $2, 'telegram', $3, $4, $5, 'CNY', 'recorded', NULL, $6, NULL, NULL, $6)
        ON CONFLICT DO NOTHING
        RETURNING id
      `, [uuidv7(), withdrawal.id, input.sourceEventId, input.externalReference, withdrawal.requested_amount_fen, input.recordedAt]);
      if (inserted.length === 0) {
        const concurrentEvent = await transaction.query<PayoutRecordRow>(`
          SELECT id, application_id, recording_source, source_event_id, external_reference, amount_fen, state
          FROM external_payout_record
          WHERE recording_source = 'telegram' AND source_event_id = $1
          FOR SHARE
        `, [input.sourceEventId]);
        if (!concurrentEvent[0]
          || concurrentEvent[0].application_id !== withdrawal.id
          || concurrentEvent[0].external_reference !== input.externalReference) {
          throw new ConflictException({ code: 'TELEGRAM_PAYOUT_IDEMPOTENCY_CONFLICT' });
        }
        return { applicationId: withdrawal.id, state: concurrentEvent[0].state, idempotentReplay: true };
      }
      return { applicationId: withdrawal.id, state: 'recorded', idempotentReplay: false };
    });
  }

  private async lockMerchant(transaction: PostgresTransaction, merchantId: string): Promise<MerchantRow | undefined> {
    const rows = await transaction.query<MerchantRow>(`
      SELECT id, status, payout_enabled FROM merchant WHERE id = $1 FOR UPDATE
    `, [merchantId]);
    return rows[0];
  }

  private async findWithdrawal(transaction: PostgresTransaction, merchantId: string, withdrawalNo: string): Promise<WithdrawalRow | undefined> {
    const rows = await transaction.query<WithdrawalRow>(`
      SELECT id, merchant_id, withdrawal_no, payout_destination_id, requested_amount_fen, currency, state,
             approved_at, manual_transfer_confirmed_at, created_at
      FROM settlement_application
      WHERE merchant_id = $1 AND withdrawal_no = $2
      FOR UPDATE
    `, [merchantId, withdrawalNo]);
    return rows[0];
  }

  private async lockWithdrawalById(transaction: PostgresTransaction, applicationId: string): Promise<WithdrawalRow | undefined> {
    const rows = await transaction.query<WithdrawalRow>(`
      SELECT id, merchant_id, withdrawal_no, payout_destination_id, requested_amount_fen, currency, state,
             approved_at, manual_transfer_confirmed_at, created_at
      FROM settlement_application
      WHERE id = $1
      FOR UPDATE
    `, [applicationId]);
    return rows[0];
  }

  private async lockRefundOrder(transaction: PostgresTransaction, orderId: string): Promise<RefundOrderRow | undefined> {
    const rows = await transaction.query<RefundOrderRow>(`
      SELECT id, merchant_id, amount_fen, merchant_settlement_fen, order_status
      FROM payment_order
      WHERE id = $1
      FOR UPDATE
    `, [orderId]);
    return rows[0];
  }

  private async findPayoutRecord(transaction: PostgresTransaction, applicationId: string): Promise<PayoutRecordRow | undefined> {
    const rows = await transaction.query<PayoutRecordRow>(`
      SELECT id, application_id, recording_source, source_event_id, external_reference, amount_fen, state,
             recorded_by_user_id
      FROM external_payout_record WHERE application_id = $1 FOR UPDATE
    `, [applicationId]);
    return rows[0];
  }

  private requireMerchantScope(principal: ConsolePrincipal): string {
    if (principal.subjectType !== 'merchant' || !principal.merchantId) {
      throw new ForbiddenException({ code: 'MERCHANT_SCOPE_REQUIRED' });
    }
    return principal.merchantId;
  }

  private requirePlatformPrincipal(principal: ConsolePrincipal): void {
    if (principal.subjectType !== 'platform') {
      throw new ForbiddenException({ code: 'PLATFORM_SETTLEMENT_SCOPE_REQUIRED' });
    }
  }

  private async writeAudit(
    transaction: PostgresTransaction,
    context: SettlementRequestContext,
    input: { merchantId: number | string; action: string; resourceType: string; resourceId: string; reason: string; beforeSummary?: Record<string, unknown>; afterSummary?: Record<string, unknown> },
  ): Promise<void> {
    await transaction.query(`
      INSERT INTO audit_event (
        id, request_id, actor_user_id, merchant_id, action, resource_type, resource_id,
        source_ip, reason, before_summary, after_summary, occurred_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::inet, $9, $10::jsonb, $11::jsonb, now())
    `, [
      uuidv7(), context.requestId, context.principal.userId, input.merchantId, input.action, input.resourceType,
      input.resourceId, context.sourceIp ?? null, input.reason,
      input.beforeSummary ? JSON.stringify(input.beforeSummary) : null,
      input.afterSummary ? JSON.stringify(input.afterSummary) : null,
    ]);
  }
}
