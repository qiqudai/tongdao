import { Injectable } from '@nestjs/common';

import { PostgresService } from '../persistence/postgres.service';

export type MerchantCatalogStatus = 'active' | 'suspended' | 'archived';

export interface MerchantProductCatalogItem {
  productCode: string;
  displayName: string;
  paymentMethod: string;
  productStatus: MerchantCatalogStatus;
  merchantProductStatus: MerchantCatalogStatus;
  minAmountFen: number;
  maxAmountFen?: number;
  pricing?: {
    version: number;
    merchantRateBps: number;
    merchantFixedFeeFen: number;
    roundingMode: 'floor' | 'half_up' | 'ceiling';
    effectiveFrom: string;
  };
}

export interface MerchantChannelRateCatalogItem {
  productCode: string;
  channelCode: string;
  channelName: string;
  merchantOperatingRateBps: number;
  merchantOperatingFixedFeeFen: number;
}

interface MerchantChannelRateCatalogRow {
  product_code: string;
  channel_code: string;
  channel_name: string;
  merchant_operating_rate_bps: number;
  merchant_operating_fixed_fee_fen: string;
}

interface MerchantProductCatalogRow {
  product_code: string;
  display_name: string;
  payment_method: string;
  product_status: MerchantCatalogStatus;
  merchant_product_status: MerchantCatalogStatus;
  min_amount_fen: string;
  max_amount_fen: string | null;
  pricing_version: number | null;
  merchant_rate_bps: number | null;
  merchant_fixed_fee_fen: string | null;
  rounding_mode: 'floor' | 'half_up' | 'ceiling' | null;
  effective_from: Date | null;
  total?: string;
}

function asSafeFen(value: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new Error('Database returned an unsafe fen amount.');
  }
  return parsed;
}

function itemFromRow(row: MerchantProductCatalogRow): MerchantProductCatalogItem {
  const hasPricing = row.pricing_version !== null
    && row.merchant_rate_bps !== null
    && row.merchant_fixed_fee_fen !== null
    && row.rounding_mode !== null
    && row.effective_from !== null;
  return {
    productCode: row.product_code,
    displayName: row.display_name,
    paymentMethod: row.payment_method,
    productStatus: row.product_status,
    merchantProductStatus: row.merchant_product_status,
    minAmountFen: asSafeFen(row.min_amount_fen),
    maxAmountFen: row.max_amount_fen === null ? undefined : asSafeFen(row.max_amount_fen),
    ...(hasPricing ? {
      pricing: {
        version: row.pricing_version!,
        merchantRateBps: row.merchant_rate_bps!,
        merchantFixedFeeFen: asSafeFen(row.merchant_fixed_fee_fen!),
        roundingMode: row.rounding_mode!,
        effectiveFrom: row.effective_from!.toISOString(),
      },
    } : {}),
  };
}

@Injectable()
export class MerchantProductCatalogRepository {
  constructor(private readonly postgres: PostgresService) {}

  async listForMerchant(input: {
    merchantId: string;
    status?: MerchantCatalogStatus;
    afterProductCode?: string;
    displayName?: string;
    limit: number;
    offset?: number;
    productCode?: string;
  }) {
    const rows = await this.postgres.query<MerchantProductCatalogRow>(`
      SELECT product.product_code,
             product.display_name,
             product.payment_method,
             product.status AS product_status,
             merchant_product.status AS merchant_product_status,
             merchant_product.min_amount_fen,
             merchant_product.max_amount_fen,
             pricing.version AS pricing_version,
             pricing.merchant_rate_bps,
             pricing.merchant_fixed_fee_fen,
             pricing.rounding_mode,
             pricing.effective_from,
             COUNT(*) OVER()::bigint AS total
      FROM merchant_product
      INNER JOIN product ON product.id = merchant_product.product_id
      LEFT JOIN LATERAL (
        SELECT version, merchant_rate_bps, merchant_fixed_fee_fen, rounding_mode, effective_from
        FROM merchant_product_pricing_version
        WHERE merchant_product_id = merchant_product.id AND status = 'published'
        ORDER BY effective_from DESC, version DESC
        LIMIT 1
      ) AS pricing ON true
      WHERE merchant_product.merchant_id = $1
        AND ($2::varchar IS NULL OR merchant_product.status = $2)
        AND ($3::varchar IS NULL OR product.product_code > $3)
        AND ($4::varchar IS NULL OR product.product_code = $4)
        AND ($5::varchar IS NULL OR product.display_name ILIKE '%' || REPLACE(REPLACE(REPLACE($5, '\\', '\\\\'), '%', '\\%'), '_', '\\_') || '%' ESCAPE '\\')
      ORDER BY product.product_code ASC
      LIMIT $6
      OFFSET $7
    `, [
      input.merchantId,
      input.status ?? null,
      input.afterProductCode ?? null,
      input.productCode ?? null,
      input.displayName ?? null,
      input.limit,
      input.offset ?? 0,
    ]);
    return {
      items: rows.map(itemFromRow),
      total: rows[0] ? asSafeFen(rows[0].total ?? '0') : 0,
    };
  }

  async listChannelRatesForMerchant(merchantId: string): Promise<readonly MerchantChannelRateCatalogItem[]> {
    const rows = await this.postgres.query<MerchantChannelRateCatalogRow>(`
      SELECT DISTINCT ON (product.product_code, channel.channel_code)
             product.product_code, channel.channel_code, channel.display_name AS channel_name,
             account_version.merchant_operating_rate_bps,
             account_version.merchant_operating_fixed_fee_fen
      FROM merchant_product
      INNER JOIN product ON product.id = merchant_product.product_id AND product.status = 'active'
      INNER JOIN product_channel_route_version AS route
        ON route.product_id = merchant_product.product_id
       AND route.status = 'published'
       AND route.channel_account_version_id IS NOT NULL
       AND (route.merchant_id IS NULL OR route.merchant_id = merchant_product.merchant_id)
      INNER JOIN payment_channel_account_version AS account_version
        ON account_version.id = route.channel_account_version_id
       AND account_version.status = 'published'
       AND account_version.merchant_operating_rate_bps IS NOT NULL
       AND account_version.merchant_operating_fixed_fee_fen IS NOT NULL
      INNER JOIN payment_channel_account AS account
        ON account.id = account_version.channel_account_id AND account.status = 'active'
      INNER JOIN payment_channel AS channel
        ON channel.id = account.channel_id AND channel.status = 'active'
      INNER JOIN supplier ON supplier.id = channel.supplier_id AND supplier.status = 'active'
      WHERE merchant_product.merchant_id = $1::integer
        AND merchant_product.status = 'active'
      ORDER BY product.product_code ASC, channel.channel_code ASC,
        (route.merchant_id IS NOT NULL) DESC, route.version DESC, account_version.version DESC
    `, [merchantId]);
    return rows.map((row) => ({
      productCode: row.product_code,
      channelCode: row.channel_code,
      channelName: row.channel_name,
      merchantOperatingRateBps: row.merchant_operating_rate_bps,
      merchantOperatingFixedFeeFen: asSafeFen(row.merchant_operating_fixed_fee_fen),
    }));
  }
}
