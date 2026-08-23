import { Injectable } from '@nestjs/common';

import { PostgresService } from '../persistence/postgres.service';

export type ManageOrderStatus = 'created' | 'routing' | 'awaiting_payment' | 'unknown' | 'paid' | 'failed' | 'expired' | 'closed';

export interface ManageOrderCatalogItem {
  appId: string;
  amountFen: number;
  createdAt: string;
  currency: 'CNY';
  merchantDisplayName: string;
  merchantNo: string;
  merchantOrderNo: string;
  notificationStatus: string;
  orderStatus: ManageOrderStatus;
  platformOrderId: string;
  productCode: string;
  reconciliationStatus: string;
  repairStatus: string;
  storageTier: 'live';
  updatedAt: string;
}

export interface ManageOrderDetail extends ManageOrderCatalogItem {
  events: readonly {
    eventType: string;
    fromStatus: string | null;
    occurredAt: string;
    source: string;
    toStatus: string | null;
  }[];
  notification: {
    automaticAttemptCount: number;
    attempts: readonly {
      automaticAttemptNo: number | null;
      completedAt: string | null;
      outcome: 'delivered' | 'failed' | null;
      responseStatus: number | null;
      startedAt: string;
      triggerType: 'automatic' | 'manual';
    }[];
    deliveredAt: string | null;
    lastErrorCode: string | null;
    lastErrorSafe: string | null;
    nextAttemptAt: string | null;
    state: 'pending' | 'inflight' | 'delivered' | 'failed' | 'stopped';
  } | null;
}

export interface ManageOrderFinancialOverview {
  agentOperatingFeeFen: string;
  completeFinancialSnapshotPaidOrderCount: string;
  merchantOperatingFeeFen: string;
  paidAmountFen: string;
  paidOrderCount: string;
  platformProfitFen: string;
  supplierCostFeeFen: string;
  totalCostFen: string;
  timeRange: {
    createdFrom: string;
    createdTo: string;
  };
  timezone: 'Asia/Shanghai';
}

export interface ManageMerchantNotificationAttempt {
  attemptId: string;
  automaticAttemptNo: number | null;
  completedAt: string | null;
  outcome: 'delivered' | 'failed' | null;
  responseStatus: number | null;
  startedAt: string;
  triggerType: 'automatic' | 'manual';
}

interface ManageOrderCatalogRow {
  amount_fen: string;
  app_id: string;
  created_at: Date;
  currency: 'CNY';
  id: string;
  merchant_display_name: string;
  merchant_id: string;
  merchant_no: string;
  merchant_order_no: string;
  notification_status: string;
  order_status: ManageOrderStatus;
  product_code: string;
  reconciliation_status: string;
  repair_status: string;
  updated_at: Date;
}

interface ManageOrderFinancialOverviewRow {
  agent_operating_fee_fen: string;
  complete_financial_snapshot_paid_order_count: string;
  merchant_operating_fee_fen: string;
  paid_amount_fen: string;
  paid_order_count: string;
  platform_profit_fen: string;
  supplier_cost_fee_fen: string;
  total_cost_fen: string;
}

function asSafeFen(value: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new Error('Database returned an unsafe fen amount.');
  }
  return parsed;
}

function itemFromRow(row: ManageOrderCatalogRow): ManageOrderCatalogItem {
  return {
    appId: row.app_id,
    amountFen: asSafeFen(row.amount_fen),
    createdAt: row.created_at.toISOString(),
    currency: row.currency,
    merchantDisplayName: row.merchant_display_name,
    merchantNo: row.merchant_no,
    merchantOrderNo: row.merchant_order_no,
    notificationStatus: row.notification_status,
    orderStatus: row.order_status,
    platformOrderId: row.id,
    productCode: row.product_code,
    reconciliationStatus: row.reconciliation_status,
    repairStatus: row.repair_status,
    storageTier: 'live',
    updatedAt: row.updated_at.toISOString(),
  };
}

@Injectable()
export class ManageOrderCatalogRepository {
  constructor(private readonly postgres: PostgresService) {}

  async list(input: {
    afterCreatedAt?: Date;
    afterOrderId?: string;
    amountFromFen?: number;
    amountToFen?: number;
    appId?: string;
    createdFrom: Date;
    createdTo: Date;
    limit: number;
    merchantNo?: string;
    merchantOrderNo?: string;
    notificationStatus?: string;
    orderStatus?: ManageOrderStatus;
    productCode?: string;
    reconciliationStatus?: string;
    repairStatus?: string;
  }): Promise<readonly ManageOrderCatalogItem[]> {
    const rows = await this.postgres.query<ManageOrderCatalogRow>(`
      SELECT payment_order.id, payment_order.created_at, payment_order.updated_at,
             merchant.merchant_no, merchant.display_name AS merchant_display_name,
             payment_order.merchant_id, merchant_app.app_id, payment_order.merchant_order_no,
             payment_order.product_code, payment_order.amount_fen, payment_order.currency,
             payment_order.order_status, payment_order.notification_status,
             payment_order.reconciliation_status, payment_order.repair_status
      FROM payment_order
      INNER JOIN payment_order_registry
        ON payment_order_registry.order_id = payment_order.id
       AND payment_order_registry.storage_tier = 'live'
      INNER JOIN merchant ON merchant.id = payment_order.merchant_id
      INNER JOIN merchant_app ON merchant_app.id = payment_order.app_id
       AND merchant_app.merchant_id = merchant.id
      WHERE payment_order.created_at >= $1
        AND payment_order.created_at < $2
        AND ($3::varchar IS NULL OR payment_order.order_status = $3)
        AND ($4::varchar IS NULL OR merchant.merchant_no = $4)
        AND ($5::varchar IS NULL OR merchant_app.app_id = $5)
        AND ($6::varchar IS NULL OR payment_order.merchant_order_no = $6)
        AND ($7::varchar IS NULL OR payment_order.product_code = $7)
        AND ($8::varchar IS NULL OR payment_order.notification_status = $8)
        AND ($9::varchar IS NULL OR payment_order.reconciliation_status = $9)
        AND ($10::varchar IS NULL OR payment_order.repair_status = $10)
        AND ($11::bigint IS NULL OR payment_order.amount_fen >= $11)
        AND ($12::bigint IS NULL OR payment_order.amount_fen <= $12)
        AND ($13::timestamptz IS NULL OR (payment_order.created_at, payment_order.id) < ($13, $14::uuid))
      ORDER BY payment_order.created_at DESC, payment_order.id DESC
      LIMIT $15
    `, [
      input.createdFrom,
      input.createdTo,
      input.orderStatus ?? null,
      input.merchantNo ?? null,
      input.appId ?? null,
      input.merchantOrderNo ?? null,
      input.productCode ?? null,
      input.notificationStatus ?? null,
      input.reconciliationStatus ?? null,
      input.repairStatus ?? null,
      input.amountFromFen ?? null,
      input.amountToFen ?? null,
      input.afterCreatedAt ?? null,
      input.afterOrderId ?? null,
      input.limit,
    ]);
    return rows.map(itemFromRow);
  }

  async financialOverview(input: {
    createdFrom: Date;
    createdTo: Date;
  }): Promise<ManageOrderFinancialOverview> {
    const rows = await this.postgres.query<ManageOrderFinancialOverviewRow>(`
      SELECT COUNT(*) FILTER (WHERE payment_order.order_status = 'paid')::text AS paid_order_count,
             COALESCE(SUM(payment_order.amount_fen) FILTER (WHERE payment_order.order_status = 'paid'), 0)::text
               AS paid_amount_fen,
             COUNT(*) FILTER (
               WHERE payment_order.order_status = 'paid'
                 AND payment_order.platform_profit_fen IS NOT NULL
             )::text AS complete_financial_snapshot_paid_order_count,
             COALESCE(SUM(payment_order.merchant_fee_fen) FILTER (
               WHERE payment_order.order_status = 'paid' AND payment_order.platform_profit_fen IS NOT NULL
             ), 0)::text AS merchant_operating_fee_fen,
             COALESCE(SUM(payment_order.supplier_cost_fee_fen) FILTER (
               WHERE payment_order.order_status = 'paid' AND payment_order.platform_profit_fen IS NOT NULL
             ), 0)::text AS supplier_cost_fee_fen,
             COALESCE(SUM(payment_order.agent_operating_fee_fen) FILTER (
               WHERE payment_order.order_status = 'paid' AND payment_order.platform_profit_fen IS NOT NULL
             ), 0)::text AS agent_operating_fee_fen,
             COALESCE(SUM(payment_order.channel_total_cost_fen) FILTER (
               WHERE payment_order.order_status = 'paid' AND payment_order.platform_profit_fen IS NOT NULL
             ), 0)::text AS total_cost_fen,
             COALESCE(SUM(payment_order.platform_profit_fen) FILTER (
               WHERE payment_order.order_status = 'paid' AND payment_order.platform_profit_fen IS NOT NULL
             ), 0)::text AS platform_profit_fen
      FROM payment_order
      INNER JOIN payment_order_registry
        ON payment_order_registry.order_id = payment_order.id
       AND payment_order_registry.storage_tier = 'live'
      WHERE payment_order.created_at >= $1
        AND payment_order.created_at < $2
    `, [input.createdFrom, input.createdTo]);
    const row = rows[0];
    if (!row || ![
      row.paid_order_count,
      row.paid_amount_fen,
      row.complete_financial_snapshot_paid_order_count,
      row.merchant_operating_fee_fen,
      row.supplier_cost_fee_fen,
      row.agent_operating_fee_fen,
      row.total_cost_fen,
    ].every((value) => /^\d+$/.test(value)) || !/^-?\d+$/.test(row.platform_profit_fen)) {
      throw new Error('Database returned an invalid financial overview aggregate.');
    }
    return {
      agentOperatingFeeFen: row.agent_operating_fee_fen,
      completeFinancialSnapshotPaidOrderCount: row.complete_financial_snapshot_paid_order_count,
      merchantOperatingFeeFen: row.merchant_operating_fee_fen,
      paidAmountFen: row.paid_amount_fen,
      paidOrderCount: row.paid_order_count,
      platformProfitFen: row.platform_profit_fen,
      supplierCostFeeFen: row.supplier_cost_fee_fen,
      totalCostFen: row.total_cost_fen,
      timeRange: {
        createdFrom: input.createdFrom.toISOString(),
        createdTo: input.createdTo.toISOString(),
      },
      timezone: 'Asia/Shanghai',
    };
  }

  async find(orderId: string): Promise<ManageOrderDetail | undefined> {
    const rows = await this.postgres.query<ManageOrderCatalogRow>(`
      SELECT payment_order.id, payment_order.created_at, payment_order.updated_at,
             merchant.merchant_no, merchant.display_name AS merchant_display_name,
             payment_order.merchant_id, merchant_app.app_id, payment_order.merchant_order_no,
             payment_order.product_code, payment_order.amount_fen, payment_order.currency,
             payment_order.order_status, payment_order.notification_status,
             payment_order.reconciliation_status, payment_order.repair_status
      FROM payment_order
      INNER JOIN payment_order_registry
        ON payment_order_registry.order_id = payment_order.id
       AND payment_order_registry.storage_tier = 'live'
      INNER JOIN merchant ON merchant.id = payment_order.merchant_id
      INNER JOIN merchant_app ON merchant_app.id = payment_order.app_id
       AND merchant_app.merchant_id = merchant.id
      WHERE payment_order.id = $1
      LIMIT 1
    `, [orderId]);
    const row = rows[0];
    if (!row) return undefined;
    const events = await this.postgres.query<{
      event_type: string; from_status: string | null; occurred_at: Date; source: string; to_status: string | null;
    }>(`
      SELECT event_type, from_status, to_status, source, occurred_at
      FROM order_event
      WHERE merchant_id = $1 AND order_id = $2
      ORDER BY occurred_at ASC, id ASC
    `, [row.merchant_id, orderId]);
    const schedules = await this.postgres.query<{
      automatic_attempt_count: number;
      delivered_at: Date | null;
      last_error_code: string | null;
      last_error_safe: string | null;
      next_attempt_at: Date | null;
      state: 'pending' | 'inflight' | 'delivered' | 'failed' | 'stopped';
    }>(`
      SELECT automatic_attempt_count, state, next_attempt_at, delivered_at, last_error_code, last_error_safe
      FROM merchant_notification_schedule
      WHERE order_id = $1
    `, [orderId]);
    const schedule = schedules[0];
    const attempts = schedule ? await this.postgres.query<{
      automatic_attempt_no: number | null;
      completed_at: Date | null;
      outcome: 'delivered' | 'failed' | null;
      response_status: number | null;
      started_at: Date;
      trigger_type: 'automatic' | 'manual';
    }>(`
      SELECT attempt.trigger_type, attempt.automatic_attempt_no, attempt.started_at,
             result.outcome, result.response_status, result.completed_at
      FROM merchant_notification_attempt AS attempt
      LEFT JOIN merchant_notification_attempt_result AS result ON result.attempt_id = attempt.id
      WHERE attempt.order_id = $1
      ORDER BY attempt.started_at DESC, attempt.id DESC
      LIMIT 100
    `, [orderId]) : [];
    return {
      ...itemFromRow(row),
      events: events.map((event) => ({
        eventType: event.event_type,
        fromStatus: event.from_status,
        occurredAt: event.occurred_at.toISOString(),
        source: event.source,
        toStatus: event.to_status,
      })),
      notification: schedule ? {
        automaticAttemptCount: schedule.automatic_attempt_count,
        attempts: attempts.map((attempt) => ({
          automaticAttemptNo: attempt.automatic_attempt_no,
          completedAt: attempt.completed_at?.toISOString() ?? null,
          outcome: attempt.outcome,
          responseStatus: attempt.response_status,
          startedAt: attempt.started_at.toISOString(),
          triggerType: attempt.trigger_type,
        })),
        deliveredAt: schedule.delivered_at?.toISOString() ?? null,
        lastErrorCode: schedule.last_error_code,
        lastErrorSafe: schedule.last_error_safe,
        nextAttemptAt: schedule.next_attempt_at?.toISOString() ?? null,
        state: schedule.state,
      } : null,
    };
  }

  async listNotificationAttempts(input: {
    afterAttemptId?: string;
    afterStartedAt?: Date;
    limit: number;
    orderId: string;
  }): Promise<readonly ManageMerchantNotificationAttempt[] | undefined> {
    const order = await this.postgres.query<{ id: string }>(`
      SELECT payment_order.id
      FROM payment_order
      INNER JOIN payment_order_registry
        ON payment_order_registry.order_id = payment_order.id
       AND payment_order_registry.storage_tier = 'live'
      WHERE payment_order.id = $1::uuid
      LIMIT 1
    `, [input.orderId]);
    if (!order[0]) return undefined;
    const rows = await this.postgres.query<{
      automatic_attempt_no: number | null;
      completed_at: Date | null;
      id: string;
      outcome: 'delivered' | 'failed' | null;
      response_status: number | null;
      started_at: Date;
      trigger_type: 'automatic' | 'manual';
    }>(`
      SELECT attempt.id, attempt.trigger_type, attempt.automatic_attempt_no, attempt.started_at,
             result.outcome, result.response_status, result.completed_at
      FROM merchant_notification_attempt AS attempt
      LEFT JOIN merchant_notification_attempt_result AS result ON result.attempt_id = attempt.id
      WHERE attempt.order_id = $1::uuid
        AND ($2::timestamptz IS NULL OR (attempt.started_at, attempt.id) < ($2::timestamptz, $3::uuid))
      ORDER BY attempt.started_at DESC, attempt.id DESC
      LIMIT $4::integer
    `, [
      input.orderId,
      input.afterStartedAt ?? null,
      input.afterAttemptId ?? null,
      input.limit,
    ]);
    return rows.map((row) => ({
      attemptId: row.id,
      automaticAttemptNo: row.automatic_attempt_no,
      completedAt: row.completed_at?.toISOString() ?? null,
      outcome: row.outcome,
      responseStatus: row.response_status,
      startedAt: row.started_at.toISOString(),
      triggerType: row.trigger_type,
    }));
  }
}
