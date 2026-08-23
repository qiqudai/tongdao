import { BadRequestException, ForbiddenException, Injectable, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';

import { PostgresTransaction } from '../persistence/postgres.service';

export type MerchantRoundingMode = 'floor' | 'half_up' | 'ceiling';

interface MerchantProductPricingRow {
  product_id: string;
  min_amount_fen: string;
  max_amount_fen: string | null;
  pricing_version_id: string | null;
  merchant_rate_bps: number | null;
  merchant_fixed_fee_fen: string | null;
  rounding_mode: MerchantRoundingMode | null;
}

export interface MerchantPricingSnapshot {
  productId: string;
  pricingVersionId: string;
  merchantRateBps: number;
  merchantFixedFeeFen: number;
  merchantRoundingMode: MerchantRoundingMode;
  merchantFeeFen: number;
  merchantSettlementFen: number;
}

function requireSafeFen(value: string | null, field: string): number {
  if (value === null) {
    throw new ServiceUnavailableException({
      code: 'PAYMENT_PRODUCT_PRICING_UNAVAILABLE',
      message: `Active product pricing is missing ${field}.`,
    });
  }

  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new ServiceUnavailableException({
      code: 'PAYMENT_PRODUCT_PRICING_UNAVAILABLE',
      message: `Active product pricing has an invalid ${field}.`,
    });
  }

  return parsed;
}

export function calculateMerchantPercentageFee(amountFen: number, rateBps: number, roundingMode: MerchantRoundingMode): number {
  const numerator = BigInt(amountFen) * BigInt(rateBps);
  const denominator = 10_000n;
  let result: bigint;

  switch (roundingMode) {
    case 'floor':
      result = numerator / denominator;
      break;
    case 'half_up':
      result = (numerator + (denominator / 2n)) / denominator;
      break;
    case 'ceiling':
      result = (numerator + denominator - 1n) / denominator;
      break;
  }

  if (result > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new ServiceUnavailableException({
      code: 'PAYMENT_PRODUCT_PRICING_UNAVAILABLE',
      message: 'Active product pricing exceeds safe amount limits.',
    });
  }

  return Number(result);
}

@Injectable()
export class MerchantProductPricingRepository {
  async resolveSnapshot(
    transaction: PostgresTransaction,
    merchantId: string,
    productCode: string,
    amountFen: number,
    effectiveAt: Date,
  ): Promise<MerchantPricingSnapshot> {
    const rows = await transaction.query<MerchantProductPricingRow>(`
      SELECT product.id AS product_id,
             merchant_product.min_amount_fen,
             merchant_product.max_amount_fen,
             pricing.id AS pricing_version_id,
             pricing.merchant_rate_bps,
             pricing.merchant_fixed_fee_fen,
             pricing.rounding_mode
      FROM product
      INNER JOIN merchant_product
        ON merchant_product.product_id = product.id
       AND merchant_product.merchant_id = $1
       AND merchant_product.status = 'active'
      LEFT JOIN LATERAL (
        SELECT id, merchant_rate_bps, merchant_fixed_fee_fen, rounding_mode
        FROM merchant_product_pricing_version
        WHERE merchant_product_id = merchant_product.id
          AND status = 'published'
          AND effective_from <= $3
        ORDER BY effective_from DESC, version DESC
        LIMIT 1
      ) AS pricing ON true
      WHERE product.product_code = $2
        AND product.status = 'active'
      FOR SHARE OF product, merchant_product
    `, [merchantId, productCode, effectiveAt]);
    const row = rows[0];

    if (!row) {
      throw new ForbiddenException({
        code: 'PAYMENT_PRODUCT_NOT_ENABLED',
        message: 'This product is not enabled for the merchant.',
      });
    }

    const minAmountFen = requireSafeFen(row.min_amount_fen, 'minAmountFen');
    const maxAmountFen = row.max_amount_fen === null ? undefined : requireSafeFen(row.max_amount_fen, 'maxAmountFen');
    if (amountFen < minAmountFen || (maxAmountFen !== undefined && amountFen > maxAmountFen)) {
      throw new BadRequestException({
        code: 'PAYMENT_AMOUNT_OUT_OF_RANGE',
        message: 'The requested amount is outside the enabled product range.',
      });
    }

    if (!row.pricing_version_id || row.merchant_rate_bps === null || !row.rounding_mode) {
      throw new ServiceUnavailableException({
        code: 'PAYMENT_PRODUCT_PRICING_UNAVAILABLE',
        message: 'No published pricing is active for this product.',
      });
    }

    const merchantFixedFeeFen = requireSafeFen(row.merchant_fixed_fee_fen, 'merchantFixedFeeFen');
    const percentageFeeFen = calculateMerchantPercentageFee(amountFen, row.merchant_rate_bps, row.rounding_mode);
    const merchantFeeFen = percentageFeeFen + merchantFixedFeeFen;

    if (!Number.isSafeInteger(merchantFeeFen) || merchantFeeFen > amountFen) {
      throw new UnprocessableEntityException({
        code: 'PAYMENT_FEE_EXCEEDS_AMOUNT',
        message: 'The configured merchant fee exceeds the requested amount.',
      });
    }

    return {
      productId: row.product_id,
      pricingVersionId: row.pricing_version_id,
      merchantRateBps: row.merchant_rate_bps,
      merchantFixedFeeFen,
      merchantRoundingMode: row.rounding_mode,
      merchantFeeFen,
      merchantSettlementFen: amountFen - merchantFeeFen,
    };
  }
}
