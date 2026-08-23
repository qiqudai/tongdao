import { Injectable } from '@nestjs/common';

import { PostgresService } from '../persistence/postgres.service';

export type MerchantOrderStatus = 'created' | 'routing' | 'awaiting_payment' | 'unknown' | 'paid' | 'failed' | 'expired' | 'closed';
export type MerchantOrderSource = 'api' | 'manual_test' | 'test';
export type MerchantRepairStatus = 'none' | 'requested' | 'approved' | 'rejected' | 'applied';

export interface MerchantOrderCatalogItem {
  platformOrderId: string;
  createdAt: string;
  paidAt: string | null;
  paymentDurationSeconds: number | null;
  updatedAt: string;
  appId: string;
  merchantOrderNo: string;
  productCode: string;
  channelCode: string | null;
  channelName: string | null;
  orderSource: MerchantOrderSource;
  amountFen: number;
  currency: 'CNY';
  orderStatus: MerchantOrderStatus;
  notificationStatus: string;
  notificationDeliveredAt: string | null;
  isCrossDayNotification: boolean;
  reconciliationStatus: string;
  repairStatus: MerchantRepairStatus;
  merchantRateBps: number;
  merchantFixedFeeFen: number;
  merchantFeeFen: number;
  merchantSettlementFen: number;
  storageTier: 'live';
}

export interface MerchantOrderDetail extends MerchantOrderCatalogItem {
  notificationAttemptCount: number;
  latestNotificationAttemptAt: string | null;
  events: readonly {
    eventType: string;
    fromStatus: string | null;
    toStatus: string | null;
    source: string;
    occurredAt: string;
  }[];
}

export interface MerchantNotificationAttemptCatalogItem {
  attemptId: string;
  automaticAttemptNo: number | null;
  completedAt: string | null;
  merchantOrderNo: string;
  notificationState: 'pending' | 'inflight' | 'delivered' | 'failed' | 'stopped';
  outcome: 'delivered' | 'failed' | null;
  platformOrderId: string;
  responseStatus: number | null;
  startedAt: string;
  triggerType: 'automatic' | 'manual';
}

interface MerchantOrderCatalogRow {
  id: string;
  created_at: Date;
  paid_at: Date | null;
  updated_at: Date;
  app_id: string;
  merchant_order_no: string;
  product_code: string;
  channel_code: string | null;
  channel_name: string | null;
  order_source: MerchantOrderSource;
  amount_fen: string;
  currency: 'CNY';
  order_status: MerchantOrderStatus;
  notification_status: string;
  notification_delivered_at: Date | null;
  is_cross_day_notification: boolean;
  reconciliation_status: string;
  repair_status: MerchantRepairStatus;
  merchant_rate_bps: number;
  merchant_fixed_fee_fen: string;
  merchant_fee_fen: string;
  merchant_settlement_fen: string;
}

interface MerchantOrderPaidAtFallbackRow {
  order_id: string;
  paid_at: Date;
  is_cross_day_notification: boolean;
}

export interface MerchantOrderCatalogQuery {
  merchantId: string;
  createdFrom?: Date;
  createdTo?: Date;
  paidFrom?: Date;
  paidTo?: Date;
  orderStatuses?: readonly MerchantOrderStatus[];
  notificationStatus?: string;
  appId?: string;
  productCode?: string;
  channelCode?: string;
  orderSource?: MerchantOrderSource;
  repairStatus?: MerchantRepairStatus;
  isCrossDayNotification?: boolean;
  merchantOrderNo?: string;
  platformOrderId?: string;
  afterCreatedAt?: Date;
  afterOrderId?: string;
  limit: number;
  offset?: number;
}

interface MerchantNotificationAttemptCatalogRow {
  attempt_id: string;
  automatic_attempt_no: number | null;
  completed_at: Date | null;
  merchant_order_no: string;
  notification_state: 'pending' | 'inflight' | 'delivered' | 'failed' | 'stopped';
  outcome: 'delivered' | 'failed' | null;
  order_id: string;
  response_status: number | null;
  started_at: Date;
  trigger_type: 'automatic' | 'manual';
}

function asSafeFen(value: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error('Database returned an unsafe fen amount.');
  return parsed;
}

function asSafeCount(value: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error('Database returned an unsafe merchant notification count.');
  return parsed;
}

function paymentDurationSeconds(createdAt: Date, paidAt: Date | null): number | null {
  if (paidAt === null) return null;
  const seconds = Math.trunc((paidAt.getTime() - createdAt.getTime()) / 1_000);
  if (!Number.isSafeInteger(seconds)) throw new Error('Database returned an unsafe payment duration.');
  return seconds;
}

function itemFromRow(row: MerchantOrderCatalogRow): MerchantOrderCatalogItem {
  return {
    platformOrderId: row.id,
    createdAt: row.created_at.toISOString(),
    paidAt: row.paid_at?.toISOString() ?? null,
    paymentDurationSeconds: paymentDurationSeconds(row.created_at, row.paid_at),
    updatedAt: row.updated_at.toISOString(),
    appId: row.app_id,
    merchantOrderNo: row.merchant_order_no,
    productCode: row.product_code,
    channelCode: row.channel_code,
    channelName: row.channel_name,
    orderSource: row.order_source,
    amountFen: asSafeFen(row.amount_fen),
    currency: row.currency,
    orderStatus: row.order_status,
    notificationStatus: row.notification_status,
    notificationDeliveredAt: row.notification_delivered_at?.toISOString() ?? null,
    isCrossDayNotification: row.is_cross_day_notification,
    reconciliationStatus: row.reconciliation_status,
    repairStatus: row.repair_status,
    merchantRateBps: row.merchant_rate_bps,
    merchantFixedFeeFen: asSafeFen(row.merchant_fixed_fee_fen),
    merchantFeeFen: asSafeFen(row.merchant_fee_fen),
    merchantSettlementFen: asSafeFen(row.merchant_settlement_fen),
    storageTier: 'live',
  };
}

function notificationAttemptFromRow(row: MerchantNotificationAttemptCatalogRow): MerchantNotificationAttemptCatalogItem {
  return {
    attemptId: row.attempt_id,
    automaticAttemptNo: row.automatic_attempt_no,
    completedAt: row.completed_at?.toISOString() ?? null,
    merchantOrderNo: row.merchant_order_no,
    notificationState: row.notification_state,
    outcome: row.outcome,
    platformOrderId: row.order_id,
    responseStatus: row.response_status,
    startedAt: row.started_at.toISOString(),
    triggerType: row.trigger_type,
  };
}

@Injectable()
export class MerchantOrderCatalogRepository {
  constructor(private readonly postgres: PostgresService) {}

  private async hydratePaidAtFallback(rows: readonly MerchantOrderCatalogRow[]): Promise<readonly MerchantOrderCatalogRow[]> {
    const fallbackOrderIds = rows
      .filter((row) => row.paid_at === null && row.order_status === 'paid')
      .map((row) => row.id);
    if (fallbackOrderIds.length === 0) return rows;
    const fallbackRows = await this.postgres.query<MerchantOrderPaidAtFallbackRow>(`
      SELECT DISTINCT ON (order_event.order_id)
             order_event.order_id,
             order_event.occurred_at AS paid_at,
             (
               payment_order.notification_delivered_at IS NOT NULL
               AND (order_event.occurred_at AT TIME ZONE 'Asia/Shanghai')::date
                 <> (payment_order.notification_delivered_at AT TIME ZONE 'Asia/Shanghai')::date
             ) AS is_cross_day_notification
      FROM order_event
      INNER JOIN payment_order ON payment_order.id = order_event.order_id
      WHERE order_event.order_id = ANY($1::uuid[])
        AND payment_order.paid_at IS NULL
        AND payment_order.order_status = 'paid'
        AND order_event.to_status = 'paid'
      ORDER BY order_event.order_id, order_event.occurred_at ASC, order_event.id ASC
    `, [fallbackOrderIds]);
    const fallbackByOrderId = new Map(fallbackRows.map((row) => [row.order_id, row]));
    return rows.map((row) => {
      const fallback = fallbackByOrderId.get(row.id);
      return fallback
        ? { ...row, paid_at: fallback.paid_at, is_cross_day_notification: fallback.is_cross_day_notification }
        : row;
    });
  }

  async listForMerchant(input: MerchantOrderCatalogQuery): Promise<readonly MerchantOrderCatalogItem[]> {
    const usesPaidEventFallback = input.paidFrom !== undefined
      || input.paidTo !== undefined
      || input.isCrossDayNotification !== undefined;
    const paidAtExpression = usesPaidEventFallback
      ? 'COALESCE(payment_order.paid_at, paid_event.paid_at)'
      : 'payment_order.paid_at';
    const paidEventJoin = usesPaidEventFallback ? `
      LEFT JOIN LATERAL (
        SELECT order_event.occurred_at AS paid_at
        FROM order_event
        WHERE payment_order.paid_at IS NULL
          AND payment_order.order_status = 'paid'
          AND order_event.order_id = payment_order.id
          AND order_event.to_status = 'paid'
        ORDER BY order_event.occurred_at ASC, order_event.id ASC
        LIMIT 1
      ) AS paid_event ON true` : '';
    const usesSimpleLiveRegistryPath = !usesPaidEventFallback
      && input.orderStatuses === undefined
      && input.notificationStatus === undefined
      && input.appId === undefined
      && input.productCode === undefined
      && input.channelCode === undefined
      && input.orderSource === undefined
      && input.repairStatus === undefined
      && input.merchantOrderNo === undefined
      && input.platformOrderId === undefined
      && input.afterCreatedAt === undefined
      && input.afterOrderId === undefined;
    const rows = usesSimpleLiveRegistryPath
      ? await this.postgres.query<MerchantOrderCatalogRow>(`
      WITH page AS MATERIALIZED (
        SELECT registry.order_id, registry.created_at
        FROM payment_order_registry AS registry
        WHERE registry.merchant_id = $1
          AND registry.storage_tier = 'live'
          AND ($2::timestamptz IS NULL OR registry.created_at >= $2)
          AND ($3::timestamptz IS NULL OR registry.created_at < $3)
          AND ($4::timestamptz IS NULL OR (registry.created_at, registry.order_id) < ($4, $5::uuid))
        ORDER BY registry.created_at DESC, registry.order_id DESC
        LIMIT $6
        OFFSET $7
      )
      SELECT payment_order.id, payment_order.created_at,
             payment_order.paid_at AS paid_at,
             payment_order.updated_at,
             merchant_app.app_id, payment_order.merchant_order_no, payment_order.product_code,
             payment_order.channel_code, payment_order.channel_name, payment_order.order_source,
             payment_order.amount_fen, payment_order.currency, payment_order.order_status,
             payment_order.notification_status, payment_order.notification_delivered_at,
             (payment_order.paid_at IS NOT NULL
              AND payment_order.notification_delivered_at IS NOT NULL
              AND (payment_order.paid_at AT TIME ZONE 'Asia/Shanghai')::date
                <> (payment_order.notification_delivered_at AT TIME ZONE 'Asia/Shanghai')::date
             ) AS is_cross_day_notification,
             payment_order.reconciliation_status, payment_order.repair_status,
             payment_order.merchant_rate_bps, payment_order.merchant_fixed_fee_fen,
             payment_order.merchant_fee_fen, payment_order.merchant_settlement_fen
      FROM page
      INNER JOIN payment_order
        ON payment_order.id = page.order_id
       AND payment_order.merchant_id = $1
      INNER JOIN merchant_app
        ON merchant_app.id = payment_order.app_id
       AND merchant_app.merchant_id = $1
      ORDER BY page.created_at DESC, page.order_id DESC
    `, [
        input.merchantId,
        input.createdFrom ?? null,
        input.createdTo ?? null,
        input.afterCreatedAt ?? null,
        input.afterOrderId ?? null,
        input.limit,
        input.offset ?? 0,
      ])
      : await this.postgres.query<MerchantOrderCatalogRow>(`
      SELECT payment_order.id, payment_order.created_at,
             ${paidAtExpression} AS paid_at,
             payment_order.updated_at,
             merchant_app.app_id, payment_order.merchant_order_no, payment_order.product_code,
             payment_order.channel_code, payment_order.channel_name, payment_order.order_source,
             payment_order.amount_fen, payment_order.currency, payment_order.order_status,
             payment_order.notification_status, payment_order.notification_delivered_at,
             (${paidAtExpression} IS NOT NULL
              AND payment_order.notification_delivered_at IS NOT NULL
              AND (${paidAtExpression} AT TIME ZONE 'Asia/Shanghai')::date
                <> (payment_order.notification_delivered_at AT TIME ZONE 'Asia/Shanghai')::date
             ) AS is_cross_day_notification,
             payment_order.reconciliation_status, payment_order.repair_status,
             payment_order.merchant_rate_bps, payment_order.merchant_fixed_fee_fen,
             payment_order.merchant_fee_fen, payment_order.merchant_settlement_fen
      FROM payment_order
      INNER JOIN payment_order_registry
        ON payment_order_registry.order_id = payment_order.id
       AND payment_order_registry.merchant_id = $1
       AND payment_order_registry.storage_tier = 'live'
      INNER JOIN merchant_app ON merchant_app.id = payment_order.app_id
       AND merchant_app.merchant_id = $1
      ${paidEventJoin}
      WHERE payment_order.merchant_id = $1
        AND ($2::timestamptz IS NULL OR payment_order.created_at >= $2)
        AND ($3::timestamptz IS NULL OR payment_order.created_at < $3)
        AND ($4::timestamptz IS NULL OR ${paidAtExpression} >= $4)
        AND ($5::timestamptz IS NULL OR ${paidAtExpression} < $5)
        AND ($6::varchar[] IS NULL OR payment_order.order_status = ANY($6))
        AND ($7::varchar IS NULL OR payment_order.notification_status = $7)
        AND ($8::varchar IS NULL OR merchant_app.app_id = $8)
        AND ($9::varchar IS NULL OR payment_order.product_code = $9)
        AND ($10::varchar IS NULL OR payment_order.channel_code = $10)
        AND ($11::varchar IS NULL OR payment_order.order_source = $11)
        AND (
          $12::varchar IS NULL OR payment_order.repair_status = $12
        )
        AND (
          $13::boolean IS NULL OR (
            ${paidAtExpression} IS NOT NULL
            AND payment_order.notification_delivered_at IS NOT NULL
            AND (${paidAtExpression} AT TIME ZONE 'Asia/Shanghai')::date
              <> (payment_order.notification_delivered_at AT TIME ZONE 'Asia/Shanghai')::date
          ) = $13
        )
        AND (
          ($14::varchar IS NULL AND $15::uuid IS NULL)
          OR payment_order.merchant_order_no = $14
          OR payment_order.id = $15
        )
        AND ($16::timestamptz IS NULL OR (payment_order.created_at, payment_order.id) < ($16, $17::uuid))
      ORDER BY payment_order.created_at DESC, payment_order.id DESC
      LIMIT $18
      OFFSET $19
    `, [
      input.merchantId,
      input.createdFrom ?? null,
      input.createdTo ?? null,
      input.paidFrom ?? null,
      input.paidTo ?? null,
      input.orderStatuses?.length ? input.orderStatuses : null,
      input.notificationStatus ?? null,
      input.appId ?? null,
      input.productCode ?? null,
      input.channelCode ?? null,
      input.orderSource ?? null,
      input.repairStatus ?? null,
      input.isCrossDayNotification ?? null,
      input.merchantOrderNo ?? null,
      input.platformOrderId ?? null,
      input.afterCreatedAt ?? null,
      input.afterOrderId ?? null,
      input.limit,
      input.offset ?? 0,
    ]);
    const resolvedRows = usesPaidEventFallback ? rows : await this.hydratePaidAtFallback(rows);
    return resolvedRows.map(itemFromRow);
  }

  async countForMerchant(input: Omit<MerchantOrderCatalogQuery, 'afterCreatedAt' | 'afterOrderId' | 'limit' | 'offset'>): Promise<number> {
    const usesPaidEventFallback = input.paidFrom !== undefined
      || input.paidTo !== undefined
      || input.isCrossDayNotification !== undefined;
    const paidAtExpression = usesPaidEventFallback
      ? 'COALESCE(payment_order.paid_at, paid_event.paid_at)'
      : 'payment_order.paid_at';
    const paidEventJoin = usesPaidEventFallback ? `
      LEFT JOIN LATERAL (
        SELECT order_event.occurred_at AS paid_at
        FROM order_event
        WHERE payment_order.paid_at IS NULL
          AND payment_order.order_status = 'paid'
          AND order_event.order_id = payment_order.id
          AND order_event.to_status = 'paid'
        ORDER BY order_event.occurred_at ASC, order_event.id ASC
        LIMIT 1
      ) AS paid_event ON true` : '';
    const usesSimpleLiveRegistryPath = !usesPaidEventFallback
      && input.orderStatuses === undefined
      && input.notificationStatus === undefined
      && input.appId === undefined
      && input.productCode === undefined
      && input.channelCode === undefined
      && input.orderSource === undefined
      && input.repairStatus === undefined
      && input.merchantOrderNo === undefined
      && input.platformOrderId === undefined;
    const rows = usesSimpleLiveRegistryPath
      ? await this.postgres.query<{ total: string }>(`
      SELECT COUNT(*)::text AS total
      FROM payment_order_registry AS registry
      WHERE registry.merchant_id = $1
        AND registry.storage_tier = 'live'
        AND ($2::timestamptz IS NULL OR registry.created_at >= $2)
        AND ($3::timestamptz IS NULL OR registry.created_at < $3)
    `, [input.merchantId, input.createdFrom ?? null, input.createdTo ?? null])
      : await this.postgres.query<{ total: string }>(`
      SELECT COUNT(*)::text AS total
      FROM payment_order
      INNER JOIN payment_order_registry
        ON payment_order_registry.order_id = payment_order.id
       AND payment_order_registry.merchant_id = $1
       AND payment_order_registry.storage_tier = 'live'
      INNER JOIN merchant_app ON merchant_app.id = payment_order.app_id
       AND merchant_app.merchant_id = $1
      ${paidEventJoin}
      WHERE payment_order.merchant_id = $1
        AND ($2::timestamptz IS NULL OR payment_order.created_at >= $2)
        AND ($3::timestamptz IS NULL OR payment_order.created_at < $3)
        AND ($4::timestamptz IS NULL OR ${paidAtExpression} >= $4)
        AND ($5::timestamptz IS NULL OR ${paidAtExpression} < $5)
        AND ($6::varchar[] IS NULL OR payment_order.order_status = ANY($6))
        AND ($7::varchar IS NULL OR payment_order.notification_status = $7)
        AND ($8::varchar IS NULL OR merchant_app.app_id = $8)
        AND ($9::varchar IS NULL OR payment_order.product_code = $9)
        AND ($10::varchar IS NULL OR payment_order.channel_code = $10)
        AND ($11::varchar IS NULL OR payment_order.order_source = $11)
        AND (
          $12::varchar IS NULL OR payment_order.repair_status = $12
        )
        AND (
          $13::boolean IS NULL OR (
            ${paidAtExpression} IS NOT NULL
            AND payment_order.notification_delivered_at IS NOT NULL
            AND (${paidAtExpression} AT TIME ZONE 'Asia/Shanghai')::date
              <> (payment_order.notification_delivered_at AT TIME ZONE 'Asia/Shanghai')::date
          ) = $13
        )
        AND (
          ($14::varchar IS NULL AND $15::uuid IS NULL)
          OR payment_order.merchant_order_no = $14
          OR payment_order.id = $15
        )
    `, [
      input.merchantId,
      input.createdFrom ?? null,
      input.createdTo ?? null,
      input.paidFrom ?? null,
      input.paidTo ?? null,
      input.orderStatuses?.length ? input.orderStatuses : null,
      input.notificationStatus ?? null,
      input.appId ?? null,
      input.productCode ?? null,
      input.channelCode ?? null,
      input.orderSource ?? null,
      input.repairStatus ?? null,
      input.isCrossDayNotification ?? null,
      input.merchantOrderNo ?? null,
      input.platformOrderId ?? null,
    ]);
    const total = Number(rows[0]?.total);
    if (!Number.isSafeInteger(total) || total < 0) throw new Error('Database returned an unsafe merchant order count.');
    return total;
  }

  async findForMerchant(merchantId: string, orderId: string): Promise<MerchantOrderDetail | undefined> {
    const rows = await this.postgres.query<MerchantOrderCatalogRow>(`
      SELECT payment_order.id, payment_order.created_at,
             COALESCE(payment_order.paid_at, paid_event.paid_at) AS paid_at,
             payment_order.updated_at,
             merchant_app.app_id, payment_order.merchant_order_no, payment_order.product_code,
             payment_order.channel_code, payment_order.channel_name, payment_order.order_source,
             payment_order.amount_fen, payment_order.currency, payment_order.order_status,
             payment_order.notification_status, payment_order.notification_delivered_at,
             (COALESCE(payment_order.paid_at, paid_event.paid_at) IS NOT NULL
              AND payment_order.notification_delivered_at IS NOT NULL
              AND (COALESCE(payment_order.paid_at, paid_event.paid_at) AT TIME ZONE 'Asia/Shanghai')::date
                <> (payment_order.notification_delivered_at AT TIME ZONE 'Asia/Shanghai')::date
             ) AS is_cross_day_notification,
             payment_order.reconciliation_status, payment_order.repair_status,
             payment_order.merchant_rate_bps, payment_order.merchant_fixed_fee_fen,
             payment_order.merchant_fee_fen, payment_order.merchant_settlement_fen
      FROM payment_order
      INNER JOIN payment_order_registry
        ON payment_order_registry.order_id = payment_order.id
       AND payment_order_registry.merchant_id = $1
       AND payment_order_registry.storage_tier = 'live'
      INNER JOIN merchant_app ON merchant_app.id = payment_order.app_id
       AND merchant_app.merchant_id = $1
      LEFT JOIN LATERAL (
        SELECT order_event.occurred_at AS paid_at
        FROM order_event
        WHERE payment_order.paid_at IS NULL
          AND payment_order.order_status = 'paid'
          AND order_event.order_id = payment_order.id
          AND order_event.to_status = 'paid'
        ORDER BY order_event.occurred_at ASC, order_event.id ASC
        LIMIT 1
      ) AS paid_event ON true
      WHERE payment_order.merchant_id = $1 AND payment_order.id = $2
      ORDER BY payment_order.created_at DESC
      LIMIT 1
    `, [merchantId, orderId]);
    const row = rows[0];
    if (!row) return undefined;
    const [eventRows, notificationSummaryRows] = await Promise.all([
      this.postgres.query<{
        event_type: string; from_status: string | null; to_status: string | null; source: string; occurred_at: Date;
      }>(`
        SELECT event_type, from_status, to_status, source, occurred_at
        FROM order_event
        WHERE merchant_id = $1 AND order_id = $2
        ORDER BY occurred_at ASC, id ASC
      `, [merchantId, orderId]),
      this.postgres.query<{ attempt_count: string; latest_attempt_at: Date | null }>(`
        SELECT COUNT(*)::text AS attempt_count, MAX(started_at) AS latest_attempt_at
        FROM merchant_notification_attempt
        WHERE merchant_id = $1::integer AND order_id = $2::uuid
      `, [merchantId, orderId]),
    ]);
    const notificationSummary = notificationSummaryRows[0];
    return {
      ...itemFromRow(row),
      notificationAttemptCount: asSafeCount(notificationSummary?.attempt_count ?? '0'),
      latestNotificationAttemptAt: notificationSummary?.latest_attempt_at?.toISOString() ?? null,
      events: eventRows.map((event) => ({
        eventType: event.event_type,
        fromStatus: event.from_status,
        toStatus: event.to_status,
        source: event.source,
        occurredAt: event.occurred_at.toISOString(),
      })),
    };
  }

  async listNotificationAttemptsForMerchant(input: {
    afterAttemptId?: string;
    afterStartedAt?: Date;
    createdFrom: Date;
    createdTo: Date;
    limit: number;
    merchantId: string;
    merchantOrderNo?: string;
    notificationState?: 'pending' | 'inflight' | 'delivered' | 'failed' | 'stopped';
  }): Promise<readonly MerchantNotificationAttemptCatalogItem[]> {
    const rows = await this.postgres.query<MerchantNotificationAttemptCatalogRow>(`
      SELECT attempt.id AS attempt_id, attempt.order_id, attempt.trigger_type, attempt.automatic_attempt_no,
             attempt.started_at, result.outcome, result.response_status, result.completed_at,
             payment_order.merchant_order_no, schedule.state AS notification_state
      FROM merchant_notification_attempt AS attempt
      INNER JOIN merchant_notification_schedule AS schedule ON schedule.order_id = attempt.order_id
      INNER JOIN payment_order ON payment_order.id = attempt.order_id
      INNER JOIN payment_order_registry AS registry
        ON registry.order_id = attempt.order_id
       AND registry.merchant_id = $1::integer
       AND registry.storage_tier = 'live'
      LEFT JOIN merchant_notification_attempt_result AS result ON result.attempt_id = attempt.id
      WHERE attempt.merchant_id = $1::integer
        AND attempt.started_at >= $2
        AND attempt.started_at < $3
        AND ($4::varchar IS NULL OR payment_order.merchant_order_no = $4)
        AND ($5::varchar IS NULL OR schedule.state = $5)
        AND ($6::timestamptz IS NULL OR (attempt.started_at, attempt.id) < ($6, $7::uuid))
      ORDER BY attempt.started_at DESC, attempt.id DESC
      LIMIT $8
    `, [
      input.merchantId,
      input.createdFrom,
      input.createdTo,
      input.merchantOrderNo ?? null,
      input.notificationState ?? null,
      input.afterStartedAt ?? null,
      input.afterAttemptId ?? null,
      input.limit,
    ]);
    return rows.map(notificationAttemptFromRow);
  }
}
