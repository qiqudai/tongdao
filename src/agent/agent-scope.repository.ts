import { Injectable } from '@nestjs/common';

import { PostgresService } from '../persistence/postgres.service';

export type AgentScopeStatus = 'active' | 'suspended' | 'archived';
export type AgentMerchantStatus = 'pending' | 'active' | 'suspended' | 'archived';
export type AgentOrderStatus = 'created' | 'routing' | 'awaiting_payment' | 'unknown' | 'paid' | 'failed' | 'expired' | 'closed';

export interface AgentSubordinateCatalogItem {
  agentNo: string;
  displayName: string;
  status: AgentScopeStatus;
  parentAgentNo?: string;
  relationDepth: number;
  createdAt: string;
  updatedAt: string;
}

export interface AgentMerchantCatalogItem {
  merchantNo: string;
  displayName: string;
  status: AgentMerchantStatus;
  assignedAgentNo: string;
  relationDepth: number;
  createdAt: string;
  updatedAt: string;
}

export interface AgentProductVisibilityItem {
  merchantNo: string;
  merchantDisplayName: string;
  productCode: string;
  productDisplayName: string;
  paymentMethod: string;
  minAmountFen: number;
  maxAmountFen?: number;
  merchantProductStatus: 'active' | 'suspended' | 'archived';
  productStatus: 'active' | 'suspended' | 'archived';
}

export interface AgentOrderCatalogItem {
  /** Internal-only order key. Controllers must project it to an opaque reference. */
  orderId: string;
  createdAt: string;
  merchantNo: string;
  merchantDisplayName: string;
  merchantOrderNo: string;
  productCode: string;
  requestedAmountFen: number;
  agentOperatingFeeFen: number;
  agentOperatingRateBps: number | null;
  currency: 'CNY';
  orderStatus: AgentOrderStatus;
  notificationStatus: string;
  reconciliationStatus: string;
  storageTier: 'live';
}

export interface AgentOrderDetail extends AgentOrderCatalogItem {
  events: readonly {
    eventType: string;
    fromStatus: string | null;
    toStatus: string | null;
    source: string;
    occurredAt: string;
  }[];
}

export interface AgentCollectionStatisticItem {
  merchantNo: string;
  merchantDisplayName: string;
  orderCount: number;
  requestedAmountFen: number;
  paidOrderCount: number;
  paidAmountFen: number;
}

interface AgentMerchantCatalogRow {
  merchant_no: string;
  display_name: string;
  status: AgentMerchantStatus;
  assigned_agent_no: string;
  relation_depth: number;
  created_at: Date;
  updated_at: Date;
}

interface AgentOrderCatalogRow {
  id: string;
  created_at: Date;
  merchant_no: string;
  merchant_display_name: string;
  merchant_order_no: string;
  product_code: string;
  amount_fen: string;
  agent_operating_fee_fen: string | null;
  agent_operating_rate_bps: number | null;
  currency: 'CNY';
  order_status: AgentOrderStatus;
  notification_status: string;
  reconciliation_status: string;
}

interface AgentProductVisibilityRow {
  merchant_no: string;
  merchant_display_name: string;
  product_code: string;
  product_display_name: string;
  payment_method: string;
  min_amount_fen: string;
  max_amount_fen: string | null;
  merchant_product_status: 'active' | 'suspended' | 'archived';
  product_status: 'active' | 'suspended' | 'archived';
}

interface AgentCollectionStatisticRow {
  merchant_no: string;
  merchant_display_name: string;
  order_count: string;
  requested_amount_fen: string;
  paid_order_count: string;
  paid_amount_fen: string;
}

function merchantFromRow(row: AgentMerchantCatalogRow): AgentMerchantCatalogItem {
  return {
    merchantNo: row.merchant_no,
    displayName: row.display_name,
    status: row.status,
    assignedAgentNo: row.assigned_agent_no,
    relationDepth: row.relation_depth,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function asSafeFen(value: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error('Database returned an unsafe fen amount.');
  return parsed;
}

function orderFromRow(row: AgentOrderCatalogRow): AgentOrderCatalogItem {
  return {
    orderId: row.id,
    createdAt: row.created_at.toISOString(),
    merchantNo: row.merchant_no,
    merchantDisplayName: row.merchant_display_name,
    merchantOrderNo: row.merchant_order_no,
    productCode: row.product_code,
    requestedAmountFen: asSafeFen(row.amount_fen),
    agentOperatingFeeFen: row.agent_operating_fee_fen === null ? 0 : asSafeFen(row.agent_operating_fee_fen),
    agentOperatingRateBps: row.agent_operating_rate_bps,
    currency: row.currency,
    orderStatus: row.order_status,
    notificationStatus: row.notification_status,
    reconciliationStatus: row.reconciliation_status,
    storageTier: 'live',
  };
}

function productVisibilityFromRow(row: AgentProductVisibilityRow): AgentProductVisibilityItem {
  return {
    merchantNo: row.merchant_no,
    merchantDisplayName: row.merchant_display_name,
    productCode: row.product_code,
    productDisplayName: row.product_display_name,
    paymentMethod: row.payment_method,
    minAmountFen: asSafeFen(row.min_amount_fen),
    ...(row.max_amount_fen === null ? {} : { maxAmountFen: asSafeFen(row.max_amount_fen) }),
    merchantProductStatus: row.merchant_product_status,
    productStatus: row.product_status,
  };
}

function statisticFromRow(row: AgentCollectionStatisticRow): AgentCollectionStatisticItem {
  return {
    merchantNo: row.merchant_no,
    merchantDisplayName: row.merchant_display_name,
    orderCount: asSafeFen(row.order_count),
    requestedAmountFen: asSafeFen(row.requested_amount_fen),
    paidOrderCount: asSafeFen(row.paid_order_count),
    paidAmountFen: asSafeFen(row.paid_amount_fen),
  };
}

@Injectable()
export class AgentScopeRepository {
  constructor(private readonly postgres: PostgresService) {}

  async hasActiveAgentScope(agentId: string): Promise<boolean> {
    const rows = await this.postgres.query<{ has_scope: boolean }>(`
      SELECT EXISTS(SELECT 1 FROM agent WHERE id = $1 AND status = 'active') AS has_scope
    `, [agentId]);
    return rows[0]?.has_scope === true;
  }

  async listSubordinates(input: {
    agentId: string;
    status?: AgentScopeStatus;
    afterAgentNo?: string;
    limit: number;
  }): Promise<readonly AgentSubordinateCatalogItem[]> {
    void input;
    // `041_agent_single_level_only.sql` rejects child-agent writes. Keep this
    // stable read endpoint for existing clients, but never expose imported
    // legacy hierarchy rows as part of the confirmed one-level product.
    return [];
  }

  async listMerchants(input: {
    agentId: string;
    status?: AgentMerchantStatus;
    afterMerchantNo?: string;
    limit: number;
  }): Promise<readonly AgentMerchantCatalogItem[]> {
    const rows = await this.postgres.query<AgentMerchantCatalogRow>(`
      SELECT merchant.merchant_no,
             merchant.display_name,
             merchant.status,
             agent.agent_no AS assigned_agent_no,
             0 AS relation_depth,
             merchant.created_at,
             merchant.updated_at
      FROM merchant
      INNER JOIN agent ON agent.id = merchant.agent_id
      WHERE merchant.agent_id = $1::integer
        AND agent.status = 'active'
        AND ($2::varchar IS NULL OR merchant.status = $2)
        AND ($3::varchar IS NULL OR merchant.merchant_no > $3)
      ORDER BY merchant.merchant_no ASC
      LIMIT $4
    `, [input.agentId, input.status ?? null, input.afterMerchantNo ?? null, input.limit]);
    return rows.map(merchantFromRow);
  }

  async listProductVisibility(input: {
    agentId: string;
    merchantNo?: string;
    productCode?: string;
    afterMerchantNo?: string;
    afterProductCode?: string;
    limit: number;
  }): Promise<readonly AgentProductVisibilityItem[]> {
    const rows = await this.postgres.query<AgentProductVisibilityRow>(`
      SELECT merchant.merchant_no,
             merchant.display_name AS merchant_display_name,
             product.product_code,
             product.display_name AS product_display_name,
             product.payment_method,
             merchant_product.min_amount_fen,
             merchant_product.max_amount_fen,
             merchant_product.status AS merchant_product_status,
             product.status AS product_status
      FROM merchant_product
      INNER JOIN merchant ON merchant.id = merchant_product.merchant_id
      INNER JOIN agent ON agent.id = merchant.agent_id
      INNER JOIN product ON product.id = merchant_product.product_id
      WHERE agent.id = $1::integer
        AND agent.status = 'active'
        AND ($2::varchar IS NULL OR merchant.merchant_no = $2)
        AND ($3::varchar IS NULL OR product.product_code = $3)
        AND (
          $4::varchar IS NULL
          OR (merchant.merchant_no, product.product_code) > ($4, $5::varchar)
        )
      ORDER BY merchant.merchant_no ASC, product.product_code ASC
      LIMIT $6
    `, [
      input.agentId,
      input.merchantNo ?? null,
      input.productCode ?? null,
      input.afterMerchantNo ?? null,
      input.afterProductCode ?? null,
      input.limit,
    ]);
    return rows.map(productVisibilityFromRow);
  }

  async listOrders(input: {
    agentId: string;
    createdFrom: Date;
    createdTo: Date;
    orderStatus?: AgentOrderStatus;
    merchantNo?: string;
    merchantOrderNo?: string;
    afterCreatedAt?: Date;
    afterOrderId?: string;
    limit: number;
  }): Promise<readonly AgentOrderCatalogItem[]> {
    const rows = await this.postgres.query<AgentOrderCatalogRow>(`
      SELECT payment_order.id,
             payment_order.created_at,
             merchant.merchant_no,
             merchant.display_name AS merchant_display_name,
             payment_order.merchant_order_no,
             payment_order.product_code,
             payment_order.amount_fen,
             payment_order.agent_operating_fee_fen,
             payment_order.agent_operating_rate_bps,
             payment_order.currency,
             payment_order.order_status,
             payment_order.notification_status,
             payment_order.reconciliation_status
      FROM payment_order
      INNER JOIN payment_order_registry
        ON payment_order_registry.order_id = payment_order.id
       AND payment_order_registry.storage_tier = 'live'
      INNER JOIN merchant ON merchant.id = payment_order.merchant_id
      INNER JOIN agent ON agent.id = payment_order.agent_id
      WHERE payment_order.agent_id = $1::integer
        AND agent.status = 'active'
        AND payment_order.created_at >= $2
        AND payment_order.created_at < $3
        AND ($4::varchar IS NULL OR payment_order.order_status = $4)
        AND ($5::varchar IS NULL OR merchant.merchant_no = $5)
        AND ($6::varchar IS NULL OR payment_order.merchant_order_no = $6)
        AND ($7::timestamptz IS NULL OR (payment_order.created_at, payment_order.id) < ($7, $8::uuid))
      ORDER BY payment_order.created_at DESC, payment_order.id DESC
      LIMIT $9
    `, [
      input.agentId, input.createdFrom, input.createdTo, input.orderStatus ?? null,
      input.merchantNo ?? null, input.merchantOrderNo ?? null, input.afterCreatedAt ?? null,
      input.afterOrderId ?? null, input.limit,
    ]);
    return rows.map(orderFromRow);
  }

  async findOrder(input: { agentId: string; orderId: string }): Promise<AgentOrderDetail | undefined> {
    const rows = await this.postgres.query<AgentOrderCatalogRow & { merchant_id: number }>(`
      SELECT payment_order.id,
             payment_order.created_at,
             payment_order.merchant_id,
             merchant.merchant_no,
             merchant.display_name AS merchant_display_name,
             payment_order.merchant_order_no,
             payment_order.product_code,
             payment_order.amount_fen,
             payment_order.agent_operating_fee_fen,
             payment_order.agent_operating_rate_bps,
             payment_order.currency,
             payment_order.order_status,
             payment_order.notification_status,
             payment_order.reconciliation_status
      FROM payment_order
      INNER JOIN payment_order_registry
        ON payment_order_registry.order_id = payment_order.id
       AND payment_order_registry.storage_tier = 'live'
      INNER JOIN merchant ON merchant.id = payment_order.merchant_id
      INNER JOIN agent ON agent.id = payment_order.agent_id
      WHERE payment_order.agent_id = $1::integer
        AND agent.status = 'active'
        AND payment_order.id = $2::uuid
      LIMIT 1
    `, [input.agentId, input.orderId]);
    const order = rows[0];
    if (!order) return undefined;
    const events = await this.postgres.query<{
      event_type: string; from_status: string | null; to_status: string | null; source: string; occurred_at: Date;
    }>(`
      SELECT event_type, from_status, to_status, source, occurred_at
      FROM order_event
      WHERE merchant_id = $1 AND order_id = $2
      ORDER BY occurred_at ASC, id ASC
    `, [order.merchant_id, input.orderId]);
    return {
      ...orderFromRow(order),
      events: events.map((event) => ({
        eventType: event.event_type,
        fromStatus: event.from_status,
        toStatus: event.to_status,
        source: event.source,
        occurredAt: event.occurred_at.toISOString(),
      })),
    };
  }

  async listCollectionStatistics(input: {
    agentId: string;
    createdFrom: Date;
    createdTo: Date;
    merchantNo?: string;
    afterMerchantNo?: string;
    limit: number;
  }): Promise<readonly AgentCollectionStatisticItem[]> {
    const rows = await this.postgres.query<AgentCollectionStatisticRow>(`
      SELECT merchant.merchant_no,
             merchant.display_name AS merchant_display_name,
             COUNT(*)::bigint AS order_count,
             COALESCE(SUM(payment_order.amount_fen), 0)::bigint AS requested_amount_fen,
             COUNT(*) FILTER (WHERE payment_order.order_status = 'paid')::bigint AS paid_order_count,
             COALESCE(SUM(payment_order.amount_fen) FILTER (WHERE payment_order.order_status = 'paid'), 0)::bigint AS paid_amount_fen
      FROM payment_order
      INNER JOIN payment_order_registry
        ON payment_order_registry.order_id = payment_order.id
       AND payment_order_registry.storage_tier = 'live'
      INNER JOIN merchant ON merchant.id = payment_order.merchant_id
      WHERE payment_order.agent_id = $1::integer
        AND payment_order.created_at >= $2
        AND payment_order.created_at < $3
        AND ($4::varchar IS NULL OR merchant.merchant_no = $4)
        AND ($5::varchar IS NULL OR merchant.merchant_no > $5)
      GROUP BY merchant.merchant_no, merchant.display_name
      ORDER BY merchant.merchant_no ASC
      LIMIT $6
    `, [
      input.agentId, input.createdFrom, input.createdTo, input.merchantNo ?? null,
      input.afterMerchantNo ?? null, input.limit,
    ]);
    return rows.map(statisticFromRow);
  }
}
