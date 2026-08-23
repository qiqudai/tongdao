import { Injectable } from '@nestjs/common';

import { PostgresService } from '../persistence/postgres.service';
import type { PostgresTransaction } from '../persistence/postgres.service';

export type PartnerPortalKind = 'agent' | 'channel';

export interface PartnerPortalScope {
  id: string;
  kind: PartnerPortalKind;
}

interface DashboardMetricRow {
  income_fen: string;
  order_count: string;
  paid_order_count: string;
}

interface TrendRow {
  business_date: string;
  income_fen: string;
  order_count: string;
}

interface FinanceRow {
  id: string;
  entry_type: string;
  signed_amount_fen: string;
  balance_before_fen: string;
  balance_after_fen: string;
  reference_type: string;
  reference_no: string | null;
  description: string;
  occurred_at: Date;
}

interface ChannelStatisticRow {
  channel_code: string | null;
  channel_name: string | null;
  order_count: string;
  paid_order_count: string;
  income_fen: string;
}

interface DailyRow {
  business_date: string;
  order_count: string;
  paid_order_count: string;
  income_fen: string;
}

interface AgentDailyChildRow {
  merchant_no: string;
  merchant_display_name: string;
  order_count: string;
  paid_order_count: string;
  income_fen: string;
}

interface RateRow {
  channel_code: string;
  channel_name: string;
  rate_bps: number;
  rate_source: 'current_config' | 'historical_snapshot';
}

interface ChannelOrderRow {
  id: string;
  created_at: Date;
  merchant_no: string;
  merchant_display_name: string;
  merchant_order_no: string;
  product_code: string;
  channel_code: string | null;
  channel_name: string | null;
  supplier_cost_fee_fen: string | null;
  channel_supplier_cost_rate_bps: number | null;
  currency: 'CNY';
  order_status: string;
  notification_status: string;
  reconciliation_status: string;
}

function safeFen(value: string, field: string): string {
  if (!/^-?\d+$/.test(value)) throw new Error(`Database returned an invalid ${field}.`);
  return value;
}

function count(value: string, field: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error(`Database returned an unsafe ${field}.`);
  return parsed;
}

function successRate(paidOrderCount: number, orderCount: number): number | null {
  return orderCount === 0 ? null : paidOrderCount / orderCount;
}

function shanghaiBusinessDate(value: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    day: '2-digit', month: '2-digit', timeZone: 'Asia/Shanghai', year: 'numeric',
  }).formatToParts(value);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value;
  const year = part('year');
  const month = part('month');
  const day = part('day');
  if (!year || !month || !day) throw new Error('Unable to determine Asia/Shanghai business date.');
  return `${year}-${month}-${day}`;
}

function shanghaiStartOfDay(value: Date): Date {
  const [year, month, day] = shanghaiBusinessDate(value).split('-').map(Number);
  if (!year || !month || !day) throw new Error('Unable to determine Asia/Shanghai business day start.');
  return new Date(Date.UTC(year, month - 1, day) - 8 * 60 * 60 * 1_000);
}

function scopeOrderColumn(scope: PartnerPortalScope): 'payment_order.agent_id' | 'payment_order.channel_partner_id' {
  return scope.kind === 'agent' ? 'payment_order.agent_id' : 'payment_order.channel_partner_id';
}

function incomeOrderColumn(scope: PartnerPortalScope): 'payment_order.agent_operating_fee_fen' | 'payment_order.supplier_cost_fee_fen' {
  return scope.kind === 'agent' ? 'payment_order.agent_operating_fee_fen' : 'payment_order.supplier_cost_fee_fen';
}

function rateOrderColumn(scope: PartnerPortalScope): 'payment_order.agent_operating_rate_bps' | 'payment_order.channel_supplier_cost_rate_bps' {
  return scope.kind === 'agent'
    ? 'payment_order.agent_operating_rate_bps'
    : 'payment_order.channel_supplier_cost_rate_bps';
}

function balanceOwnerType(scope: PartnerPortalScope): 'agent' | 'channel_partner' {
  return scope.kind === 'agent' ? 'agent' : 'channel_partner';
}

@Injectable()
export class PartnerPortalService {
  constructor(private readonly postgres: PostgresService) {}

  async dashboard(scope: PartnerPortalScope, now = new Date()) {
    const orderScope = scopeOrderColumn(scope);
    const income = incomeOrderColumn(scope);
    const todayStart = shanghaiStartOfDay(now);
    const trendStart = new Date(todayStart.getTime() - 14 * 86_400_000);
    const [metricRows, balanceRows, trendRows] = await Promise.all([
      this.postgres.query<DashboardMetricRow>(`
        SELECT COUNT(*)::text AS order_count,
               COUNT(*) FILTER (WHERE payment_order.order_status = 'paid')::text AS paid_order_count,
               COALESCE(SUM(COALESCE(${income}, 0)) FILTER (WHERE payment_order.order_status = 'paid'), 0)::text AS income_fen
        FROM payment_order
        INNER JOIN payment_order_registry
          ON payment_order_registry.order_id = payment_order.id
         AND payment_order_registry.storage_tier = 'live'
        WHERE ${orderScope} = $1::integer
          AND payment_order.created_at >= $2
          AND payment_order.created_at < $3
      `, [scope.id, todayStart, now]),
      this.postgres.query<{ available_amount_fen: string; updated_at: Date }>(`
        SELECT available_amount_fen, updated_at
        FROM partner_withdrawable_balance
        WHERE owner_type = $1
          AND ((owner_type = 'agent' AND agent_id = $2::integer)
            OR (owner_type = 'channel_partner' AND channel_partner_id = $2::integer))
      `, [balanceOwnerType(scope), scope.id]),
      this.postgres.query<TrendRow>(`
        SELECT (timezone('Asia/Shanghai', payment_order.created_at)::date)::text AS business_date,
               COUNT(*)::text AS order_count,
               COALESCE(SUM(COALESCE(${income}, 0)) FILTER (WHERE payment_order.order_status = 'paid'), 0)::text AS income_fen
        FROM payment_order
        INNER JOIN payment_order_registry
          ON payment_order_registry.order_id = payment_order.id
         AND payment_order_registry.storage_tier = 'live'
        WHERE ${orderScope} = $1::integer
          AND payment_order.created_at >= $2
          AND payment_order.created_at < $3
        GROUP BY timezone('Asia/Shanghai', payment_order.created_at)::date
        ORDER BY timezone('Asia/Shanghai', payment_order.created_at)::date ASC
      `, [scope.id, trendStart, now]),
    ]);
    const metrics = metricRows[0] ?? { income_fen: '0', order_count: '0', paid_order_count: '0' };
    const orderCount = count(metrics.order_count, 'today order count');
    const paidOrderCount = count(metrics.paid_order_count, 'today paid order count');
    const trendByDay = new Map(trendRows.map((row) => [row.business_date, row]));
    const trend = Array.from({ length: 15 }, (_, index) => {
      const dayStart = new Date(trendStart.getTime() + index * 86_400_000);
      const businessDate = shanghaiBusinessDate(dayStart);
      const row = trendByDay.get(businessDate);
      return {
        businessDate,
        incomeFen: safeFen(row?.income_fen ?? '0', 'trend income'),
        orderCount: count(row?.order_count ?? '0', 'trend order count'),
      };
    });
    const balance = balanceRows[0];
    return {
      asOf: now.toISOString(),
      dataScope: 'live' as const,
      today: {
        businessDate: shanghaiBusinessDate(now),
        incomeFen: safeFen(metrics.income_fen, 'today income'),
        orderCount,
        paidOrderCount,
        successRate: successRate(paidOrderCount, orderCount),
      },
      availableBalance: balance
        ? { amountFen: safeFen(balance.available_amount_fen, 'partner available balance'), updatedAt: balance.updated_at.toISOString() }
        : { amountFen: '0', updatedAt: null },
      trend,
    };
  }

  async listFinanceEntries(input: {
    scope: PartnerPortalScope;
    occurredFrom?: Date;
    occurredTo?: Date;
    entryType?: string;
    referenceNo?: string;
    limit: number;
    offset: number;
  }) {
    const rows = await this.postgres.query<FinanceRow>(`
      SELECT id, entry_type, signed_amount_fen, balance_before_fen, balance_after_fen,
             reference_type, reference_no, description, occurred_at
      FROM partner_finance_entry
      WHERE owner_type = $1
        AND ((owner_type = 'agent' AND agent_id = $2::integer)
          OR (owner_type = 'channel_partner' AND channel_partner_id = $2::integer))
        AND ($3::timestamptz IS NULL OR occurred_at >= $3)
        AND ($4::timestamptz IS NULL OR occurred_at < $4)
        AND ($5::varchar IS NULL OR entry_type = $5)
        AND ($6::varchar IS NULL OR reference_no = $6)
      ORDER BY occurred_at DESC, id DESC
      LIMIT $7 OFFSET $8
    `, [
      balanceOwnerType(input.scope), input.scope.id, input.occurredFrom ?? null, input.occurredTo ?? null,
      input.entryType ?? null, input.referenceNo ?? null, input.limit, input.offset,
    ]);
    const totals = await this.postgres.query<{ total: string }>(`
      SELECT COUNT(*)::text AS total
      FROM partner_finance_entry
      WHERE owner_type = $1
        AND ((owner_type = 'agent' AND agent_id = $2::integer)
          OR (owner_type = 'channel_partner' AND channel_partner_id = $2::integer))
        AND ($3::timestamptz IS NULL OR occurred_at >= $3)
        AND ($4::timestamptz IS NULL OR occurred_at < $4)
        AND ($5::varchar IS NULL OR entry_type = $5)
        AND ($6::varchar IS NULL OR reference_no = $6)
    `, [
      balanceOwnerType(input.scope), input.scope.id, input.occurredFrom ?? null, input.occurredTo ?? null,
      input.entryType ?? null, input.referenceNo ?? null,
    ]);
    return {
      items: rows.map((row) => ({
        id: row.id,
        entryType: row.entry_type,
        signedAmountFen: safeFen(row.signed_amount_fen, 'partner finance signed amount'),
        balanceBeforeFen: safeFen(row.balance_before_fen, 'partner finance balance before'),
        balanceAfterFen: safeFen(row.balance_after_fen, 'partner finance balance after'),
        referenceType: row.reference_type,
        referenceNo: row.reference_no,
        description: row.description,
        occurredAt: row.occurred_at.toISOString(),
      })),
      total: count(totals[0]?.total ?? '0', 'partner finance total'),
    };
  }

  async channelStatistics(input: { scope: PartnerPortalScope; createdFrom: Date; createdTo: Date }) {
    const orderScope = scopeOrderColumn(input.scope);
    const income = incomeOrderColumn(input.scope);
    const rows = await this.postgres.query<ChannelStatisticRow>(`
      SELECT payment_order.channel_code, payment_order.channel_name,
             COUNT(*)::text AS order_count,
             COUNT(*) FILTER (WHERE payment_order.order_status = 'paid')::text AS paid_order_count,
             COALESCE(SUM(COALESCE(${income}, 0)) FILTER (WHERE payment_order.order_status = 'paid'), 0)::text AS income_fen
      FROM payment_order
      INNER JOIN payment_order_registry
        ON payment_order_registry.order_id = payment_order.id
       AND payment_order_registry.storage_tier = 'live'
      WHERE ${orderScope} = $1::integer
        AND payment_order.created_at >= $2
        AND payment_order.created_at < $3
      GROUP BY payment_order.channel_code, payment_order.channel_name
      ORDER BY payment_order.channel_code ASC NULLS LAST, payment_order.channel_name ASC NULLS LAST
    `, [input.scope.id, input.createdFrom, input.createdTo]);
    const items = rows.map((row) => {
      const orderCount = count(row.order_count, 'channel statistic order count');
      const paidOrderCount = count(row.paid_order_count, 'channel statistic paid order count');
      return {
        channelCode: row.channel_code,
        channelName: row.channel_name,
        orderCount,
        paidOrderCount,
        successRate: successRate(paidOrderCount, orderCount),
        feeFen: '0',
        incomeFen: safeFen(row.income_fen, 'channel statistic income'),
      };
    });
    const orderCount = items.reduce((sum, item) => sum + item.orderCount, 0);
    const paidOrderCount = items.reduce((sum, item) => sum + item.paidOrderCount, 0);
    const incomeFen = items.reduce((sum, item) => sum + BigInt(item.incomeFen), 0n).toString();
    return {
      asOf: new Date().toISOString(),
      dataScope: 'live' as const,
      items,
      summary: { orderCount, paidOrderCount, successRate: successRate(paidOrderCount, orderCount), feeFen: '0', incomeFen },
    };
  }

  async channelDailyStats(input: { scope: PartnerPortalScope; createdFrom: Date; createdTo: Date }) {
    return this.channelStatistics(input);
  }

  async dailyStatement(input: { scope: PartnerPortalScope; createdFrom: Date; createdTo: Date }) {
    if (input.scope.kind === 'agent') return this.agentDailyStatement(input);
    const rows = await this.postgres.query<DailyRow>(`
      SELECT (timezone('Asia/Shanghai', payment_order.created_at)::date)::text AS business_date,
             COUNT(*)::text AS order_count,
             COUNT(*) FILTER (WHERE payment_order.order_status = 'paid')::text AS paid_order_count,
             COALESCE(SUM(COALESCE(payment_order.supplier_cost_fee_fen, 0)) FILTER (WHERE payment_order.order_status = 'paid'), 0)::text AS income_fen
      FROM payment_order
      INNER JOIN payment_order_registry
        ON payment_order_registry.order_id = payment_order.id
       AND payment_order_registry.storage_tier = 'live'
      WHERE payment_order.channel_partner_id = $1::integer
        AND payment_order.created_at >= $2
        AND payment_order.created_at < $3
      GROUP BY timezone('Asia/Shanghai', payment_order.created_at)::date
      ORDER BY timezone('Asia/Shanghai', payment_order.created_at)::date DESC
    `, [input.scope.id, input.createdFrom, input.createdTo]);
    return {
      asOf: new Date().toISOString(),
      dataScope: 'live' as const,
      items: rows.map((row) => this.dailyItem(row)),
    };
  }

  async listRates(scope: PartnerPortalScope) {
    const orderScope = scopeOrderColumn(scope);
    const rate = rateOrderColumn(scope);
    const configuredRate = scope.kind === 'agent'
      ? 'account_version.agent_operating_rate_bps'
      : 'account_version.cost_rate_bps';
    const configuredRows = scope.kind === 'agent'
      ? `
        SELECT channel.channel_code, channel.display_name AS channel_name,
               ${configuredRate} AS rate_bps, 'current_config'::varchar AS rate_source,
               account_version.published_at AS effective_at, 0 AS source_priority
        FROM merchant
        INNER JOIN merchant_product
          ON merchant_product.merchant_id = merchant.id
         AND merchant_product.status = 'active'
        INNER JOIN product_channel_route_version AS route
          ON route.product_id = merchant_product.product_id
         AND route.status = 'published'
         AND route.channel_account_version_id IS NOT NULL
         AND (route.merchant_id IS NULL OR route.merchant_id = merchant.id)
        INNER JOIN payment_channel_account_version AS account_version
          ON account_version.id = route.channel_account_version_id
         AND account_version.status = 'published'
        INNER JOIN payment_channel_account AS account
          ON account.id = account_version.channel_account_id
         AND account.status = 'active'
        INNER JOIN payment_channel AS channel
          ON channel.id = account.channel_id
         AND channel.status = 'active'
        INNER JOIN supplier ON supplier.id = channel.supplier_id AND supplier.status = 'active'
        WHERE merchant.agent_id = $1::integer
          AND merchant.status = 'active'
      `
      : `
        SELECT channel.channel_code, channel.display_name AS channel_name,
               ${configuredRate} AS rate_bps, 'current_config'::varchar AS rate_source,
               account_version.published_at AS effective_at, 0 AS source_priority
        FROM payment_channel AS channel
        INNER JOIN payment_channel_account AS account
          ON account.channel_id = channel.id AND account.status = 'active'
        INNER JOIN payment_channel_account_version AS account_version
          ON account_version.channel_account_id = account.id AND account_version.status = 'published'
        INNER JOIN supplier ON supplier.id = channel.supplier_id AND supplier.status = 'active'
        WHERE channel.channel_partner_id = $1::integer
          AND channel.status = 'active'
      `;
    const rows = await this.postgres.query<RateRow>(`
      WITH rate_candidates AS (
        ${configuredRows}
        UNION ALL
        SELECT payment_order.channel_code, payment_order.channel_name, ${rate} AS rate_bps,
               'historical_snapshot'::varchar AS rate_source,
               payment_order.created_at AS effective_at, 1 AS source_priority
        FROM payment_order
        INNER JOIN payment_order_registry
          ON payment_order_registry.order_id = payment_order.id
         AND payment_order_registry.storage_tier = 'live'
        WHERE ${orderScope} = $1::integer
          AND payment_order.channel_code IS NOT NULL
          AND payment_order.channel_name IS NOT NULL
          AND ${rate} IS NOT NULL
      )
      SELECT DISTINCT ON (channel_code) channel_code, channel_name, rate_bps, rate_source
      FROM rate_candidates
      WHERE rate_bps IS NOT NULL
      ORDER BY channel_code ASC, source_priority ASC, effective_at DESC NULLS LAST
    `, [scope.id]);
    return {
      dataScope: 'live' as const,
      items: rows.map((row) => ({
        channelCode: row.channel_code,
        channelName: row.channel_name,
        rateBps: row.rate_bps,
        rateSource: row.rate_source,
      })),
    };
  }

  async listChannelOrders(input: {
    scope: PartnerPortalScope;
    createdFrom: Date;
    createdTo: Date;
    orderStatus?: string;
    merchantOrderNo?: string;
    platformOrderId?: string;
    limit: number;
    offset: number;
  }) {
    const rows = await this.postgres.query<ChannelOrderRow>(`
      SELECT payment_order.id, payment_order.created_at, merchant.merchant_no,
             merchant.display_name AS merchant_display_name, payment_order.merchant_order_no,
             payment_order.product_code, payment_order.channel_code, payment_order.channel_name,
             payment_order.supplier_cost_fee_fen, payment_order.channel_supplier_cost_rate_bps,
             payment_order.currency, payment_order.order_status, payment_order.notification_status,
             payment_order.reconciliation_status
      FROM payment_order
      INNER JOIN payment_order_registry
        ON payment_order_registry.order_id = payment_order.id
       AND payment_order_registry.storage_tier = 'live'
      INNER JOIN merchant ON merchant.id = payment_order.merchant_id
      WHERE payment_order.channel_partner_id = $1::integer
        AND payment_order.created_at >= $2
        AND payment_order.created_at < $3
        AND ($4::varchar IS NULL OR payment_order.order_status = $4)
        AND ($5::varchar IS NULL OR payment_order.merchant_order_no = $5)
        AND ($6::uuid IS NULL OR payment_order.id = $6::uuid)
      ORDER BY payment_order.created_at DESC, payment_order.id DESC
      LIMIT $7 OFFSET $8
    `, [
      input.scope.id, input.createdFrom, input.createdTo, input.orderStatus ?? null,
      input.merchantOrderNo ?? null, input.platformOrderId ?? null, input.limit, input.offset,
    ]);
    const totals = await this.postgres.query<{ total: string }>(`
      SELECT COUNT(*)::text AS total
      FROM payment_order
      INNER JOIN payment_order_registry
        ON payment_order_registry.order_id = payment_order.id
       AND payment_order_registry.storage_tier = 'live'
      WHERE payment_order.channel_partner_id = $1::integer
        AND payment_order.created_at >= $2
        AND payment_order.created_at < $3
        AND ($4::varchar IS NULL OR payment_order.order_status = $4)
        AND ($5::varchar IS NULL OR payment_order.merchant_order_no = $5)
        AND ($6::uuid IS NULL OR payment_order.id = $6::uuid)
    `, [
      input.scope.id, input.createdFrom, input.createdTo, input.orderStatus ?? null,
      input.merchantOrderNo ?? null, input.platformOrderId ?? null,
    ]);
    return {
      items: rows.map((row) => ({
        platformOrderId: row.id,
        merchantOrderNo: row.merchant_order_no,
        merchantNo: row.merchant_no,
        merchantDisplayName: row.merchant_display_name,
        createdAt: row.created_at.toISOString(),
        productCode: row.product_code,
        channelCode: row.channel_code,
        channelName: row.channel_name,
        amountFen: safeFen(row.supplier_cost_fee_fen ?? '0', 'channel order income'),
        feeFen: '0',
        incomeFen: safeFen(row.supplier_cost_fee_fen ?? '0', 'channel order income'),
        balanceDeltaFen: row.order_status === 'paid' ? safeFen(row.supplier_cost_fee_fen ?? '0', 'channel order income') : '0',
        channelCostRateBps: row.channel_supplier_cost_rate_bps,
        currency: row.currency,
        orderStatus: row.order_status,
        notificationStatus: row.notification_status,
        reconciliationStatus: row.reconciliation_status,
        storageTier: 'live' as const,
      })),
      total: count(totals[0]?.total ?? '0', 'channel order total'),
    };
  }

  private dailyItem(row: DailyRow) {
    const orderCount = count(row.order_count, 'daily statement order count');
    const paidOrderCount = count(row.paid_order_count, 'daily statement paid order count');
    return {
      businessDate: row.business_date,
      orderCount,
      paidOrderCount,
      successRate: successRate(paidOrderCount, orderCount),
      feeFen: '0',
      incomeFen: safeFen(row.income_fen, 'daily statement income'),
      state: 'preliminary' as const,
    };
  }

  private async agentDailyStatement(input: { scope: PartnerPortalScope; createdFrom: Date; createdTo: Date }) {
    const rows = await this.postgres.transaction(async (transaction) => {
      await transaction.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
      const useRegistryScope = await this.requiresAgentRegistryScope(
        transaction,
        input.scope.id,
        input.createdFrom,
        input.createdTo,
      );
      const registryJoin = useRegistryScope ? `
        INNER JOIN payment_order_registry
          ON payment_order_registry.order_id = payment_order.id
         AND payment_order_registry.storage_tier = 'live'` : '';
      return transaction.query<AgentDailyChildRow>(`
      WITH scoped_merchants AS (
        SELECT merchant.id, merchant.merchant_no, merchant.display_name
        FROM merchant
        WHERE merchant.agent_id = $1::integer
        UNION
        SELECT DISTINCT merchant.id, merchant.merchant_no, merchant.display_name
        FROM payment_order
        ${registryJoin}
        INNER JOIN merchant ON merchant.id = payment_order.merchant_id
        WHERE payment_order.agent_id = $1::integer
          AND payment_order.created_at >= $2
          AND payment_order.created_at < $3
      ),
      order_aggregates AS (
        SELECT payment_order.merchant_id,
               COUNT(*)::text AS order_count,
               COUNT(*) FILTER (WHERE payment_order.order_status = 'paid')::text AS paid_order_count,
               COALESCE(SUM(COALESCE(payment_order.agent_operating_fee_fen, 0)) FILTER (WHERE payment_order.order_status = 'paid'), 0)::text AS income_fen
        FROM payment_order
        ${registryJoin}
        WHERE payment_order.agent_id = $1::integer
          AND payment_order.created_at >= $2
          AND payment_order.created_at < $3
        GROUP BY payment_order.merchant_id
      )
      SELECT scoped_merchants.merchant_no,
             scoped_merchants.display_name AS merchant_display_name,
             COALESCE(order_aggregates.order_count, '0') AS order_count,
             COALESCE(order_aggregates.paid_order_count, '0') AS paid_order_count,
             COALESCE(order_aggregates.income_fen, '0') AS income_fen
      FROM scoped_merchants
      LEFT JOIN order_aggregates ON order_aggregates.merchant_id = scoped_merchants.id
      ORDER BY scoped_merchants.merchant_no ASC
      `, [input.scope.id, input.createdFrom, input.createdTo]);
    });
    const children = rows.map((row) => {
      const orderCount = count(row.order_count, 'agent statement child order count');
      const paidOrderCount = count(row.paid_order_count, 'agent statement child paid order count');
      return {
        key: `merchant:${row.merchant_no}`,
        label: `${row.merchant_no} ${row.merchant_display_name}`,
        orderCount,
        paidOrderCount,
        successRate: successRate(paidOrderCount, orderCount),
        feeFen: '0',
        incomeFen: safeFen(row.income_fen, 'agent statement child income'),
        state: 'preliminary' as const,
        children: [] as const,
      };
    });
    const orderCount = children.reduce((sum, row) => sum + row.orderCount, 0);
    const paidOrderCount = children.reduce((sum, row) => sum + row.paidOrderCount, 0);
    const incomeFen = children.reduce((sum, row) => sum + BigInt(row.incomeFen), 0n).toString();
    return {
      asOf: new Date().toISOString(),
      dataScope: 'live' as const,
      root: {
        key: 'total',
        label: '总计',
        orderCount,
        paidOrderCount,
        successRate: successRate(paidOrderCount, orderCount),
        feeFen: '0',
        incomeFen,
        state: 'preliminary' as const,
        children,
      },
    };
  }

  private async requiresAgentRegistryScope(
    transaction: PostgresTransaction,
    agentId: string,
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
          WHERE payment_order.agent_id = $1::integer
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
    `, [agentId, createdFrom, createdTo]);
    return rows[0]?.requires_registry_scope === true;
  }
}
