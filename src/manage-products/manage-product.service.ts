import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';

import { ConsolePrincipal } from '../console-access/console-principal';
import { PostgresService } from '../persistence/postgres.service';
import {
  ManageProductRecord,
  ManageProductRepository,
  ManageProductStatus,
  ManageRoundingMode,
  MerchantProductRecord,
  PricingVersionRecord,
} from './manage-product.repository';

export interface ManagementRequestContext {
  requestId: string;
  sourceIp?: string;
  principal: ConsolePrincipal;
}

export interface CreateProductInput {
  productCode: string;
  displayName: string;
  paymentMethod: string;
  reason: string;
}

export interface EnableMerchantProductInput {
  merchantId: string;
  productCode: string;
  minAmountFen: number;
  maxAmountFen?: number;
  reason: string;
}

export interface CreatePricingVersionInput {
  merchantProductId: string;
  merchantRateBps: number;
  merchantFixedFeeFen: number;
  roundingMode: ManageRoundingMode;
  reason: string;
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === '23505';
}

interface PricingAuditSummaryInput {
  version: number;
  status: string;
  merchantRateBps: number;
  merchantFixedFeeFen: number;
  roundingMode: ManageRoundingMode;
  effectiveFrom: string;
  createdByUserId: string | null;
  publishedByUserId: string | null;
  rejectedByUserId: string | null;
}

function pricingSummary(pricing: PricingAuditSummaryInput): Record<string, unknown> {
  return {
    version: pricing.version,
    status: pricing.status,
    merchantRateBps: pricing.merchantRateBps,
    merchantFixedFeeFen: pricing.merchantFixedFeeFen,
    roundingMode: pricing.roundingMode,
    effectiveFrom: pricing.effectiveFrom,
    createdByUserId: pricing.createdByUserId,
    publishedByUserId: pricing.publishedByUserId,
    rejectedByUserId: pricing.rejectedByUserId,
  };
}

function pricingSummaryFromLockedRow(pricing: {
  version: number;
  status: string;
  merchant_rate_bps: number;
  merchant_fixed_fee_fen: string;
  rounding_mode: ManageRoundingMode;
  effective_from: Date;
  created_by_user_id: string | null;
  published_by_user_id: string | null;
  rejected_by_user_id: string | null;
}): Record<string, unknown> {
  const merchantFixedFeeFen = Number(pricing.merchant_fixed_fee_fen);
  if (!Number.isSafeInteger(merchantFixedFeeFen) || merchantFixedFeeFen < 0) {
    throw new Error('Database returned an unsafe pricing fixed fee.');
  }
  return pricingSummary({
    version: pricing.version,
    status: pricing.status,
    merchantRateBps: pricing.merchant_rate_bps,
    merchantFixedFeeFen,
    roundingMode: pricing.rounding_mode,
    effectiveFrom: pricing.effective_from.toISOString(),
    createdByUserId: pricing.created_by_user_id,
    publishedByUserId: pricing.published_by_user_id,
    rejectedByUserId: pricing.rejected_by_user_id,
  });
}

@Injectable()
export class ManageProductService {
  constructor(
    private readonly postgres: PostgresService,
    private readonly manageProductRepository: ManageProductRepository,
  ) {}

  async listProducts(status?: ManageProductStatus): Promise<readonly ManageProductRecord[]> {
    return this.manageProductRepository.listProducts(status);
  }

  async createProduct(input: CreateProductInput, context: ManagementRequestContext): Promise<ManageProductRecord> {
    try {
      return await this.postgres.transaction(async (transaction) => {
        const product = await this.manageProductRepository.createProduct(transaction, input);
        await this.manageProductRepository.writeAudit(transaction, {
          requestId: context.requestId,
          actorUserId: context.principal.userId,
          action: 'product.created',
          resourceType: 'product',
          resourceId: product.id,
          sourceIp: context.sourceIp,
          reason: input.reason,
          afterSummary: {
            productCode: product.productCode,
            displayName: product.displayName,
            paymentMethod: product.paymentMethod,
            status: product.status,
          },
        });
        return product;
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException({ code: 'PRODUCT_CODE_ALREADY_EXISTS' });
      }
      throw error;
    }
  }

  async enableMerchantProduct(
    input: EnableMerchantProductInput,
    context: ManagementRequestContext,
  ): Promise<MerchantProductRecord> {
    try {
      return await this.postgres.transaction(async (transaction) => {
        const merchantProduct = await this.manageProductRepository.enableMerchantProduct(transaction, input);
        if (!merchantProduct) {
          throw new ConflictException({ code: 'MERCHANT_OR_PRODUCT_NOT_ACTIVE' });
        }

        await this.manageProductRepository.writeAudit(transaction, {
          requestId: context.requestId,
          actorUserId: context.principal.userId,
          merchantId: merchantProduct.merchantId,
          action: 'merchant_product.enabled',
          resourceType: 'merchant_product',
          resourceId: merchantProduct.id,
          sourceIp: context.sourceIp,
          reason: input.reason,
          afterSummary: {
            productId: merchantProduct.productId,
            minAmountFen: merchantProduct.minAmountFen,
            maxAmountFen: merchantProduct.maxAmountFen ?? null,
            status: merchantProduct.status,
          },
        });
        return merchantProduct;
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException({ code: 'MERCHANT_PRODUCT_ALREADY_ENABLED' });
      }
      throw error;
    }
  }

  async createPricingVersion(
    input: CreatePricingVersionInput,
    context: ManagementRequestContext,
  ): Promise<PricingVersionRecord> {
    return this.postgres.transaction(async (transaction) => {
      const merchantProduct = await this.manageProductRepository.lockMerchantProduct(transaction, input.merchantProductId);
      if (!merchantProduct) {
        throw new NotFoundException({ code: 'MERCHANT_PRODUCT_NOT_FOUND' });
      }
      if (merchantProduct.status !== 'active') {
        throw new ConflictException({ code: 'MERCHANT_PRODUCT_NOT_ACTIVE' });
      }

      const pricing = await this.manageProductRepository.createPublishedPricingVersion(transaction, {
        merchantProductId: merchantProduct.id,
        merchantRateBps: input.merchantRateBps,
        merchantFixedFeeFen: input.merchantFixedFeeFen,
        roundingMode: input.roundingMode,
        createdByUserId: context.principal.userId,
      });
      await this.manageProductRepository.writeAudit(transaction, {
        requestId: context.requestId,
        actorUserId: context.principal.userId,
        merchantId: merchantProduct.merchant_id,
        action: 'merchant_product_pricing.published',
        resourceType: 'merchant_product_pricing_version',
        resourceId: pricing.id,
        sourceIp: context.sourceIp,
        reason: input.reason,
        afterSummary: pricingSummary(pricing),
      });
      return pricing;
    });
  }

  /**
   * Existing pre-policy drafts remain inert until a configurator explicitly
   * activates them. This is not an approval action: the same configurator may
   * activate it, and newly created versions are already published.
   */
  async activateLegacyPricingDraft(
    merchantProductId: string,
    version: number,
    reason: string,
    context: ManagementRequestContext,
  ): Promise<PricingVersionRecord> {
    return this.postgres.transaction(async (transaction) => {
      const pricing = await this.manageProductRepository.lockPricingVersion(transaction, merchantProductId, version);
      if (!pricing) {
        throw new NotFoundException({ code: 'MERCHANT_PRODUCT_PRICING_VERSION_NOT_FOUND' });
      }
      if (pricing.status !== 'draft') {
        throw new ConflictException({ code: 'MERCHANT_PRODUCT_PRICING_NOT_DRAFT' });
      }
      if (pricing.merchant_product_status !== 'active') {
        throw new ConflictException({ code: 'MERCHANT_PRODUCT_NOT_ACTIVE' });
      }
      const before = pricingSummaryFromLockedRow(pricing);
      const published = await this.manageProductRepository.activateLegacyPricingVersion(
        transaction,
        pricing.id,
        context.principal.userId,
      );
      await this.manageProductRepository.writeAudit(transaction, {
        requestId: context.requestId,
        actorUserId: context.principal.userId,
        merchantId: pricing.merchant_id,
        action: 'merchant_product_pricing.legacy_draft_activated',
        resourceType: 'merchant_product_pricing_version',
        resourceId: published.id,
        sourceIp: context.sourceIp,
        reason,
        beforeSummary: before,
        afterSummary: pricingSummary(published),
      });
      return published;
    });
  }

}
