import { Injectable } from '@nestjs/common';

import { uuidv7 } from '../core/uuidv7';
import { PostgresService, PostgresTransaction } from '../persistence/postgres.service';

export type ManageProductStatus = 'active' | 'suspended' | 'archived';
export type ManageRoundingMode = 'floor' | 'half_up' | 'ceiling';

export interface ManageProductRecord {
  id: string;
  productCode: string;
  displayName: string;
  paymentMethod: string;
  status: ManageProductStatus;
  createdAt: string;
  updatedAt: string;
}

export interface MerchantProductRecord {
  id: string;
  merchantId: string;
  productId: string;
  minAmountFen: number;
  maxAmountFen?: number;
  status: ManageProductStatus;
  createdAt: string;
  updatedAt: string;
}

export interface PricingVersionRecord {
  id: string;
  merchantProductId: string;
  version: number;
  merchantRateBps: number;
  merchantFixedFeeFen: number;
  roundingMode: ManageRoundingMode;
  effectiveFrom: string;
  status: 'draft' | 'published' | 'rejected';
  createdByUserId: string | null;
  publishedByUserId: string | null;
  publishedAt: string | null;
  rejectedByUserId: string | null;
  rejectedAt: string | null;
  rejectionReason: string | null;
  createdAt: string;
}

interface ProductRow {
  id: string;
  product_code: string;
  display_name: string;
  payment_method: string;
  status: ManageProductStatus;
  created_at: Date;
  updated_at: Date;
}

interface MerchantProductRow {
  id: string;
  merchant_id: string;
  product_id: string;
  min_amount_fen: string;
  max_amount_fen: string | null;
  status: ManageProductStatus;
  created_at: Date;
  updated_at: Date;
}

interface PricingVersionRow {
  id: string;
  merchant_product_id: string;
  version: number;
  merchant_rate_bps: number;
  merchant_fixed_fee_fen: string;
  rounding_mode: ManageRoundingMode;
  effective_from: Date;
  status: 'draft' | 'published' | 'rejected';
  created_by_user_id: string | null;
  published_by_user_id: string | null;
  published_at: Date | null;
  rejected_by_user_id: string | null;
  rejected_at: Date | null;
  rejection_reason: string | null;
  created_at: Date;
}

interface MerchantProductLockRow {
  id: string;
  merchant_id: string;
  product_id: string;
  status: ManageProductStatus;
}

interface PricingVersionLockRow extends PricingVersionRow {
  merchant_id: string;
  merchant_product_status: ManageProductStatus;
}

export interface AuditWrite {
  requestId: string;
  actorUserId: string;
  merchantId?: string;
  action: string;
  resourceType: string;
  resourceId: string;
  sourceIp?: string;
  reason: string;
  beforeSummary?: Record<string, unknown>;
  afterSummary?: Record<string, unknown>;
}

function asSafeFen(value: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new Error('Database returned an unsafe fen amount.');
  }
  return parsed;
}

function productFromRow(row: ProductRow): ManageProductRecord {
  return {
    id: row.id,
    productCode: row.product_code,
    displayName: row.display_name,
    paymentMethod: row.payment_method,
    status: row.status,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function merchantProductFromRow(row: MerchantProductRow): MerchantProductRecord {
  return {
    id: row.id,
    merchantId: row.merchant_id,
    productId: row.product_id,
    minAmountFen: asSafeFen(row.min_amount_fen),
    maxAmountFen: row.max_amount_fen === null ? undefined : asSafeFen(row.max_amount_fen),
    status: row.status,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function pricingFromRow(row: PricingVersionRow): PricingVersionRecord {
  return {
    id: row.id,
    merchantProductId: row.merchant_product_id,
    version: row.version,
    merchantRateBps: row.merchant_rate_bps,
    merchantFixedFeeFen: asSafeFen(row.merchant_fixed_fee_fen),
    roundingMode: row.rounding_mode,
    effectiveFrom: row.effective_from.toISOString(),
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

@Injectable()
export class ManageProductRepository {
  constructor(private readonly postgres: PostgresService) {}

  async createProduct(
    transaction: PostgresTransaction,
    input: { productCode: string; displayName: string; paymentMethod: string },
  ): Promise<ManageProductRecord> {
    const rows = await transaction.query<ProductRow>(`
      INSERT INTO product (id, product_code, display_name, payment_method, status)
      VALUES ($1, $2, $3, $4, 'active')
      RETURNING id, product_code, display_name, payment_method, status, created_at, updated_at
    `, [uuidv7(), input.productCode, input.displayName, input.paymentMethod]);
    const row = rows[0];
    if (!row) {
      throw new Error('Product insert returned no row.');
    }
    return productFromRow(row);
  }

  async listProducts(status?: ManageProductStatus): Promise<readonly ManageProductRecord[]> {
    const rows = await this.postgres.query<ProductRow>(`
      SELECT id, product_code, display_name, payment_method, status, created_at, updated_at
      FROM product
      WHERE ($1::varchar IS NULL OR status = $1)
      ORDER BY product_code ASC
    `, [status ?? null]);
    return rows.map(productFromRow);
  }

  async enableMerchantProduct(
    transaction: PostgresTransaction,
    input: { merchantId: string; productCode: string; minAmountFen: number; maxAmountFen?: number },
  ): Promise<MerchantProductRecord | undefined> {
    const rows = await transaction.query<MerchantProductRow>(`
      INSERT INTO merchant_product (
        id, merchant_id, product_id, min_amount_fen, max_amount_fen, status
      )
      SELECT $1, merchant.id, product.id, $4, $5, 'active'
      FROM merchant
      INNER JOIN product ON product.product_code = $3 AND product.status = 'active'
      WHERE merchant.id = $2 AND merchant.status = 'active'
      RETURNING id, merchant_id, product_id, min_amount_fen, max_amount_fen, status, created_at, updated_at
    `, [uuidv7(), input.merchantId, input.productCode, input.minAmountFen, input.maxAmountFen ?? null]);
    const row = rows[0];
    return row ? merchantProductFromRow(row) : undefined;
  }

  async lockMerchantProduct(transaction: PostgresTransaction, merchantProductId: string): Promise<MerchantProductLockRow | undefined> {
    const rows = await transaction.query<MerchantProductLockRow>(`
      SELECT id, merchant_id, product_id, status
      FROM merchant_product
      WHERE id = $1
      FOR UPDATE
    `, [merchantProductId]);
    return rows[0];
  }

  async createPublishedPricingVersion(
    transaction: PostgresTransaction,
    input: {
      merchantProductId: string;
      merchantRateBps: number;
      merchantFixedFeeFen: number;
      roundingMode: ManageRoundingMode;
      createdByUserId: string;
    },
  ): Promise<PricingVersionRecord> {
    const rows = await transaction.query<PricingVersionRow>(`
      INSERT INTO merchant_product_pricing_version (
        id, merchant_product_id, version, merchant_rate_bps, merchant_fixed_fee_fen,
        rounding_mode, effective_from, status, created_by_user_id, published_by_user_id, published_at
      )
      SELECT $1, $2, COALESCE(MAX(version), 0) + 1, $3, $4, $5,
        clock_timestamp(), 'published', $6, $6, clock_timestamp()
      FROM merchant_product_pricing_version
      WHERE merchant_product_id = $2
      RETURNING id, merchant_product_id, version, merchant_rate_bps, merchant_fixed_fee_fen,
        rounding_mode, effective_from, status, created_by_user_id, published_by_user_id,
        published_at, rejected_by_user_id, rejected_at, rejection_reason, created_at
    `, [
      uuidv7(),
      input.merchantProductId,
      input.merchantRateBps,
      input.merchantFixedFeeFen,
      input.roundingMode,
      input.createdByUserId,
    ]);
    const row = rows[0];
    if (!row) {
      throw new Error('Pricing version insert returned no row.');
    }
    return pricingFromRow(row);
  }

  async lockPricingVersion(
    transaction: PostgresTransaction,
    merchantProductId: string,
    version: number,
  ): Promise<PricingVersionLockRow | undefined> {
    const rows = await transaction.query<PricingVersionLockRow>(`
      SELECT pricing.id, pricing.merchant_product_id, pricing.version, pricing.merchant_rate_bps,
        pricing.merchant_fixed_fee_fen, pricing.rounding_mode, pricing.effective_from, pricing.status,
        pricing.created_by_user_id, pricing.published_by_user_id, pricing.published_at,
        pricing.rejected_by_user_id, pricing.rejected_at, pricing.rejection_reason, pricing.created_at,
        merchant_product.merchant_id,
        merchant_product.status AS merchant_product_status
      FROM merchant_product_pricing_version AS pricing
      INNER JOIN merchant_product ON merchant_product.id = pricing.merchant_product_id
      WHERE pricing.merchant_product_id = $1 AND pricing.version = $2
      FOR UPDATE OF pricing, merchant_product
    `, [merchantProductId, version]);
    return rows[0];
  }

  async activateLegacyPricingVersion(
    transaction: PostgresTransaction,
    pricingId: string,
    actorUserId: string,
  ): Promise<PricingVersionRecord> {
    const rows = await transaction.query<PricingVersionRow>(`
      UPDATE merchant_product_pricing_version
      SET status = 'published', published_at = clock_timestamp(), published_by_user_id = $2
      WHERE id = $1 AND status = 'draft'
      RETURNING id, merchant_product_id, version, merchant_rate_bps, merchant_fixed_fee_fen,
        rounding_mode, effective_from, status, created_by_user_id, published_by_user_id,
        published_at, rejected_by_user_id, rejected_at, rejection_reason, created_at
    `, [pricingId, actorUserId]);
    const row = rows[0];
    if (!row) {
      throw new Error('Legacy pricing activation returned no row.');
    }
    return pricingFromRow(row);
  }

  async writeAudit(transaction: PostgresTransaction, audit: AuditWrite): Promise<void> {
    await transaction.query(`
      INSERT INTO audit_event (
        id, request_id, actor_user_id, merchant_id, action, resource_type, resource_id,
        source_ip, reason, before_summary, after_summary, occurred_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::inet, $9, $10::jsonb, $11::jsonb, now())
    `, [
      uuidv7(),
      audit.requestId,
      audit.actorUserId,
      audit.merchantId ?? null,
      audit.action,
      audit.resourceType,
      audit.resourceId,
      audit.sourceIp ?? null,
      audit.reason,
      audit.beforeSummary ? JSON.stringify(audit.beforeSummary) : null,
      audit.afterSummary ? JSON.stringify(audit.afterSummary) : null,
    ]);
  }
}
