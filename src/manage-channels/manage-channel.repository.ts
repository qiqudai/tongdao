import { Injectable } from '@nestjs/common';

import { uuidv7 } from '../core/uuidv7';
import { PostgresService, PostgresTransaction } from '../persistence/postgres.service';

export type ChannelLifecycleStatus = 'active' | 'suspended' | 'archived';
export type ChannelAccountVersionStatus = 'draft' | 'published' | 'rejected';
export type ChannelAmountRuleType = 'fixed' | 'range';

export interface ChannelRecord {
  id: string;
  supplierId: string;
  channelPartnerId: string | null;
  channelPartnerDisplayName: string | null;
  channelCode: string;
  displayName: string;
  externalChannelCode: string;
  status: ChannelLifecycleStatus;
  createdAt: string;
  updatedAt: string;
}

export interface ChannelAccountRecord {
  id: string;
  channelId: string;
  accountCode: string;
  displayName: string;
  status: ChannelLifecycleStatus;
  createdAt: string;
  updatedAt: string;
}

export interface ChannelAccountVersionRecord {
  id: string;
  channelAccountId: string;
  supplierConnectionVersionId: string;
  version: number;
  amountRuleType: ChannelAmountRuleType;
  fixedAmountsFen: number[];
  minAmountFen: number | null;
  maxAmountFen: number | null;
  costRateBps: number;
  costFixedFeeFen: number;
  merchantOperatingRateBps: number | null;
  merchantOperatingFixedFeeFen: number | null;
  agentOperatingRateBps: number;
  agentOperatingFixedFeeFen: number;
  status: ChannelAccountVersionStatus;
  createdByUserId: string;
  publishedByUserId: string | null;
  publishedAt: string | null;
  rejectedByUserId: string | null;
  rejectedAt: string | null;
  rejectionReason: string | null;
  createdAt: string;
}

/**
 * Business-channel projection of an immutable internal routing version.
 * The internal payment_channel_account identifier must not be exposed as a
 * portal-level "subaccount" concept.
 */
export type ChannelRateVersionRecord = Omit<ChannelAccountVersionRecord, 'channelAccountId'>;

export interface ChannelPartnerRecord {
  id: string;
  channelPartnerNo: string;
  displayName: string;
  status: ChannelLifecycleStatus;
  createdAt: string;
  updatedAt: string;
}

interface ChannelRow {
  id: string;
  supplier_id: string;
  channel_partner_id: number | null;
  channel_partner_display_name: string | null;
  channel_code: string;
  display_name: string;
  external_channel_code: string;
  status: ChannelLifecycleStatus;
  created_at: Date;
  updated_at: Date;
}

interface ChannelAccountRow {
  id: string;
  channel_id: string;
  account_code: string;
  display_name: string;
  status: ChannelLifecycleStatus;
  created_at: Date;
  updated_at: Date;
}

interface ChannelAccountVersionRow {
  id: string;
  channel_account_id: string;
  supplier_connection_version_id: string;
  version: number;
  amount_rule_type: ChannelAmountRuleType;
  fixed_amounts_fen: string[];
  min_amount_fen: string | null;
  max_amount_fen: string | null;
  cost_rate_bps: number;
  cost_fixed_fee_fen: string;
  merchant_operating_rate_bps: number | null;
  merchant_operating_fixed_fee_fen: string | null;
  agent_operating_rate_bps: number;
  agent_operating_fixed_fee_fen: string;
  status: ChannelAccountVersionStatus;
  created_by_user_id: string;
  published_by_user_id: string | null;
  published_at: Date | null;
  rejected_by_user_id: string | null;
  rejected_at: Date | null;
  rejection_reason: string | null;
  created_at: Date;
}

interface ChannelPartnerRow {
  id: number;
  channel_partner_no: string;
  display_name: string;
  status: ChannelLifecycleStatus;
  created_at: Date;
  updated_at: Date;
}

interface ChannelAccountLock extends ChannelAccountRow {
  channel_supplier_id: string;
  channel_status: ChannelLifecycleStatus;
  supplier_status: ChannelLifecycleStatus;
}

export interface ChannelAccountVersionLock extends ChannelAccountVersionRow {
  channel_status: ChannelLifecycleStatus;
  account_status: ChannelLifecycleStatus;
  supplier_status: ChannelLifecycleStatus;
  connection_status: 'draft' | 'published' | 'rejected';
  connection_supplier_id: string;
  channel_supplier_id: string;
}

function asSafeFen(value: string, field: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error(`Database returned an unsafe ${field}.`);
  return parsed;
}

function channelFromRow(row: ChannelRow): ChannelRecord {
  return {
    id: row.id,
    supplierId: row.supplier_id,
    channelPartnerId: row.channel_partner_id === null ? null : String(row.channel_partner_id),
    channelPartnerDisplayName: row.channel_partner_display_name,
    channelCode: row.channel_code,
    displayName: row.display_name,
    externalChannelCode: row.external_channel_code,
    status: row.status,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function accountFromRow(row: ChannelAccountRow): ChannelAccountRecord {
  return {
    id: row.id,
    channelId: row.channel_id,
    accountCode: row.account_code,
    displayName: row.display_name,
    status: row.status,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function accountVersionFromRow(row: ChannelAccountVersionRow): ChannelAccountVersionRecord {
  return {
    id: row.id,
    channelAccountId: row.channel_account_id,
    supplierConnectionVersionId: row.supplier_connection_version_id,
    version: row.version,
    amountRuleType: row.amount_rule_type,
    fixedAmountsFen: row.fixed_amounts_fen.map((value) => asSafeFen(value, 'fixed amount')),
    minAmountFen: row.min_amount_fen === null ? null : asSafeFen(row.min_amount_fen, 'minimum amount'),
    maxAmountFen: row.max_amount_fen === null ? null : asSafeFen(row.max_amount_fen, 'maximum amount'),
    costRateBps: row.cost_rate_bps,
    costFixedFeeFen: asSafeFen(row.cost_fixed_fee_fen, 'cost fixed fee'),
    merchantOperatingRateBps: row.merchant_operating_rate_bps,
    merchantOperatingFixedFeeFen: row.merchant_operating_fixed_fee_fen === null
      ? null
      : asSafeFen(row.merchant_operating_fixed_fee_fen, 'merchant operating fixed fee'),
    agentOperatingRateBps: row.agent_operating_rate_bps,
    agentOperatingFixedFeeFen: asSafeFen(row.agent_operating_fixed_fee_fen, 'agent operating fixed fee'),
    status: row.status,
    createdByUserId: row.created_by_user_id,
    publishedByUserId: row.published_by_user_id,
    publishedAt: row.published_at?.toISOString() ?? null,
    rejectedByUserId: row.rejected_by_user_id,
    rejectedAt: row.rejected_at?.toISOString() ?? null,
    rejectionReason: row.rejection_reason,
    createdAt: row.created_at.toISOString(),
  };
}

function channelRateVersionFromRow(row: ChannelAccountVersionRow): ChannelRateVersionRecord {
  const { channelAccountId, ...version } = accountVersionFromRow(row);
  void channelAccountId;
  return version;
}

function channelPartnerFromRow(row: ChannelPartnerRow): ChannelPartnerRecord {
  return {
    id: String(row.id),
    channelPartnerNo: row.channel_partner_no,
    displayName: row.display_name,
    status: row.status,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

@Injectable()
export class ManageChannelRepository {
  constructor(private readonly postgres: PostgresService) {}

  async listChannels(): Promise<readonly ChannelRecord[]> {
    const rows = await this.postgres.query<ChannelRow>(`
      SELECT channel.id, channel.supplier_id, channel.channel_partner_id,
        channel_partner.display_name AS channel_partner_display_name,
        channel.channel_code, channel.display_name, channel.external_channel_code,
        channel.status, channel.created_at, channel.updated_at
      FROM payment_channel AS channel
      LEFT JOIN channel_partner ON channel_partner.id = channel.channel_partner_id
      ORDER BY channel.channel_code ASC
    `);
    return rows.map(channelFromRow);
  }

  async listChannelPartners(): Promise<readonly ChannelPartnerRecord[]> {
    const rows = await this.postgres.query<ChannelPartnerRow>(`
      SELECT id, channel_partner_no, display_name, status, created_at, updated_at
      FROM channel_partner
      ORDER BY channel_partner_no ASC
    `);
    return rows.map(channelPartnerFromRow);
  }

  async createChannelPartner(
    transaction: PostgresTransaction,
    input: { channelPartnerNo: string; displayName: string },
  ): Promise<ChannelPartnerRecord> {
    const rows = await transaction.query<ChannelPartnerRow>(`
      INSERT INTO channel_partner (channel_partner_no, display_name, status)
      VALUES ($1, $2, 'active')
      RETURNING id, channel_partner_no, display_name, status, created_at, updated_at
    `, [input.channelPartnerNo, input.displayName]);
    const row = rows[0];
    if (!row) throw new Error('Channel partner insert returned no row.');
    return channelPartnerFromRow(row);
  }

  async listAccounts(channelId: string): Promise<readonly ChannelAccountRecord[]> {
    const rows = await this.postgres.query<ChannelAccountRow>(`
      SELECT id, channel_id, account_code, display_name, status, created_at, updated_at
      FROM payment_channel_account
      WHERE channel_id = $1
      ORDER BY account_code ASC
    `, [channelId]);
    return rows.map(accountFromRow);
  }

  async listAccountVersions(accountId: string): Promise<readonly ChannelAccountVersionRecord[]> {
    const rows = await this.postgres.query<ChannelAccountVersionRow>(`
      SELECT id, channel_account_id, supplier_connection_version_id, version, amount_rule_type,
        fixed_amounts_fen, min_amount_fen, max_amount_fen, cost_rate_bps, cost_fixed_fee_fen,
        merchant_operating_rate_bps, merchant_operating_fixed_fee_fen,
        agent_operating_rate_bps, agent_operating_fixed_fee_fen,
        status, created_by_user_id, published_by_user_id, published_at, rejected_by_user_id,
        rejected_at, rejection_reason, created_at
      FROM payment_channel_account_version
      WHERE channel_account_id = $1
      ORDER BY version DESC
    `, [accountId]);
    return rows.map(accountVersionFromRow);
  }

  async listChannelRateVersions(channelId: string): Promise<readonly ChannelRateVersionRecord[]> {
    const rows = await this.postgres.query<ChannelAccountVersionRow>(`
      SELECT account_version.id, account_version.channel_account_id,
        account_version.supplier_connection_version_id, account_version.version,
        account_version.amount_rule_type, account_version.fixed_amounts_fen,
        account_version.min_amount_fen, account_version.max_amount_fen,
        account_version.cost_rate_bps, account_version.cost_fixed_fee_fen,
        account_version.merchant_operating_rate_bps, account_version.merchant_operating_fixed_fee_fen,
        account_version.agent_operating_rate_bps, account_version.agent_operating_fixed_fee_fen,
        account_version.status, account_version.created_by_user_id,
        account_version.published_by_user_id, account_version.published_at,
        account_version.rejected_by_user_id, account_version.rejected_at,
        account_version.rejection_reason, account_version.created_at
      FROM payment_channel_account_version AS account_version
      INNER JOIN payment_channel_account AS account ON account.id = account_version.channel_account_id
      WHERE account.channel_id = $1
      ORDER BY account_version.version DESC, account_version.created_at DESC, account_version.id DESC
    `, [channelId]);
    return rows.map(channelRateVersionFromRow);
  }

  async createChannel(
    transaction: PostgresTransaction,
    input: {
      supplierId: string;
      channelPartnerId: string;
      channelCode: string;
      displayName: string;
      externalChannelCode: string;
    },
  ): Promise<ChannelRecord | undefined> {
    const rows = await transaction.query<ChannelRow>(`
      INSERT INTO payment_channel (
        id, supplier_id, channel_partner_id, channel_code, display_name, external_channel_code, status
      )
      SELECT $1, supplier.id, channel_partner.id, $4, $5, $6, 'active'
      FROM supplier
      INNER JOIN channel_partner ON channel_partner.id = $3::integer
      WHERE supplier.id = $2 AND supplier.status = 'active' AND channel_partner.status = 'active'
      RETURNING id, supplier_id, channel_partner_id,
        (SELECT display_name FROM channel_partner WHERE id = channel_partner_id) AS channel_partner_display_name,
        channel_code, display_name, external_channel_code, status, created_at, updated_at
    `, [
      uuidv7(), input.supplierId, input.channelPartnerId, input.channelCode,
      input.displayName, input.externalChannelCode,
    ]);
    return rows[0] ? channelFromRow(rows[0]) : undefined;
  }

  async lockChannelAccount(
    transaction: PostgresTransaction,
    accountId: string,
  ): Promise<ChannelAccountLock | undefined> {
    const rows = await transaction.query<ChannelAccountLock>(`
      SELECT account.id, account.channel_id, account.account_code, account.display_name,
        account.status, account.created_at, account.updated_at, channel.supplier_id AS channel_supplier_id,
        channel.status AS channel_status, supplier.status AS supplier_status
      FROM payment_channel_account AS account
      INNER JOIN payment_channel AS channel ON channel.id = account.channel_id
      INNER JOIN supplier ON supplier.id = channel.supplier_id
      WHERE account.id = $1
      FOR UPDATE OF account, channel, supplier
    `, [accountId]);
    return rows[0];
  }

  async lockChannelAccounts(
    transaction: PostgresTransaction,
    channelId: string,
  ): Promise<readonly ChannelAccountLock[]> {
    return transaction.query<ChannelAccountLock>(`
      SELECT account.id, account.channel_id, account.account_code, account.display_name,
        account.status, account.created_at, account.updated_at, channel.supplier_id AS channel_supplier_id,
        channel.status AS channel_status, supplier.status AS supplier_status
      FROM payment_channel_account AS account
      INNER JOIN payment_channel AS channel ON channel.id = account.channel_id
      INNER JOIN supplier ON supplier.id = channel.supplier_id
      WHERE account.channel_id = $1
      ORDER BY account.created_at ASC, account.id ASC
      FOR UPDATE OF account, channel, supplier
    `, [channelId]);
  }

  async createAccount(
    transaction: PostgresTransaction,
    input: { channelId: string; accountCode: string; displayName: string },
  ): Promise<ChannelAccountRecord | undefined> {
    const rows = await transaction.query<ChannelAccountRow>(`
      INSERT INTO payment_channel_account (id, channel_id, account_code, display_name, status)
      SELECT $1, channel.id, $3, $4, 'active'
      FROM payment_channel AS channel
      INNER JOIN supplier ON supplier.id = channel.supplier_id
      WHERE channel.id = $2 AND channel.status = 'active' AND supplier.status = 'active'
      RETURNING id, channel_id, account_code, display_name, status, created_at, updated_at
    `, [uuidv7(), input.channelId, input.accountCode, input.displayName]);
    return rows[0] ? accountFromRow(rows[0]) : undefined;
  }

  async connectionMatchesChannelSupplier(
    transaction: PostgresTransaction,
    connectionVersionId: string,
    supplierId: string,
  ): Promise<boolean> {
    const rows = await transaction.query<{ matches: boolean }>(`
      SELECT (connection.status = 'published' AND connection.supplier_id = $2) AS matches
      FROM supplier_connection_version AS connection
      WHERE connection.id = $1
      FOR KEY SHARE OF connection
    `, [connectionVersionId, supplierId]);
    return rows[0]?.matches === true;
  }

  async createPublishedAccountVersion(
    transaction: PostgresTransaction,
    input: {
      accountId: string;
      supplierConnectionVersionId: string;
      credentialRef: string;
      amountRuleType: ChannelAmountRuleType;
      fixedAmountsFen: readonly number[];
      minAmountFen?: number;
      maxAmountFen?: number;
      costRateBps: number;
      costFixedFeeFen: number;
      merchantOperatingRateBps: number;
      merchantOperatingFixedFeeFen: number;
      agentOperatingRateBps: number;
      agentOperatingFixedFeeFen: number;
      createdByUserId: string;
    },
  ): Promise<ChannelAccountVersionRecord> {
    const rows = await transaction.query<ChannelAccountVersionRow>(`
      INSERT INTO payment_channel_account_version (
        id, channel_account_id, supplier_connection_version_id, version, credential_ref,
        amount_rule_type, fixed_amounts_fen, min_amount_fen, max_amount_fen,
        cost_rate_bps, cost_fixed_fee_fen, merchant_operating_rate_bps, merchant_operating_fixed_fee_fen,
        agent_operating_rate_bps, agent_operating_fixed_fee_fen,
        status, created_by_user_id, published_by_user_id, published_at
      )
      SELECT $1, $2, $3, COALESCE(MAX(version), 0) + 1, $4,
        $5, $6::bigint[], $7, $8, $9, $10, $11, $12, $13, $14, 'published', $15, $15, clock_timestamp()
      FROM payment_channel_account_version
      WHERE channel_account_id = $2
      RETURNING id, channel_account_id, supplier_connection_version_id, version, amount_rule_type,
        fixed_amounts_fen, min_amount_fen, max_amount_fen, cost_rate_bps, cost_fixed_fee_fen,
        merchant_operating_rate_bps, merchant_operating_fixed_fee_fen,
        agent_operating_rate_bps, agent_operating_fixed_fee_fen,
        status, created_by_user_id, published_by_user_id, published_at, rejected_by_user_id,
        rejected_at, rejection_reason, created_at
    `, [
      uuidv7(), input.accountId, input.supplierConnectionVersionId, input.credentialRef,
      input.amountRuleType, input.fixedAmountsFen, input.minAmountFen ?? null, input.maxAmountFen ?? null,
      input.costRateBps, input.costFixedFeeFen, input.merchantOperatingRateBps,
      input.merchantOperatingFixedFeeFen, input.agentOperatingRateBps,
      input.agentOperatingFixedFeeFen, input.createdByUserId,
    ]);
    const row = rows[0];
    if (!row) throw new Error('Payment channel account version insert returned no row.');
    return accountVersionFromRow(row);
  }

  async lockAccountVersion(
    transaction: PostgresTransaction,
    accountId: string,
    version: number,
  ): Promise<ChannelAccountVersionLock | undefined> {
    const rows = await transaction.query<ChannelAccountVersionLock>(`
      SELECT account_version.id, account_version.channel_account_id,
        account_version.supplier_connection_version_id, account_version.version,
        account_version.amount_rule_type, account_version.fixed_amounts_fen,
        account_version.min_amount_fen, account_version.max_amount_fen,
        account_version.cost_rate_bps, account_version.cost_fixed_fee_fen,
        account_version.merchant_operating_rate_bps, account_version.merchant_operating_fixed_fee_fen,
        account_version.agent_operating_rate_bps, account_version.agent_operating_fixed_fee_fen,
        account_version.status,
        account_version.created_by_user_id, account_version.published_by_user_id,
        account_version.published_at, account_version.rejected_by_user_id,
        account_version.rejected_at, account_version.rejection_reason, account_version.created_at,
        channel.status AS channel_status, account.status AS account_status,
        supplier.status AS supplier_status, connection.status AS connection_status,
        connection.supplier_id AS connection_supplier_id, channel.supplier_id AS channel_supplier_id
      FROM payment_channel_account_version AS account_version
      INNER JOIN payment_channel_account AS account ON account.id = account_version.channel_account_id
      INNER JOIN payment_channel AS channel ON channel.id = account.channel_id
      INNER JOIN supplier ON supplier.id = channel.supplier_id
      INNER JOIN supplier_connection_version AS connection ON connection.id = account_version.supplier_connection_version_id
      WHERE account_version.channel_account_id = $1 AND account_version.version = $2
      FOR UPDATE OF account_version, account, channel, supplier, connection
    `, [accountId, version]);
    return rows[0];
  }

  async activateLegacyAccountVersion(
    transaction: PostgresTransaction,
    accountVersionId: string,
    actorUserId: string,
  ): Promise<ChannelAccountVersionRecord> {
    const rows = await transaction.query<ChannelAccountVersionRow>(`
      UPDATE payment_channel_account_version
      SET status = 'published', published_by_user_id = $2, published_at = clock_timestamp()
      WHERE id = $1 AND status = 'draft'
      RETURNING id, channel_account_id, supplier_connection_version_id, version, amount_rule_type,
        fixed_amounts_fen, min_amount_fen, max_amount_fen, cost_rate_bps, cost_fixed_fee_fen,
        merchant_operating_rate_bps, merchant_operating_fixed_fee_fen,
        agent_operating_rate_bps, agent_operating_fixed_fee_fen,
        status, created_by_user_id, published_by_user_id, published_at, rejected_by_user_id,
        rejected_at, rejection_reason, created_at
    `, [accountVersionId, actorUserId]);
    const row = rows[0];
    if (!row) throw new Error('Legacy payment channel account version activation returned no row.');
    return accountVersionFromRow(row);
  }

  async writeAudit(transaction: PostgresTransaction, audit: {
    requestId: string;
    actorUserId: string;
    action: string;
    resourceType: string;
    resourceId: string;
    sourceIp?: string;
    reason: string;
    beforeSummary?: Record<string, unknown>;
    afterSummary?: Record<string, unknown>;
  }): Promise<void> {
    await transaction.query(`
      INSERT INTO audit_event (
        id, request_id, actor_user_id, action, resource_type, resource_id, source_ip,
        reason, before_summary, after_summary, occurred_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7::inet, $8, $9::jsonb, $10::jsonb, now())
    `, [
      uuidv7(), audit.requestId, audit.actorUserId, audit.action, audit.resourceType, audit.resourceId,
      audit.sourceIp ?? null, audit.reason, JSON.stringify(audit.beforeSummary ?? null), JSON.stringify(audit.afterSummary ?? null),
    ]);
  }
}
