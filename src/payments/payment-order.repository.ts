import { ConflictException, Injectable, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import { createHash } from 'node:crypto';

import { MerchantPrincipal } from '../access/merchant-principal';
import { uuidv7 } from '../core/uuidv7';
import { PostgresService, PostgresTransaction } from '../persistence/postgres.service';
import {
  calculateMerchantPercentageFee,
  MerchantProductPricingRepository,
  MerchantPricingSnapshot,
} from './merchant-product-pricing.repository';
import { PaymentRouteSelectionRepository, PaymentRouteSnapshot } from './payment-route-selection.repository';
import { PaymentRequest } from './payment-request.schema';

interface ExistingOrderRow {
  order_id: string;
  request_fingerprint: string;
  storage_tier: 'live' | 'archive';
  merchant_order_no: string;
  order_status: 'created' | 'routing' | 'awaiting_payment' | 'unknown' | 'paid' | 'failed' | 'expired' | 'closed';
  created_at: Date;
}

interface InsertedRegistryRow {
  order_id: string;
  created_at: Date;
}

interface MerchantAgentRow {
  agent_id: string | null;
  agent_status: 'active' | 'archived' | 'suspended' | null;
}

export interface PaymentRegistrationResult {
  platformOrderId: string;
  merchantOrderNo: string;
  paymentStatus: ExistingOrderRow['order_status'];
  createdAt: string;
  idempotentReplay: boolean;
}

export type PaymentOrderSource = 'api' | 'manual_test' | 'test';
export type PaymentRegistrationEventSource = 'merchant_api' | 'merchant_portal_test';

interface OrderFinancialSnapshot {
  channelSupplierCostRateBps: number | null;
  channelSupplierCostFixedFeeFen: number | null;
  agentOperatingRateBps: number | null;
  agentOperatingFixedFeeFen: number | null;
  supplierCostFeeFen: number | null;
  agentOperatingFeeFen: number | null;
  channelTotalCostFen: number | null;
  platformProfitFen: number | null;
}

function requestFingerprint(request: PaymentRequest): string {
  return createHash('sha256').update(JSON.stringify({
    merchantOrderNo: request.merchantOrderNo,
    amountFen: request.amountFen,
    currency: request.currency,
    productCode: request.productCode,
    notifyUrl: request.notifyUrl,
  })).digest('hex');
}

function calculateHalfUpRateFee(amountFen: number, rateBps: number): number {
  const fee = (BigInt(amountFen) * BigInt(rateBps) + 5_000n) / 10_000n;
  if (fee > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new ServiceUnavailableException({ code: 'PAYMENT_FINANCIAL_SNAPSHOT_UNAVAILABLE' });
  }
  return Number(fee);
}

function calculateFinancialSnapshot(
  amountFen: number,
  pricing: MerchantPricingSnapshot,
  routing: PaymentRouteSnapshot,
): OrderFinancialSnapshot {
  const supplierRateBps = routing.channelCostRateBps ?? 0;
  const supplierFixedFeeFen = routing.channelCostFixedFeeFen ?? 0;
  const agentRateBps = routing.agentOperatingRateBps ?? 0;
  const agentFixedFeeFen = routing.agentOperatingFixedFeeFen ?? 0;
  const expectedChannelConfiguration = routing.channelAccountVersionId !== null;
  const hasCompleteChannelConfiguration = routing.channelCostRateBps !== null
    && routing.channelCostFixedFeeFen !== null
    && routing.agentOperatingRateBps !== null
    && routing.agentOperatingFixedFeeFen !== null;

  if (!expectedChannelConfiguration) {
    return {
      channelSupplierCostRateBps: null,
      channelSupplierCostFixedFeeFen: null,
      agentOperatingRateBps: null,
      agentOperatingFixedFeeFen: null,
      supplierCostFeeFen: null,
      agentOperatingFeeFen: null,
      channelTotalCostFen: null,
      platformProfitFen: null,
    };
  }
  if (!hasCompleteChannelConfiguration) {
    throw new ServiceUnavailableException({
      code: 'PAYMENT_FINANCIAL_SNAPSHOT_UNAVAILABLE',
      message: 'The selected channel does not have a complete immutable cost configuration.',
    });
  }

  const supplierCostFeeFen = calculateHalfUpRateFee(amountFen, supplierRateBps) + supplierFixedFeeFen;
  const agentOperatingFeeFen = calculateHalfUpRateFee(amountFen, agentRateBps) + agentFixedFeeFen;
  const channelTotalCostFen = supplierCostFeeFen + agentOperatingFeeFen;
  const platformProfitFen = pricing.merchantFeeFen - channelTotalCostFen;

  if (!Number.isSafeInteger(channelTotalCostFen) || !Number.isSafeInteger(platformProfitFen)) {
    throw new ServiceUnavailableException({ code: 'PAYMENT_FINANCIAL_SNAPSHOT_UNAVAILABLE' });
  }
  if (platformProfitFen <= 0) {
    throw new UnprocessableEntityException({
      code: 'PAYMENT_ROUTE_UNPROFITABLE',
      message: 'The merchant operating fee must be greater than the selected channel total cost.',
    });
  }

  return {
    channelSupplierCostRateBps: supplierRateBps,
    channelSupplierCostFixedFeeFen: supplierFixedFeeFen,
    agentOperatingRateBps: agentRateBps,
    agentOperatingFixedFeeFen: agentFixedFeeFen,
    supplierCostFeeFen,
    agentOperatingFeeFen,
    channelTotalCostFen,
    platformProfitFen,
  };
}

function applyChannelOperatingPricing(
  amountFen: number,
  pricing: MerchantPricingSnapshot,
  routing: PaymentRouteSnapshot,
): MerchantPricingSnapshot {
  const rateBps = routing.merchantOperatingRateBps;
  const fixedFeeFen = routing.merchantOperatingFixedFeeFen;
  if (rateBps === null && fixedFeeFen === null) return pricing;
  if (rateBps === null || fixedFeeFen === null) {
    throw new ServiceUnavailableException({
      code: 'PAYMENT_FINANCIAL_SNAPSHOT_UNAVAILABLE',
      message: 'The selected channel does not have a complete merchant operating configuration.',
    });
  }
  const merchantFeeFen = calculateMerchantPercentageFee(amountFen, rateBps, pricing.merchantRoundingMode) + fixedFeeFen;
  if (!Number.isSafeInteger(merchantFeeFen) || merchantFeeFen > amountFen) {
    throw new UnprocessableEntityException({
      code: 'PAYMENT_FEE_EXCEEDS_AMOUNT',
      message: 'The selected channel merchant operating fee exceeds the requested amount.',
    });
  }
  return {
    ...pricing,
    merchantRateBps: rateBps,
    merchantFixedFeeFen: fixedFeeFen,
    merchantFeeFen,
    merchantSettlementFen: amountFen - merchantFeeFen,
  };
}

function toResult(row: ExistingOrderRow, idempotentReplay: boolean): PaymentRegistrationResult {
  return {
    platformOrderId: row.order_id,
    merchantOrderNo: row.merchant_order_no,
    paymentStatus: row.order_status,
    createdAt: row.created_at.toISOString(),
    idempotentReplay,
  };
}

@Injectable()
export class PaymentOrderRepository {
  constructor(
    private readonly postgres: PostgresService,
    private readonly merchantProductPricingRepository: MerchantProductPricingRepository,
    private readonly paymentRouteSelectionRepository: PaymentRouteSelectionRepository,
  ) {}

  async register(
    principal: MerchantPrincipal,
    request: PaymentRequest,
    options: {
      eventSource?: PaymentRegistrationEventSource;
      orderSource?: PaymentOrderSource;
    } = {},
  ): Promise<PaymentRegistrationResult> {
    if (!principal.appId) {
      throw new ServiceUnavailableException({
        code: 'DURABLE_MERCHANT_APP_IDENTITY_REQUIRED',
        message: 'Payment order registration requires durable merchant application authentication.',
      });
    }

    const durablePrincipal = { merchantId: principal.merchantId, appId: principal.appId };
    const fingerprint = requestFingerprint(request);

    return this.postgres.transaction(async (transaction) => {
      const orderId = uuidv7();
      const createdAt = new Date();
      const inserted = await transaction.query<InsertedRegistryRow>(`
        INSERT INTO payment_order_registry (
          order_id, merchant_id, app_id, merchant_order_no, request_fingerprint, storage_tier, created_at
        ) VALUES ($1, $2, $3, $4, $5, 'live', $6)
        ON CONFLICT (merchant_id, app_id, merchant_order_no) DO NOTHING
        RETURNING order_id, created_at
      `, [orderId, durablePrincipal.merchantId, durablePrincipal.appId, request.merchantOrderNo, fingerprint, createdAt]);

      if (inserted.length === 0) {
        return this.readExistingRegistration(transaction, durablePrincipal, request, fingerprint);
      }

      const insertedRegistry = inserted[0];
      if (!insertedRegistry) {
        throw new ServiceUnavailableException({
          code: 'PAYMENT_ORDER_REGISTRY_INTEGRITY_ERROR',
          message: 'The payment order registry did not return the accepted order.',
        });
      }
      const pricing = await this.merchantProductPricingRepository.resolveSnapshot(
        transaction,
        durablePrincipal.merchantId,
        request.productCode,
        request.amountFen,
        insertedRegistry.created_at,
      );
      const routing = await this.paymentRouteSelectionRepository.resolveSnapshot(transaction, {
        orderId: insertedRegistry.order_id,
        merchantId: durablePrincipal.merchantId,
        productId: pricing.productId,
        amountFen: request.amountFen,
      });
      const effectivePricing = applyChannelOperatingPricing(request.amountFen, pricing, routing);
      const financial = calculateFinancialSnapshot(request.amountFen, effectivePricing, routing);
      const agentId = await this.resolveActiveAgentId(
        transaction,
        durablePrincipal.merchantId,
        financial.agentOperatingFeeFen ?? 0,
      );
      await transaction.query(`
        INSERT INTO payment_order (
          id, created_at, merchant_id, app_id, merchant_order_no, product_code,
          amount_fen, currency, notify_url, order_status, notification_status,
          reconciliation_status, repair_status, product_id, merchant_pricing_version_id,
          merchant_rate_bps, merchant_fixed_fee_fen, merchant_rounding_mode,
          merchant_fee_fen, merchant_settlement_fen, selected_route_version_id,
          selected_supplier_connection_version_id, selected_channel_account_version_id,
          agent_id, channel_partner_id,
          channel_supplier_cost_rate_bps, channel_supplier_cost_fixed_fee_fen,
          agent_operating_rate_bps, agent_operating_fixed_fee_fen,
          supplier_cost_fee_fen, agent_operating_fee_fen, channel_total_cost_fen,
          platform_profit_fen, routing_snapshot, order_source, channel_code, channel_name, updated_at
        ) VALUES (
          $1, $2, $3, $4, $5, $6,
          $7, $8, $9, 'created', 'not_queued',
          'not_started', 'none', $10, $11,
          $12, $13, $14, $15, $16, $17, $18, $19,
          $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30::jsonb, $31, $32, $33, $2
        )
      `, [
        insertedRegistry.order_id,
        insertedRegistry.created_at,
        durablePrincipal.merchantId,
        durablePrincipal.appId,
        request.merchantOrderNo,
        request.productCode,
        request.amountFen,
        request.currency,
        request.notifyUrl,
        effectivePricing.productId,
        effectivePricing.pricingVersionId,
        effectivePricing.merchantRateBps,
        effectivePricing.merchantFixedFeeFen,
        effectivePricing.merchantRoundingMode,
        effectivePricing.merchantFeeFen,
        effectivePricing.merchantSettlementFen,
        routing.routeVersionId,
        routing.supplierConnectionVersionId,
        routing.channelAccountVersionId,
        agentId,
        routing.channelPartnerId,
        financial.channelSupplierCostRateBps,
        financial.channelSupplierCostFixedFeeFen,
        financial.agentOperatingRateBps,
        financial.agentOperatingFixedFeeFen,
        financial.supplierCostFeeFen,
        financial.agentOperatingFeeFen,
        financial.channelTotalCostFen,
        financial.platformProfitFen,
        JSON.stringify(routing),
        options.orderSource ?? 'api',
        routing.channelCode,
        routing.channelName,
      ]);

      await transaction.query(`
        INSERT INTO order_event (
          id, order_id, merchant_id, event_type, from_status, to_status, source, payload, occurred_at
        ) VALUES ($1, $2, $3, 'registered', NULL, 'created', $4, $5::jsonb, $6)
      `, [
        uuidv7(),
        insertedRegistry.order_id,
        durablePrincipal.merchantId,
        options.eventSource ?? 'merchant_api',
        JSON.stringify({
          schemaVersion: 1,
          productCode: request.productCode,
          amountFen: request.amountFen,
          currency: request.currency,
          pricing: this.eventPricingSnapshot(effectivePricing),
          routing: this.eventRoutingSnapshot(routing),
          financial: { ...financial, agentId },
        }),
        insertedRegistry.created_at,
      ]);

      await transaction.query(`
        INSERT INTO outbox_event (
          id, aggregate_type, aggregate_id, event_type, payload, state, available_at, created_at
        ) VALUES ($1, 'payment_order', $2, 'payment.order.registered', $3::jsonb, 'pending', $4, $4)
      `, [
        uuidv7(),
        insertedRegistry.order_id,
        JSON.stringify({ schemaVersion: 1, orderId: insertedRegistry.order_id, merchantId: durablePrincipal.merchantId }),
        insertedRegistry.created_at,
      ]);

      return {
        platformOrderId: insertedRegistry.order_id,
        merchantOrderNo: request.merchantOrderNo,
        paymentStatus: 'created',
        createdAt: insertedRegistry.created_at.toISOString(),
        idempotentReplay: false,
      };
    });
  }

  private eventPricingSnapshot(pricing: MerchantPricingSnapshot): Record<string, string | number> {
    return {
      productId: pricing.productId,
      pricingVersionId: pricing.pricingVersionId,
      merchantRateBps: pricing.merchantRateBps,
      merchantFixedFeeFen: pricing.merchantFixedFeeFen,
      merchantRoundingMode: pricing.merchantRoundingMode,
      merchantFeeFen: pricing.merchantFeeFen,
      merchantSettlementFen: pricing.merchantSettlementFen,
    };
  }

  private async resolveActiveAgentId(
    transaction: PostgresTransaction,
    merchantId: string,
    agentOperatingFeeFen: number,
  ): Promise<string | null> {
    const rows = await transaction.query<MerchantAgentRow>(`
      SELECT merchant.agent_id, agent.status AS agent_status
      FROM merchant
      LEFT JOIN agent ON agent.id = merchant.agent_id
      WHERE merchant.id = $1
      FOR KEY SHARE OF merchant
    `, [merchantId]);
    const merchant = rows[0];
    if (!merchant) {
      throw new ServiceUnavailableException({ code: 'PAYMENT_MERCHANT_IDENTITY_UNAVAILABLE' });
    }
    if (agentOperatingFeeFen > 0 && (!merchant.agent_id || merchant.agent_status !== 'active')) {
      throw new UnprocessableEntityException({
        code: 'PAYMENT_AGENT_ASSIGNMENT_REQUIRED',
        message: 'A positive agent operating fee requires an active first-level agent assignment.',
      });
    }
    return merchant.agent_id;
  }

  private eventRoutingSnapshot(routing: PaymentRouteSnapshot): PaymentRouteSnapshot {
    return routing;
  }

  private async readExistingRegistration(
    transaction: PostgresTransaction,
    principal: Required<Pick<MerchantPrincipal, 'merchantId' | 'appId'>>,
    request: PaymentRequest,
    fingerprint: string,
  ): Promise<PaymentRegistrationResult> {
    const existingRows = await transaction.query<ExistingOrderRow>(`
      SELECT registry.order_id, registry.request_fingerprint, registry.storage_tier,
             payment_order.merchant_order_no, payment_order.order_status, payment_order.created_at
      FROM payment_order_registry AS registry
      LEFT JOIN payment_order ON payment_order.id = registry.order_id
      WHERE registry.merchant_id = $1
        AND registry.app_id = $2
        AND registry.merchant_order_no = $3
      FOR SHARE OF registry
    `, [principal.merchantId, principal.appId, request.merchantOrderNo]);
    const existing = existingRows[0];

    if (!existing) {
      throw new ServiceUnavailableException({
        code: 'PAYMENT_ORDER_REGISTRY_INTEGRITY_ERROR',
        message: 'The existing payment order cannot be read safely. Retry after support investigation.',
      });
    }

    if (existing.request_fingerprint !== fingerprint) {
      throw new ConflictException({
        code: 'IDEMPOTENCY_CONFLICT',
        message: 'merchantOrderNo was already used with a different payment request.',
      });
    }

    if (existing.storage_tier === 'archive') {
      throw new ConflictException({
        code: 'PAYMENT_ORDER_ARCHIVED',
        message: 'The existing payment order is archived and cannot be re-registered.',
      });
    }

    if (!existing.merchant_order_no || !existing.order_status || !existing.created_at) {
      throw new ServiceUnavailableException({
        code: 'PAYMENT_ORDER_REGISTRY_INTEGRITY_ERROR',
        message: 'The existing payment order cannot be read safely. Retry after support investigation.',
      });
    }

    return toResult(existing, true);
  }
}
