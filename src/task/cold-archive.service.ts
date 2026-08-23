import { BadRequestException, Injectable, OnApplicationShutdown, ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Pool } from 'pg';

import { ApplicationConfigService } from '../config/application-config';
import { uuidv7 } from '../core/uuidv7';
import { PostgresService } from '../persistence/postgres.service';

const archiveDomain = 'payment_order';

type ArchiveManifestState = 'preparing' | 'copying' | 'copied' | 'validated' | 'completed' | 'failed' | 'rolled_back';

interface ArchiveManifestRow {
  id: string;
  state: ArchiveManifestState;
  lease_token: string | null;
  lease_expires_at: Date | null;
}

interface PaymentOrderSnapshotRow {
  id: string;
  registry_created_at: Date;
  request_fingerprint: string;
  created_at: Date;
  merchant_id: number;
  agent_id: number | null;
  channel_partner_id: number | null;
  app_id: string;
  merchant_order_no: string;
  product_code: string;
  amount_fen: string;
  currency: 'CNY';
  notify_url: string;
  order_status: string;
  notification_status: string;
  reconciliation_status: string;
  repair_status: string;
  product_id: string | null;
  merchant_pricing_version_id: string | null;
  merchant_rate_bps: number | null;
  merchant_fixed_fee_fen: string | null;
  merchant_rounding_mode: string | null;
  merchant_fee_fen: string | null;
  merchant_settlement_fen: string | null;
  paid_at: Date | null;
  notification_delivered_at: Date | null;
  order_source: string | null;
  channel_code: string | null;
  channel_name: string | null;
  channel_supplier_cost_rate_bps: number | null;
  channel_supplier_cost_fixed_fee_fen: string | null;
  agent_operating_rate_bps: number | null;
  agent_operating_fixed_fee_fen: string | null;
  supplier_cost_fee_fen: string | null;
  agent_operating_fee_fen: string | null;
  channel_total_cost_fen: string | null;
  platform_profit_fen: string | null;
  updated_at: Date;
}

interface OrderEventSnapshotRow {
  id: string;
  order_id: string;
  merchant_id: number;
  event_type: string;
  from_status: string | null;
  to_status: string | null;
  source: string;
  payload: unknown;
  occurred_at: Date;
}

interface ArchiveSummary {
  orderCount: number;
  amountFen: bigint;
  eventCount: number;
  contentChecksum: string;
  statusChecksum: string;
  eventChecksum: string;
}

interface ClaimedBatch {
  id: string;
  leaseToken: string;
  archiveAttemptId: string;
}

export interface ArchivePaymentOrderDayResult {
  sourceDayUtc: string;
  state: 'validated' | 'already_validated';
  orderCount: number;
  amountFen: string;
  eventCount: number;
  contentChecksum: string;
}

export interface ArchivedPaymentOrder {
  id: string;
  sourceDayUtc: string;
  merchantId: string;
  appId: string;
  merchantOrderNo: string;
  amountFen: string;
  currency: 'CNY';
  orderStatus: string;
  notificationStatus: string;
  reconciliationStatus: string;
  repairStatus: string;
  createdAt: string;
  events: ReadonlyArray<{
    id: string;
    eventType: string;
    fromStatus: string | null;
    toStatus: string | null;
    source: string;
    occurredAt: string;
  }>;
}

export interface ArchivedPaymentOrderSummary {
  amountFen: string;
  appId: string;
  createdAt: string;
  currency: 'CNY';
  id: string;
  merchantId: string;
  merchantOrderNo: string;
  notificationStatus: string;
  orderStatus: string;
  productCode: string;
  reconciliationStatus: string;
  repairStatus: string;
  sourceDayUtc: string;
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
}

function scalar(value: Date | number | string | null): string {
  if (value === null) return '<null>';
  return value instanceof Date ? value.toISOString() : String(value);
}

function appendDigest(hash: ReturnType<typeof createHash>, values: ReadonlyArray<Date | number | string | null>): void {
  hash.update(values.map(scalar).join('\u001f'));
  hash.update('\n');
}

function createSummary(): ArchiveSummary & { contentHash: ReturnType<typeof createHash>; statusHash: ReturnType<typeof createHash>; eventHash: ReturnType<typeof createHash> } {
  return {
    orderCount: 0,
    amountFen: 0n,
    eventCount: 0,
    contentChecksum: '',
    statusChecksum: '',
    eventChecksum: '',
    contentHash: createHash('sha256'),
    statusHash: createHash('sha256'),
    eventHash: createHash('sha256'),
  };
}

function finalizeSummary(summary: ReturnType<typeof createSummary>): ArchiveSummary {
  return {
    orderCount: summary.orderCount,
    amountFen: summary.amountFen,
    eventCount: summary.eventCount,
    contentChecksum: summary.contentHash.digest('hex'),
    statusChecksum: summary.statusHash.digest('hex'),
    eventChecksum: summary.eventHash.digest('hex'),
  };
}

function addOrderToSummary(summary: ReturnType<typeof createSummary>, order: PaymentOrderSnapshotRow): void {
  summary.orderCount += 1;
  summary.amountFen += BigInt(order.amount_fen);
  appendDigest(summary.contentHash, [
    order.id, order.registry_created_at, order.request_fingerprint, order.created_at,
    order.merchant_id, order.agent_id, order.channel_partner_id, order.app_id, order.merchant_order_no, order.product_code,
    order.amount_fen, order.currency, order.notify_url, order.order_status,
    order.notification_status, order.reconciliation_status, order.repair_status,
    order.product_id, order.merchant_pricing_version_id, order.merchant_rate_bps,
    order.merchant_fixed_fee_fen, order.merchant_rounding_mode, order.merchant_fee_fen,
    order.merchant_settlement_fen, order.paid_at, order.notification_delivered_at,
    order.order_source, order.channel_code, order.channel_name, order.channel_supplier_cost_rate_bps,
    order.channel_supplier_cost_fixed_fee_fen, order.agent_operating_rate_bps,
    order.agent_operating_fixed_fee_fen, order.supplier_cost_fee_fen,
    order.agent_operating_fee_fen, order.channel_total_cost_fen, order.platform_profit_fen,
    order.updated_at,
  ]);
  appendDigest(summary.statusHash, [
    order.id, order.order_status, order.notification_status, order.reconciliation_status, order.repair_status,
  ]);
}

function addEventToSummary(summary: ReturnType<typeof createSummary>, event: OrderEventSnapshotRow): void {
  summary.eventCount += 1;
  appendDigest(summary.eventHash, [
    event.id, event.order_id, event.merchant_id, event.event_type, event.from_status,
    event.to_status, event.source, canonicalJson(event.payload), event.occurred_at,
  ]);
}

function sameSummary(left: ArchiveSummary, right: ArchiveSummary): boolean {
  return left.orderCount === right.orderCount
    && left.amountFen === right.amountFen
    && left.eventCount === right.eventCount
    && left.contentChecksum === right.contentChecksum
    && left.statusChecksum === right.statusChecksum
    && left.eventChecksum === right.eventChecksum;
}

function parseUtcDay(sourceDayUtc: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(sourceDayUtc)) {
    throw new BadRequestException({ code: 'ARCHIVE_SOURCE_DAY_INVALID', message: 'sourceDayUtc must be an ISO UTC date (YYYY-MM-DD).' });
  }
  const start = new Date(`${sourceDayUtc}T00:00:00.000Z`);
  if (Number.isNaN(start.valueOf()) || start.toISOString().slice(0, 10) !== sourceDayUtc) {
    throw new BadRequestException({ code: 'ARCHIVE_SOURCE_DAY_INVALID', message: 'sourceDayUtc must be a real UTC calendar day.' });
  }
  return start;
}

@Injectable()
export class ColdArchiveService implements OnApplicationShutdown {
  private readonly archivePool?: Pool;
  private readonly coldSchema: 'cold_archive' | 'cold_data';
  private archivePoolShutdown?: Promise<void>;

  constructor(
    private readonly config: ApplicationConfigService,
    private readonly postgres: PostgresService,
  ) {
    const archiveDatabaseUrl = config.value.archiveDatabaseUrl ?? config.value.databaseUrl;
    this.coldSchema = config.value.archiveDatabaseUrl ? 'cold_archive' : 'cold_data';
    if (archiveDatabaseUrl) {
      this.archivePool = new Pool({ connectionString: archiveDatabaseUrl, max: 5 });
    }
  }

  async archivePaymentOrderDay(sourceDayUtc: string, now: Date = new Date()): Promise<ArchivePaymentOrderDayResult> {
    const dayStart = parseUtcDay(sourceDayUtc);
    const cutoff = new Date(now.valueOf() - 90 * 24 * 60 * 60 * 1_000);
    const dayEnd = new Date(dayStart.valueOf() + 24 * 60 * 60 * 1_000);
    if (dayEnd > cutoff) {
      throw new BadRequestException({
        code: 'ARCHIVE_RETENTION_NOT_REACHED',
        message: 'Only complete UTC days older than the 90-day hot-retention cutoff may be archived.',
      });
    }
    this.requireArchivePool();

    const claimed = await this.claimBatch(sourceDayUtc);
    if ('alreadyValidated' in claimed) return claimed.alreadyValidated;

    try {
      const expected = await this.scanLiveDay(sourceDayUtc, () => this.heartbeat(claimed));
      await this.recordExpected(claimed, expected);
      await this.copyLiveDayToColdStore(sourceDayUtc, claimed);
      const liveAfterCopy = await this.scanLiveDay(sourceDayUtc, () => this.heartbeat(claimed));
      const cold = await this.scanColdDay(sourceDayUtc, claimed.archiveAttemptId);

      if (!sameSummary(expected, liveAfterCopy)) {
        throw new Error('ARCHIVE_SOURCE_CHANGED_DURING_COPY');
      }
      if (!sameSummary(expected, cold)) {
        throw new Error('ARCHIVE_VALIDATION_MISMATCH');
      }

      await this.markValidated(claimed, cold);
      return {
        sourceDayUtc,
        state: 'validated',
        orderCount: cold.orderCount,
        amountFen: cold.amountFen.toString(),
        eventCount: cold.eventCount,
        contentChecksum: cold.contentChecksum,
      };
    } catch (error) {
      const code = error instanceof Error && /^ARCHIVE_[A-Z_]+$/.test(error.message)
        ? error.message
        : 'ARCHIVE_COPY_FAILED';
      await this.markFailed(claimed, code);
      throw error;
    }
  }

  async readArchivedPaymentOrder(orderId: string): Promise<ArchivedPaymentOrder | undefined> {
    const route = await this.postgres.query<{ source_day_utc: string; archive_attempt_id: string }>(`
      SELECT ((registry.created_at AT TIME ZONE 'UTC')::date)::text AS source_day_utc,
             manifest.archive_attempt_id
      FROM payment_order_registry AS registry
      INNER JOIN archive_manifest AS manifest
        ON manifest.source_domain = $2
       AND manifest.source_day_utc = (registry.created_at AT TIME ZONE 'UTC')::date
       AND manifest.state IN ('validated', 'completed')
      WHERE registry.order_id = $1::uuid
        AND manifest.archive_attempt_id IS NOT NULL
    `, [orderId, archiveDomain]);
    const verifiedRoute = route[0];
    if (!verifiedRoute) return undefined;

    const archivePool = this.requireArchivePool();
    const orders = await archivePool.query<PaymentOrderSnapshotRow & { source_day_utc: string }>(`
      SELECT id, source_day_utc::text AS source_day_utc, registry_created_at, request_fingerprint, created_at,
             merchant_id, agent_id, channel_partner_id, app_id, merchant_order_no, product_code, amount_fen, currency,
             notify_url, order_status, notification_status, reconciliation_status, repair_status,
             product_id, merchant_pricing_version_id, merchant_rate_bps, merchant_fixed_fee_fen,
             merchant_rounding_mode, merchant_fee_fen, merchant_settlement_fen,
             paid_at, notification_delivered_at, order_source, channel_code, channel_name,
             channel_supplier_cost_rate_bps, channel_supplier_cost_fixed_fee_fen,
             agent_operating_rate_bps, agent_operating_fixed_fee_fen, supplier_cost_fee_fen,
             agent_operating_fee_fen, channel_total_cost_fen, platform_profit_fen, updated_at
      FROM ${this.coldSchema}.payment_order
      WHERE archive_attempt_id = $1::uuid AND id = $2::uuid
    `, [verifiedRoute.archive_attempt_id, orderId]);
    const order = orders.rows[0];
    if (!order) return undefined;
    const events = await archivePool.query<OrderEventSnapshotRow>(`
      SELECT id, order_id, merchant_id, event_type, from_status, to_status, source, payload, occurred_at
      FROM ${this.coldSchema}.order_event
      WHERE archive_attempt_id = $1::uuid AND order_id = $2::uuid
      ORDER BY occurred_at ASC, id ASC
    `, [verifiedRoute.archive_attempt_id, orderId]);

    return {
      id: order.id,
      sourceDayUtc: order.source_day_utc,
      merchantId: String(order.merchant_id),
      appId: order.app_id,
      merchantOrderNo: order.merchant_order_no,
      amountFen: order.amount_fen,
      currency: order.currency,
      orderStatus: order.order_status,
      notificationStatus: order.notification_status,
      reconciliationStatus: order.reconciliation_status,
      repairStatus: order.repair_status,
      createdAt: order.created_at.toISOString(),
      events: events.rows.map((event) => ({
        id: event.id,
        eventType: event.event_type,
        fromStatus: event.from_status,
        toStatus: event.to_status,
        source: event.source,
        occurredAt: event.occurred_at.toISOString(),
      })),
    };
  }

  async listArchivedPaymentOrders(input: {
    afterCreatedAt?: Date;
    afterOrderId?: string;
    limit: number;
    merchantId?: string;
    merchantOrderNo?: string;
    orderStatus?: string;
    sourceDayUtc?: string;
  }): Promise<readonly ArchivedPaymentOrderSummary[]> {
    if (this.coldSchema !== 'cold_data') {
      throw new ServiceUnavailableException({
        code: 'COLD_ORDER_CATALOG_REQUIRES_SAME_DATABASE',
        message: 'Cold-order catalogue reads require the controlled same-database cold_data store.',
      });
    }
    const rows = await this.postgres.query<PaymentOrderSnapshotRow & { source_day_utc: string }>(`
      SELECT cold.id, cold.source_day_utc::text AS source_day_utc, cold.created_at,
             cold.merchant_id, cold.app_id, cold.merchant_order_no, cold.product_code,
             cold.amount_fen, cold.currency, cold.order_status, cold.notification_status,
             cold.reconciliation_status, cold.repair_status
      FROM cold_data.payment_order AS cold
      INNER JOIN archive_manifest AS manifest
        ON manifest.archive_attempt_id = cold.archive_attempt_id
       AND manifest.source_domain = $1
       AND manifest.source_day_utc = cold.source_day_utc
       AND manifest.state IN ('validated', 'completed')
      WHERE ($2::integer IS NULL OR cold.merchant_id = $2::integer)
        AND ($3::varchar IS NULL OR cold.merchant_order_no = $3::varchar)
        AND ($4::varchar IS NULL OR cold.order_status = $4::varchar)
        AND ($5::date IS NULL OR cold.source_day_utc = $5::date)
        AND ($6::timestamptz IS NULL OR (cold.created_at, cold.id) < ($6::timestamptz, $7::uuid))
      ORDER BY cold.created_at DESC, cold.id DESC
      LIMIT $8
    `, [
      archiveDomain,
      input.merchantId ?? null,
      input.merchantOrderNo ?? null,
      input.orderStatus ?? null,
      input.sourceDayUtc ?? null,
      input.afterCreatedAt ?? null,
      input.afterOrderId ?? null,
      input.limit,
    ]);
    return rows.map((row) => ({
      amountFen: row.amount_fen,
      appId: row.app_id,
      createdAt: row.created_at.toISOString(),
      currency: row.currency,
      id: row.id,
      merchantId: String(row.merchant_id),
      merchantOrderNo: row.merchant_order_no,
      notificationStatus: row.notification_status,
      orderStatus: row.order_status,
      productCode: row.product_code,
      reconciliationStatus: row.reconciliation_status,
      repairStatus: row.repair_status,
      sourceDayUtc: row.source_day_utc,
    }));
  }

  private requireArchivePool(): Pool {
    if (!this.archivePool) {
      throw new ServiceUnavailableException({
        code: 'ARCHIVE_PERSISTENCE_NOT_CONFIGURED',
        message: 'DATABASE_URL is required for same-database cold-data execution and recovery reads.',
      });
    }
    return this.archivePool;
  }

  private async claimBatch(sourceDayUtc: string): Promise<ClaimedBatch | { alreadyValidated: ArchivePaymentOrderDayResult }> {
    const token = uuidv7();
    const archiveAttemptId = uuidv7();
    return this.postgres.transaction(async (transaction) => {
      await transaction.query(`
        INSERT INTO archive_manifest (
          id, source_domain, source_day_utc, destination_ref, expected_count, expected_amount_fen,
          state
        ) VALUES ($1, $2, $3::date, $4::text, 0, 0, 'preparing')
        ON CONFLICT (source_domain, source_day_utc) DO NOTHING
      `, [uuidv7(), archiveDomain, sourceDayUtc, `${this.coldSchema}.payment_order`]);
      const manifests = await transaction.query<ArchiveManifestRow>(`
        SELECT id, state, lease_token, lease_expires_at
        FROM archive_manifest
        WHERE source_domain = $1 AND source_day_utc = $2::date
        FOR UPDATE
      `, [archiveDomain, sourceDayUtc]);
      const manifest = manifests[0];
      if (!manifest) throw new Error('ARCHIVE_MANIFEST_INTEGRITY_ERROR');
      if (manifest.state === 'validated' || manifest.state === 'completed') {
        const summaries = await transaction.query<{
          expected_count: string;
          expected_amount_fen: string;
          expected_event_count: string;
          content_checksum: string;
        }>(`
          SELECT expected_count, expected_amount_fen, expected_event_count, content_checksum
          FROM archive_manifest WHERE id = $1
        `, [manifest.id]);
        const summary = summaries[0];
        if (!summary) throw new Error('ARCHIVE_MANIFEST_INTEGRITY_ERROR');
        return {
          alreadyValidated: {
            sourceDayUtc,
            state: 'already_validated',
            orderCount: Number(summary.expected_count),
            amountFen: summary.expected_amount_fen,
            eventCount: Number(summary.expected_event_count),
            contentChecksum: summary.content_checksum,
          },
        };
      }
      if (manifest.state === 'copying' && manifest.lease_expires_at && manifest.lease_expires_at > new Date()) {
        throw new ServiceUnavailableException({
          code: 'ARCHIVE_BATCH_BUSY',
          message: 'A valid cold-archive lease already owns this UTC-day batch.',
        });
      }
      const claimedRows = await transaction.query<{ id: string }>(`
        UPDATE archive_manifest
        SET state = 'copying', lease_token = $2::uuid, archive_attempt_id = $3::uuid,
            lease_expires_at = now() + ($4::integer * interval '1 second'),
            failure_code = NULL, failed_at = NULL, validated_at = NULL
        WHERE id = $1
        RETURNING id
      `, [manifest.id, token, archiveAttemptId, this.config.value.archiveLeaseSeconds]);
      if (!claimedRows[0]) throw new Error('ARCHIVE_MANIFEST_INTEGRITY_ERROR');
      return { id: manifest.id, leaseToken: token, archiveAttemptId };
    });
  }

  private async heartbeat(claimed: ClaimedBatch): Promise<void> {
    const rows = await this.postgres.query<{ id: string }>(`
      UPDATE archive_manifest
      SET lease_expires_at = now() + ($3::integer * interval '1 second')
      WHERE id = $1 AND state = 'copying' AND lease_token = $2::uuid AND lease_expires_at > now()
      RETURNING id
    `, [claimed.id, claimed.leaseToken, this.config.value.archiveLeaseSeconds]);
    if (!rows[0]) throw new Error('ARCHIVE_LEASE_LOST');
  }

  private async recordExpected(claimed: ClaimedBatch, summary: ArchiveSummary): Promise<void> {
    const rows = await this.postgres.query<{ id: string }>(`
      UPDATE archive_manifest
      SET expected_count = $3, expected_amount_fen = $4, expected_event_count = $5,
          content_checksum = $6, status_checksum = $7, event_checksum = $8
      WHERE id = $1 AND state = 'copying' AND lease_token = $2::uuid
      RETURNING id
    `, [
      claimed.id, claimed.leaseToken, summary.orderCount, summary.amountFen.toString(), summary.eventCount,
      summary.contentChecksum, summary.statusChecksum, summary.eventChecksum,
    ]);
    if (!rows[0]) throw new Error('ARCHIVE_LEASE_LOST');
  }

  private async markValidated(claimed: ClaimedBatch, summary: ArchiveSummary): Promise<void> {
    const rows = await this.postgres.query<{ id: string }>(`
      UPDATE archive_manifest
      SET state = 'validated', archived_count = $3, archived_amount_fen = $4,
          archived_event_count = $5, archived_content_checksum = $6,
          archived_status_checksum = $7, archived_event_checksum = $8,
          validated_at = now(), lease_token = NULL, lease_expires_at = NULL
      WHERE id = $1 AND state = 'copying' AND lease_token = $2::uuid
      RETURNING id
    `, [
      claimed.id, claimed.leaseToken, summary.orderCount, summary.amountFen.toString(), summary.eventCount,
      summary.contentChecksum, summary.statusChecksum, summary.eventChecksum,
    ]);
    if (!rows[0]) throw new Error('ARCHIVE_LEASE_LOST');
  }

  private async markFailed(claimed: ClaimedBatch, failureCode: string): Promise<void> {
    await this.postgres.query(`
      UPDATE archive_manifest
      SET state = 'failed', failure_code = $3, failed_at = now(), lease_token = NULL, lease_expires_at = NULL
      WHERE id = $1 AND state = 'copying' AND lease_token = $2::uuid
    `, [claimed.id, claimed.leaseToken, failureCode]);
  }

  private async copyLiveDayToColdStore(sourceDayUtc: string, claimed: ClaimedBatch): Promise<void> {
    await this.scanLiveDay(sourceDayUtc, async (orders, events) => {
      await this.heartbeat(claimed);
      const archivePool = this.requireArchivePool();
      const client = await archivePool.connect();
      try {
        await client.query('BEGIN');
        await client.query(this.insertOrdersSql(), [JSON.stringify(orders.map((order) => ({
          ...order,
          source_day_utc: sourceDayUtc,
          archive_attempt_id: claimed.archiveAttemptId,
        })))]);
        if (events.length > 0) {
          await client.query(this.insertEventsSql(), [JSON.stringify(events.map((event) => ({
            ...event,
            source_day_utc: sourceDayUtc,
            archive_attempt_id: claimed.archiveAttemptId,
          })))]);
        }
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    });
  }

  private insertOrdersSql(): string {
    return `
      INSERT INTO ${this.coldSchema}.payment_order (
        archive_attempt_id, id, source_day_utc, registry_created_at, request_fingerprint, created_at, merchant_id, agent_id, channel_partner_id, app_id,
        merchant_order_no, product_code, amount_fen, currency, notify_url, order_status,
        notification_status, reconciliation_status, repair_status, product_id,
        merchant_pricing_version_id, merchant_rate_bps, merchant_fixed_fee_fen,
        merchant_rounding_mode, merchant_fee_fen, merchant_settlement_fen,
        paid_at, notification_delivered_at, order_source, channel_code, channel_name,
        channel_supplier_cost_rate_bps, channel_supplier_cost_fixed_fee_fen,
        agent_operating_rate_bps, agent_operating_fixed_fee_fen, supplier_cost_fee_fen,
        agent_operating_fee_fen, channel_total_cost_fen, platform_profit_fen, updated_at
      )
      SELECT archive_attempt_id, id, source_day_utc, registry_created_at, request_fingerprint, created_at, merchant_id, agent_id, channel_partner_id, app_id,
             merchant_order_no, product_code, amount_fen, currency, notify_url, order_status,
             notification_status, reconciliation_status, repair_status, product_id,
             merchant_pricing_version_id, merchant_rate_bps, merchant_fixed_fee_fen,
             merchant_rounding_mode, merchant_fee_fen, merchant_settlement_fen,
             paid_at, notification_delivered_at, order_source, channel_code, channel_name,
             channel_supplier_cost_rate_bps, channel_supplier_cost_fixed_fee_fen,
             agent_operating_rate_bps, agent_operating_fixed_fee_fen, supplier_cost_fee_fen,
             agent_operating_fee_fen, channel_total_cost_fen, platform_profit_fen, updated_at
      FROM jsonb_to_recordset($1::jsonb) AS source(
        archive_attempt_id UUID, id UUID, source_day_utc DATE, registry_created_at TIMESTAMPTZ, request_fingerprint CHAR(64),
        created_at TIMESTAMPTZ, merchant_id INTEGER, agent_id INTEGER, channel_partner_id INTEGER, app_id UUID, merchant_order_no VARCHAR(64),
        product_code VARCHAR(64), amount_fen BIGINT, currency CHAR(3), notify_url VARCHAR(2048),
        order_status VARCHAR(24), notification_status VARCHAR(24), reconciliation_status VARCHAR(24),
        repair_status VARCHAR(24), product_id UUID, merchant_pricing_version_id UUID, merchant_rate_bps INTEGER,
        merchant_fixed_fee_fen BIGINT, merchant_rounding_mode VARCHAR(24), merchant_fee_fen BIGINT,
        merchant_settlement_fen BIGINT, paid_at TIMESTAMPTZ, notification_delivered_at TIMESTAMPTZ,
        order_source VARCHAR(24), channel_code VARCHAR(64), channel_name VARCHAR(128), channel_supplier_cost_rate_bps INTEGER,
        channel_supplier_cost_fixed_fee_fen BIGINT, agent_operating_rate_bps INTEGER,
        agent_operating_fixed_fee_fen BIGINT, supplier_cost_fee_fen BIGINT,
        agent_operating_fee_fen BIGINT, channel_total_cost_fen BIGINT, platform_profit_fen BIGINT,
        updated_at TIMESTAMPTZ
      )
      ON CONFLICT (archive_attempt_id, id) DO NOTHING
    `;
  }

  private insertEventsSql(): string {
    return `
      INSERT INTO ${this.coldSchema}.order_event (
        archive_attempt_id, id, source_day_utc, order_id, merchant_id, event_type, from_status, to_status, source, payload, occurred_at
      )
      SELECT archive_attempt_id, id, source_day_utc, order_id, merchant_id, event_type, from_status, to_status, source, payload, occurred_at
      FROM jsonb_to_recordset($1::jsonb) AS source(
        archive_attempt_id UUID, id UUID, source_day_utc DATE, order_id UUID, merchant_id INTEGER, event_type VARCHAR(64),
        from_status VARCHAR(24), to_status VARCHAR(24), source VARCHAR(32), payload JSONB, occurred_at TIMESTAMPTZ
      )
      ON CONFLICT (archive_attempt_id, id) DO NOTHING
    `;
  }

  private async scanLiveDay(
    sourceDayUtc: string,
    onBatch?: (orders: readonly PaymentOrderSnapshotRow[], events: readonly OrderEventSnapshotRow[]) => Promise<void>,
  ): Promise<ArchiveSummary> {
    const summary = createSummary();
    let afterId: string | null = null;
    while (true) {
      const orders: readonly PaymentOrderSnapshotRow[] = await this.postgres.query<PaymentOrderSnapshotRow>(`
        SELECT payment.id, registry.created_at AS registry_created_at, registry.request_fingerprint,
               payment.created_at, payment.merchant_id, payment.agent_id, payment.channel_partner_id, payment.app_id, payment.merchant_order_no,
               payment.product_code, payment.amount_fen, payment.currency, payment.notify_url,
               payment.order_status, payment.notification_status, payment.reconciliation_status,
               payment.repair_status, payment.product_id, payment.merchant_pricing_version_id,
               payment.merchant_rate_bps, payment.merchant_fixed_fee_fen, payment.merchant_rounding_mode,
               payment.merchant_fee_fen, payment.merchant_settlement_fen,
               payment.paid_at, payment.notification_delivered_at, payment.order_source,
               payment.channel_code, payment.channel_name,
               payment.channel_supplier_cost_rate_bps, payment.channel_supplier_cost_fixed_fee_fen,
               payment.agent_operating_rate_bps, payment.agent_operating_fixed_fee_fen,
               payment.supplier_cost_fee_fen, payment.agent_operating_fee_fen,
               payment.channel_total_cost_fen, payment.platform_profit_fen, payment.updated_at
        FROM payment_order AS payment
        INNER JOIN payment_order_registry AS registry ON registry.order_id = payment.id
        WHERE payment.created_at >= ($1::date::timestamp AT TIME ZONE 'UTC')
          AND payment.created_at < (($1::date + 1)::timestamp AT TIME ZONE 'UTC')
          AND ($2::uuid IS NULL OR payment.id > $2::uuid)
        ORDER BY payment.id ASC
        LIMIT $3
      `, [sourceDayUtc, afterId, this.config.value.archiveCopyBatchSize]);
      if (orders.length === 0) break;
      const events = await this.postgres.query<OrderEventSnapshotRow>(`
        SELECT id, order_id, merchant_id, event_type, from_status, to_status, source, payload, occurred_at
        FROM order_event
        WHERE order_id = ANY($1::uuid[])
        ORDER BY order_id ASC, occurred_at ASC, id ASC
      `, [orders.map((order) => order.id)]);
      for (const order of orders) addOrderToSummary(summary, order);
      for (const event of events) addEventToSummary(summary, event);
      if (onBatch) await onBatch(orders, events);
      afterId = orders[orders.length - 1]?.id ?? null;
    }
    return finalizeSummary(summary);
  }

  private async scanColdDay(sourceDayUtc: string, archiveAttemptId: string): Promise<ArchiveSummary> {
    const archivePool = this.requireArchivePool();
    const summary = createSummary();
    let afterId: string | null = null;
    while (true) {
      const orders: { rows: PaymentOrderSnapshotRow[] } = await archivePool.query<PaymentOrderSnapshotRow>(`
        SELECT id, registry_created_at, request_fingerprint, created_at, merchant_id, agent_id, channel_partner_id, app_id,
               merchant_order_no, product_code, amount_fen, currency, notify_url, order_status,
               notification_status, reconciliation_status, repair_status, product_id,
               merchant_pricing_version_id, merchant_rate_bps, merchant_fixed_fee_fen,
               merchant_rounding_mode, merchant_fee_fen, merchant_settlement_fen,
               paid_at, notification_delivered_at, order_source, channel_code, channel_name,
               channel_supplier_cost_rate_bps, channel_supplier_cost_fixed_fee_fen,
               agent_operating_rate_bps, agent_operating_fixed_fee_fen, supplier_cost_fee_fen,
               agent_operating_fee_fen, channel_total_cost_fen, platform_profit_fen, updated_at
        FROM ${this.coldSchema}.payment_order
        WHERE source_day_utc = $1::date
          AND archive_attempt_id = $2::uuid
          AND ($3::uuid IS NULL OR id > $3::uuid)
        ORDER BY id ASC
        LIMIT $4
      `, [sourceDayUtc, archiveAttemptId, afterId, this.config.value.archiveCopyBatchSize]);
      if (orders.rows.length === 0) break;
      const events = await archivePool.query<OrderEventSnapshotRow>(`
        SELECT id, order_id, merchant_id, event_type, from_status, to_status, source, payload, occurred_at
        FROM ${this.coldSchema}.order_event
        WHERE archive_attempt_id = $1::uuid AND order_id = ANY($2::uuid[])
        ORDER BY order_id ASC, occurred_at ASC, id ASC
      `, [archiveAttemptId, orders.rows.map((order) => order.id)]);
      for (const order of orders.rows) addOrderToSummary(summary, order);
      for (const event of events.rows) addEventToSummary(summary, event);
      afterId = orders.rows[orders.rows.length - 1]?.id ?? null;
    }
    return finalizeSummary(summary);
  }

  async onApplicationShutdown(): Promise<void> {
    if (!this.archivePool) return;
    this.archivePoolShutdown ??= this.archivePool.end();
    await this.archivePoolShutdown;
  }
}
