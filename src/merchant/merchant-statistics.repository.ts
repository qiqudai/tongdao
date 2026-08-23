import { Injectable } from '@nestjs/common';

import { PostgresService, PostgresTransaction } from '../persistence/postgres.service';

export const merchantStatisticsTimezone = 'Asia/Shanghai' as const;

export interface MerchantOperationalAggregate {
  orderCount: number;
  paidOrderCount: number;
  unpaidOrderCount: number;
  requestedAmountFen: number;
  paidAmountFen: number;
  unpaidAmountFen: number;
  merchantFeeFen: number;
  merchantSettlementFen: number;
  successRate: number | null;
}

export interface MerchantDashboardTrendItem {
  businessDate: string;
  merchantSettlementFen: number;
  orderCount: number;
  paidOrderCount: number;
  unpaidOrderCount: number;
}

export interface MerchantChannelSuccessItem extends MerchantOperationalAggregate {
  channelCode: string;
  channelName: string;
  failedOrderCount: number;
}

export interface MerchantDailyStatementItem extends MerchantOperationalAggregate {
  businessDate: string;
}

interface AggregateRow {
  merchant_fee_fen: string;
  merchant_settlement_fen: string;
  order_count: string;
  paid_amount_fen: string;
  paid_order_count: string;
  requested_amount_fen: string;
}

interface DashboardTrendRow {
  business_date: string;
  merchant_settlement_fen: string;
  order_count: string;
  paid_order_count: string;
}

interface BalanceRow {
  available_amount_fen: string;
  updated_at: Date;
}

interface ChannelAggregateRow extends AggregateRow {
  channel_code: string;
  channel_name: string;
}

interface DailyStatementRow extends AggregateRow {
  business_date: string;
}

function asSafeInteger(value: string, field: string, allowNegative = false): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || (!allowNegative && parsed < 0)) {
    throw new Error(`Database returned an unsafe ${field}.`);
  }
  return parsed;
}

function successRate(paidOrderCount: number, orderCount: number): number | null {
  return orderCount === 0 ? null : paidOrderCount / orderCount;
}

function aggregateFromRow(row: AggregateRow): MerchantOperationalAggregate {
  const orderCount = asSafeInteger(row.order_count, 'order count');
  const paidOrderCount = asSafeInteger(row.paid_order_count, 'paid order count');
  const requestedAmountFen = asSafeInteger(row.requested_amount_fen, 'requested amount');
  const paidAmountFen = asSafeInteger(row.paid_amount_fen, 'paid amount');
  const merchantFeeFen = asSafeInteger(row.merchant_fee_fen, 'merchant fee');
  const merchantSettlementFen = asSafeInteger(row.merchant_settlement_fen, 'merchant settlement');
  return {
    orderCount,
    paidOrderCount,
    unpaidOrderCount: orderCount - paidOrderCount,
    requestedAmountFen,
    paidAmountFen,
    unpaidAmountFen: requestedAmountFen - paidAmountFen,
    merchantFeeFen,
    merchantSettlementFen,
    successRate: successRate(paidOrderCount, orderCount),
  };
}

function summarizeAggregates(items: readonly MerchantOperationalAggregate[]): MerchantOperationalAggregate {
  const summary = items.reduce<MerchantOperationalAggregate>((result, item) => ({
    orderCount: result.orderCount + item.orderCount,
    paidOrderCount: result.paidOrderCount + item.paidOrderCount,
    unpaidOrderCount: result.unpaidOrderCount + item.unpaidOrderCount,
    requestedAmountFen: result.requestedAmountFen + item.requestedAmountFen,
    paidAmountFen: result.paidAmountFen + item.paidAmountFen,
    unpaidAmountFen: result.unpaidAmountFen + item.unpaidAmountFen,
    merchantFeeFen: result.merchantFeeFen + item.merchantFeeFen,
    merchantSettlementFen: result.merchantSettlementFen + item.merchantSettlementFen,
    successRate: null,
  }), {
    orderCount: 0,
    paidOrderCount: 0,
    unpaidOrderCount: 0,
    requestedAmountFen: 0,
    paidAmountFen: 0,
    unpaidAmountFen: 0,
    merchantFeeFen: 0,
    merchantSettlementFen: 0,
    successRate: null,
  });
  return { ...summary, successRate: successRate(summary.paidOrderCount, summary.orderCount) };
}

const aggregateSelectSql = `
  SELECT COUNT(*)::bigint AS order_count,
         COUNT(*) FILTER (WHERE payment_order.order_status = 'paid')::bigint AS paid_order_count,
         COALESCE(SUM(payment_order.amount_fen), 0)::bigint AS requested_amount_fen,
         COALESCE(SUM(payment_order.amount_fen) FILTER (WHERE payment_order.order_status = 'paid'), 0)::bigint AS paid_amount_fen,
         COALESCE(SUM(payment_order.merchant_fee_fen) FILTER (WHERE payment_order.order_status = 'paid'), 0)::bigint AS merchant_fee_fen,
         COALESCE(SUM(payment_order.merchant_settlement_fen) FILTER (WHERE payment_order.order_status = 'paid'), 0)::bigint AS merchant_settlement_fen
  FROM payment_order`;

const liveRegistryJoinSql = `
  INNER JOIN payment_order_registry
    ON payment_order_registry.order_id = payment_order.id
   AND payment_order_registry.storage_tier = 'live'`;

const aggregateSql = `${aggregateSelectSql}${liveRegistryJoinSql}
  WHERE payment_order.merchant_id = $1::integer
    AND payment_order.created_at >= $2::timestamptz
    AND payment_order.created_at < $3::timestamptz
`;

const directAggregateSql = `${aggregateSelectSql}
  WHERE payment_order.merchant_id = $1::integer
    AND payment_order.created_at >= $2::timestamptz
    AND payment_order.created_at < $3::timestamptz
`;

@Injectable()
export class MerchantStatisticsRepository {
  constructor(private readonly postgres: PostgresService) {}

  async dashboard(input: {
    asOf: Date;
    merchantId: string;
    todayFrom: Date;
    trendFrom: Date;
  }): Promise<{
    availableBalanceFen: number;
    availableBalanceUpdatedAt: string | null;
    incomeTrend: readonly MerchantDashboardTrendItem[];
    today: MerchantOperationalAggregate;
  }> {
    return this.postgres.transaction(async (transaction) => {
      await transaction.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const useRegistryScope = await this.requiresRegistryScope(
        transaction,
        input.merchantId,
        input.trendFrom,
        input.asOf,
      );
      const today = await this.aggregate(transaction, input.merchantId, input.todayFrom, input.asOf, useRegistryScope);
      const incomeTrend = await this.listDashboardTrend(
        transaction,
        input.merchantId,
        input.trendFrom,
        input.asOf,
        useRegistryScope,
      );
      const balanceRows = await transaction.query<BalanceRow>(`
        SELECT available_amount_fen, updated_at
        FROM merchant_withdrawable_balance
        WHERE merchant_id = $1::integer
      `, [input.merchantId]);
      return {
        availableBalanceFen: balanceRows[0]
          ? asSafeInteger(balanceRows[0].available_amount_fen, 'available balance', true)
          : 0,
        availableBalanceUpdatedAt: balanceRows[0]?.updated_at.toISOString() ?? null,
        incomeTrend,
        today,
      };
    });
  }

  async channelSuccess(input: {
    createdFrom: Date;
    createdTo: Date;
    merchantId: string;
  }): Promise<{ items: readonly MerchantChannelSuccessItem[]; summary: MerchantOperationalAggregate }> {
    return this.postgres.transaction(async (transaction) => {
      await transaction.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
      const useRegistryScope = await this.requiresRegistryScope(
        transaction,
        input.merchantId,
        input.createdFrom,
        input.createdTo,
      );
      const registryJoin = useRegistryScope ? liveRegistryJoinSql : '';
      const rows = await transaction.query<ChannelAggregateRow>(`
          SELECT COALESCE(payment_order.channel_code, 'unknown') AS channel_code,
                 COALESCE(payment_order.channel_name, '未知通道') AS channel_name,
                 COUNT(*)::bigint AS order_count,
                 COUNT(*) FILTER (WHERE payment_order.order_status = 'paid')::bigint AS paid_order_count,
                 COALESCE(SUM(payment_order.amount_fen), 0)::bigint AS requested_amount_fen,
                 COALESCE(SUM(payment_order.amount_fen) FILTER (WHERE payment_order.order_status = 'paid'), 0)::bigint AS paid_amount_fen,
                 COALESCE(SUM(payment_order.merchant_fee_fen) FILTER (WHERE payment_order.order_status = 'paid'), 0)::bigint AS merchant_fee_fen,
                 COALESCE(SUM(payment_order.merchant_settlement_fen) FILTER (WHERE payment_order.order_status = 'paid'), 0)::bigint AS merchant_settlement_fen
          FROM payment_order
          ${registryJoin}
          WHERE payment_order.merchant_id = $1::integer
            AND payment_order.created_at >= $2::timestamptz
            AND payment_order.created_at < $3::timestamptz
          GROUP BY payment_order.channel_code, payment_order.channel_name
          ORDER BY paid_order_count DESC, order_count DESC, channel_code ASC
        `, [input.merchantId, input.createdFrom, input.createdTo]);
      const aggregates = rows.map(aggregateFromRow);
      return {
        summary: summarizeAggregates(aggregates),
        items: rows.map((row, index) => {
          const aggregate = aggregates[index]!;
          return {
            ...aggregate,
            channelCode: row.channel_code,
            channelName: row.channel_name,
            failedOrderCount: aggregate.unpaidOrderCount,
          };
        }),
      };
    });
  }

  async dailyStatements(input: {
    createdFrom: Date;
    createdTo: Date;
    limit: number;
    merchantId: string;
    offset: number;
  }): Promise<readonly MerchantDailyStatementItem[]> {
    return this.postgres.transaction(async (transaction) => {
      await transaction.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
      const useRegistryScope = await this.requiresRegistryScope(
        transaction,
        input.merchantId,
        input.createdFrom,
        input.createdTo,
      );
      const registryJoin = useRegistryScope ? liveRegistryJoinSql : '';
      const rows = await transaction.query<DailyStatementRow>(`
      WITH business_days AS (
        SELECT day::date AS business_date
        FROM generate_series(
          ($2::timestamptz AT TIME ZONE '${merchantStatisticsTimezone}')::date,
          (($3::timestamptz - interval '1 microsecond') AT TIME ZONE '${merchantStatisticsTimezone}')::date,
          interval '1 day'
        ) AS day
      ), aggregates AS (
        SELECT (payment_order.created_at AT TIME ZONE '${merchantStatisticsTimezone}')::date AS business_date,
               COUNT(*)::bigint AS order_count,
               COUNT(*) FILTER (WHERE payment_order.order_status = 'paid')::bigint AS paid_order_count,
               COALESCE(SUM(payment_order.amount_fen), 0)::bigint AS requested_amount_fen,
               COALESCE(SUM(payment_order.amount_fen) FILTER (WHERE payment_order.order_status = 'paid'), 0)::bigint AS paid_amount_fen,
               COALESCE(SUM(payment_order.merchant_fee_fen) FILTER (WHERE payment_order.order_status = 'paid'), 0)::bigint AS merchant_fee_fen,
               COALESCE(SUM(payment_order.merchant_settlement_fen) FILTER (WHERE payment_order.order_status = 'paid'), 0)::bigint AS merchant_settlement_fen
        FROM payment_order
        ${registryJoin}
        WHERE payment_order.merchant_id = $1::integer
          AND payment_order.created_at >= $2::timestamptz
          AND payment_order.created_at < $3::timestamptz
        GROUP BY (payment_order.created_at AT TIME ZONE '${merchantStatisticsTimezone}')::date
      )
      SELECT business_days.business_date::text,
             COALESCE(aggregates.order_count, 0)::bigint AS order_count,
             COALESCE(aggregates.paid_order_count, 0)::bigint AS paid_order_count,
             COALESCE(aggregates.requested_amount_fen, 0)::bigint AS requested_amount_fen,
             COALESCE(aggregates.paid_amount_fen, 0)::bigint AS paid_amount_fen,
             COALESCE(aggregates.merchant_fee_fen, 0)::bigint AS merchant_fee_fen,
             COALESCE(aggregates.merchant_settlement_fen, 0)::bigint AS merchant_settlement_fen
      FROM business_days
      LEFT JOIN aggregates USING (business_date)
      ORDER BY business_days.business_date DESC
      LIMIT $4::integer
      OFFSET $5::integer
      `, [input.merchantId, input.createdFrom, input.createdTo, input.limit, input.offset]);
      return rows.map((row) => ({ businessDate: row.business_date, ...aggregateFromRow(row) }));
    });
  }

  async channelDaily(input: {
    channelCode?: string;
    createdFrom: Date;
    createdTo: Date;
    merchantId: string;
  }): Promise<{ items: readonly MerchantChannelSuccessItem[]; summary: MerchantOperationalAggregate }> {
    return this.postgres.transaction(async (transaction) => {
      await transaction.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
      const useRegistryScope = await this.requiresRegistryScope(
        transaction,
        input.merchantId,
        input.createdFrom,
        input.createdTo,
      );
      const registryJoin = useRegistryScope ? liveRegistryJoinSql : '';
      const rows = await transaction.query<ChannelAggregateRow>(`
          SELECT COALESCE(payment_order.channel_code, 'unknown') AS channel_code,
                 COALESCE(payment_order.channel_name, '未知通道') AS channel_name,
                 COUNT(*)::bigint AS order_count,
                 COUNT(*) FILTER (WHERE payment_order.order_status = 'paid')::bigint AS paid_order_count,
                 COALESCE(SUM(payment_order.amount_fen), 0)::bigint AS requested_amount_fen,
                 COALESCE(SUM(payment_order.amount_fen) FILTER (WHERE payment_order.order_status = 'paid'), 0)::bigint AS paid_amount_fen,
                 COALESCE(SUM(payment_order.merchant_fee_fen) FILTER (WHERE payment_order.order_status = 'paid'), 0)::bigint AS merchant_fee_fen,
                 COALESCE(SUM(payment_order.merchant_settlement_fen) FILTER (WHERE payment_order.order_status = 'paid'), 0)::bigint AS merchant_settlement_fen
          FROM payment_order
          ${registryJoin}
          WHERE payment_order.merchant_id = $1::integer
            AND payment_order.created_at >= $2::timestamptz
            AND payment_order.created_at < $3::timestamptz
            AND ($4::varchar IS NULL OR COALESCE(payment_order.channel_code, 'unknown') = $4)
          GROUP BY payment_order.channel_code, payment_order.channel_name
          ORDER BY paid_order_count DESC, order_count DESC, channel_code ASC
        `, [input.merchantId, input.createdFrom, input.createdTo, input.channelCode ?? null]);
      const aggregates = rows.map(aggregateFromRow);
      return {
        summary: summarizeAggregates(aggregates),
        items: rows.map((row, index) => {
          const aggregate = aggregates[index]!;
          return {
            ...aggregate,
            channelCode: row.channel_code,
            channelName: row.channel_name,
            failedOrderCount: aggregate.unpaidOrderCount,
          };
        }),
      };
    });
  }

  private async aggregate(
    transaction: PostgresTransaction,
    merchantId: string,
    createdFrom: Date,
    createdTo: Date,
    useRegistryScope: boolean,
    channelCode?: string,
  ): Promise<MerchantOperationalAggregate> {
    const sql = useRegistryScope ? aggregateSql : directAggregateSql;
    const rows = await transaction.query<AggregateRow>(
      channelCode === undefined
        ? sql
        : `${sql}\n    AND COALESCE(payment_order.channel_code, 'unknown') = $4::varchar`,
      channelCode === undefined
        ? [merchantId, createdFrom, createdTo]
        : [merchantId, createdFrom, createdTo, channelCode],
    );
    return aggregateFromRow(rows[0]!);
  }

  private async listDashboardTrend(
    transaction: PostgresTransaction,
    merchantId: string,
    trendFrom: Date,
    asOf: Date,
    useRegistryScope: boolean,
  ): Promise<readonly MerchantDashboardTrendItem[]> {
    const registryJoin = useRegistryScope ? liveRegistryJoinSql : '';
    const rows = await transaction.query<DashboardTrendRow>(`
      WITH business_days AS (
        SELECT day::date AS business_date
        FROM generate_series(
          ($2::timestamptz AT TIME ZONE '${merchantStatisticsTimezone}')::date,
          ($3::timestamptz AT TIME ZONE '${merchantStatisticsTimezone}')::date,
          interval '1 day'
        ) AS day
      ), aggregates AS (
        SELECT (payment_order.created_at AT TIME ZONE '${merchantStatisticsTimezone}')::date AS business_date,
               COUNT(*)::bigint AS order_count,
               COUNT(*) FILTER (WHERE payment_order.order_status = 'paid')::bigint AS paid_order_count,
               COALESCE(SUM(payment_order.merchant_settlement_fen) FILTER (WHERE payment_order.order_status = 'paid'), 0)::bigint AS merchant_settlement_fen
        FROM payment_order
        ${registryJoin}
        WHERE payment_order.merchant_id = $1::integer
          AND payment_order.created_at >= $2::timestamptz
          AND payment_order.created_at < $3::timestamptz
        GROUP BY (payment_order.created_at AT TIME ZONE '${merchantStatisticsTimezone}')::date
      )
      SELECT business_days.business_date::text,
             COALESCE(aggregates.order_count, 0)::bigint AS order_count,
             COALESCE(aggregates.paid_order_count, 0)::bigint AS paid_order_count,
             COALESCE(aggregates.merchant_settlement_fen, 0)::bigint AS merchant_settlement_fen
      FROM business_days
      LEFT JOIN aggregates USING (business_date)
      ORDER BY business_days.business_date ASC
    `, [merchantId, trendFrom, asOf]);
    return rows.map((row) => {
      const orderCount = asSafeInteger(row.order_count, 'trend order count');
      const paidOrderCount = asSafeInteger(row.paid_order_count, 'trend paid order count');
      return {
        businessDate: row.business_date,
        merchantSettlementFen: asSafeInteger(row.merchant_settlement_fen, 'trend merchant settlement'),
        orderCount,
        paidOrderCount,
        unpaidOrderCount: orderCount - paidOrderCount,
      };
    });
  }

  private async requiresRegistryScope(
    transaction: PostgresTransaction,
    merchantId: string,
    createdFrom: Date,
    createdTo: Date,
  ): Promise<boolean> {
    const rows = await transaction.query<{ requires_registry_scope: boolean }>(`
      SELECT (
        EXISTS (
          SELECT 1
          FROM payment_order_registry
          WHERE storage_tier = 'archive'
        )
        OR EXISTS (
          SELECT 1
          FROM payment_order
          WHERE payment_order.merchant_id = $1::integer
            AND payment_order.created_at >= $2::timestamptz
            AND payment_order.created_at < $3::timestamptz
            AND NOT EXISTS (
              SELECT 1
              FROM payment_order_registry AS registry
              WHERE registry.order_id = payment_order.id
                AND registry.storage_tier = 'live'
            )
        )
      ) AS requires_registry_scope
    `, [merchantId, createdFrom, createdTo]);
    return rows[0]?.requires_registry_scope === true;
  }
}
