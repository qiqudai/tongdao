import { Injectable } from '@nestjs/common';

import { uuidv7 } from '../core/uuidv7';
import { PostgresService, PostgresTransaction } from '../persistence/postgres.service';

export type ProductChannelRouteStatus = 'draft' | 'published' | 'rejected';

export interface ProductChannelRouteRecord {
  id: string;
  productId: string;
  merchantId: string | null;
  supplierConnectionVersionId: string | null;
  channelAccountVersionId: string | null;
  version: number;
  priority: number;
  weight: number;
  status: ProductChannelRouteStatus;
  createdByUserId: string;
  publishedByUserId: string | null;
  publishedAt: string | null;
  rejectedByUserId: string | null;
  rejectedAt: string | null;
  rejectionReason: string | null;
  createdAt: string;
}

interface RouteRow {
  id: string;
  product_id: string;
  merchant_id: number | null;
  supplier_connection_version_id: string | null;
  channel_account_version_id: string | null;
  version: number;
  priority: number;
  weight: number;
  status: ProductChannelRouteStatus;
  created_by_user_id: number;
  published_by_user_id: number | null;
  published_at: Date | null;
  rejected_by_user_id: number | null;
  rejected_at: Date | null;
  rejection_reason: string | null;
  created_at: Date;
}

interface ProductLockRow {
  id: string;
  status: 'active' | 'suspended' | 'archived';
}

export interface ProductChannelRouteLock extends RouteRow {
  product_status: 'active' | 'suspended' | 'archived';
}

function routeFromRow(row: RouteRow): ProductChannelRouteRecord {
  return {
    id: row.id,
    productId: row.product_id,
    merchantId: row.merchant_id === null ? null : String(row.merchant_id),
    supplierConnectionVersionId: row.supplier_connection_version_id,
    channelAccountVersionId: row.channel_account_version_id,
    version: row.version,
    priority: row.priority,
    weight: row.weight,
    status: row.status,
    createdByUserId: String(row.created_by_user_id),
    publishedByUserId: row.published_by_user_id === null ? null : String(row.published_by_user_id),
    publishedAt: row.published_at?.toISOString() ?? null,
    rejectedByUserId: row.rejected_by_user_id === null ? null : String(row.rejected_by_user_id),
    rejectedAt: row.rejected_at?.toISOString() ?? null,
    rejectionReason: row.rejection_reason,
    createdAt: row.created_at.toISOString(),
  };
}

@Injectable()
export class ManageChannelRouteRepository {
  constructor(private readonly postgres: PostgresService) {}

  async listRoutes(productId: string, merchantId?: string): Promise<readonly ProductChannelRouteRecord[]> {
    const rows = await this.postgres.query<RouteRow>(`
      SELECT id, product_id, merchant_id, supplier_connection_version_id, channel_account_version_id,
        version, priority, weight,
        status, created_by_user_id, published_by_user_id, published_at, rejected_by_user_id,
        rejected_at, rejection_reason, created_at
      FROM product_channel_route_version
      WHERE product_id = $1
        AND ($2::integer IS NULL OR merchant_id IS NOT DISTINCT FROM $2::integer)
      ORDER BY merchant_id NULLS FIRST, priority ASC,
        COALESCE(supplier_connection_version_id, channel_account_version_id) ASC, version DESC
    `, [productId, merchantId ?? null]);
    return rows.map(routeFromRow);
  }

  async lockProduct(transaction: PostgresTransaction, productId: string): Promise<ProductLockRow | undefined> {
    const rows = await transaction.query<ProductLockRow>(`
      SELECT id, status FROM product WHERE id = $1 FOR UPDATE
    `, [productId]);
    return rows[0];
  }

  async routeSourceIsPublished(transaction: PostgresTransaction, input: {
    supplierConnectionVersionId?: string;
    channelAccountVersionId?: string;
  }): Promise<boolean> {
    if (input.supplierConnectionVersionId) {
      const rows = await transaction.query<{ eligible: boolean }>(`
        SELECT (connection.status = 'published' AND supplier.status = 'active') AS eligible
        FROM supplier_connection_version AS connection
        INNER JOIN supplier ON supplier.id = connection.supplier_id
        WHERE connection.id = $1
        FOR KEY SHARE OF connection, supplier
      `, [input.supplierConnectionVersionId]);
      return rows[0]?.eligible === true;
    }
    if (!input.channelAccountVersionId) return false;
    const rows = await transaction.query<{ eligible: boolean }>(`
      SELECT (
        account_version.status = 'published'
        AND account.status = 'active'
        AND channel.status = 'active'
        AND supplier.status = 'active'
        AND connection.status = 'published'
        AND connection.supplier_id = channel.supplier_id
      ) AS eligible
      FROM payment_channel_account_version AS account_version
      INNER JOIN payment_channel_account AS account ON account.id = account_version.channel_account_id
      INNER JOIN payment_channel AS channel ON channel.id = account.channel_id
      INNER JOIN supplier ON supplier.id = channel.supplier_id
      INNER JOIN supplier_connection_version AS connection ON connection.id = account_version.supplier_connection_version_id
      WHERE account_version.id = $1
      FOR KEY SHARE OF account_version, account, channel, supplier, connection
    `, [input.channelAccountVersionId]);
    return rows[0]?.eligible === true;
  }

  async createPublishedRouteVersion(
    transaction: PostgresTransaction,
    input: {
      productId: string;
      merchantId?: string;
      supplierConnectionVersionId?: string;
      channelAccountVersionId?: string;
      priority: number;
      weight: number;
      createdByUserId: string;
    },
  ): Promise<ProductChannelRouteRecord> {
    const rows = await transaction.query<RouteRow>(`
      INSERT INTO product_channel_route_version (
        id, product_id, merchant_id, supplier_connection_version_id, channel_account_version_id, version,
        priority, weight, status, created_by_user_id, published_by_user_id, published_at
      )
      SELECT $1, $2, $3, $4, $5, COALESCE(MAX(version), 0) + 1, $6, $7,
        'published', $8, $8, clock_timestamp()
      FROM product_channel_route_version
      WHERE product_id = $2
        AND merchant_id IS NOT DISTINCT FROM $3::integer
        AND supplier_connection_version_id IS NOT DISTINCT FROM $4::uuid
        AND channel_account_version_id IS NOT DISTINCT FROM $5::uuid
      RETURNING id, product_id, merchant_id, supplier_connection_version_id, channel_account_version_id,
        version, priority, weight,
        status, created_by_user_id, published_by_user_id, published_at, rejected_by_user_id,
        rejected_at, rejection_reason, created_at
    `, [
      uuidv7(), input.productId, input.merchantId ?? null, input.supplierConnectionVersionId ?? null,
      input.channelAccountVersionId ?? null, input.priority, input.weight, input.createdByUserId,
    ]);
    const row = rows[0];
    if (!row) throw new Error('Product channel route insert returned no row.');
    return routeFromRow(row);
  }

  async lockRouteVersion(
    transaction: PostgresTransaction,
    productId: string,
    routeId: string,
  ): Promise<ProductChannelRouteLock | undefined> {
    const rows = await transaction.query<ProductChannelRouteLock>(`
      SELECT route.id, route.product_id, route.merchant_id, route.supplier_connection_version_id,
        route.channel_account_version_id,
        route.version, route.priority, route.weight, route.status, route.created_by_user_id,
        route.published_by_user_id, route.published_at, route.rejected_by_user_id,
        route.rejected_at, route.rejection_reason, route.created_at,
        product.status AS product_status
      FROM product_channel_route_version AS route
      INNER JOIN product ON product.id = route.product_id
      WHERE route.product_id = $1 AND route.id = $2
      FOR UPDATE OF route, product
    `, [productId, routeId]);
    return rows[0];
  }

  async activateLegacyRouteVersion(
    transaction: PostgresTransaction,
    routeId: string,
    actorUserId: string,
  ): Promise<ProductChannelRouteRecord> {
    const rows = await transaction.query<RouteRow>(`
      UPDATE product_channel_route_version
      SET status = 'published', published_by_user_id = $2, published_at = clock_timestamp()
      WHERE id = $1 AND status = 'draft'
      RETURNING id, product_id, merchant_id, supplier_connection_version_id, channel_account_version_id,
        version, priority, weight,
        status, created_by_user_id, published_by_user_id, published_at, rejected_by_user_id,
        rejected_at, rejection_reason, created_at
    `, [routeId, actorUserId]);
    const row = rows[0];
    if (!row) throw new Error('Legacy product channel route activation returned no row.');
    return routeFromRow(row);
  }

  async writeAudit(transaction: PostgresTransaction, audit: {
    requestId: string;
    actorUserId: string;
    action: string;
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
      ) VALUES ($1, $2, $3, $4, 'product_channel_route_version', $5, $6::inet, $7, $8::jsonb, $9::jsonb, now())
    `, [
      uuidv7(), audit.requestId, audit.actorUserId, audit.action, audit.resourceId, audit.sourceIp ?? null,
      audit.reason, JSON.stringify(audit.beforeSummary ?? null), JSON.stringify(audit.afterSummary ?? null),
    ]);
  }
}
