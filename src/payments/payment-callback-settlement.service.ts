import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { isIP } from 'node:net';

import { uuidv7 } from '../core/uuidv7';
import { appendMerchantFinanceEntry } from '../persistence/merchant-finance-ledger';
import { appendPartnerFinanceEntry } from '../persistence/partner-finance-ledger';
import { PostgresService, PostgresTransaction } from '../persistence/postgres.service';

type CallbackEligibleOrderStatus = 'awaiting_payment' | 'unknown';

interface CallbackOrderRow {
  id: string;
  merchant_id: string;
  merchant_order_no: string;
  app_id: string;
  amount_fen: string;
  currency: 'CNY';
  order_status: CallbackEligibleOrderStatus | 'created' | 'routing' | 'paid' | 'failed' | 'expired' | 'closed';
  merchant_settlement_fen: string;
  agent_id: string | null;
  agent_operating_fee_fen: string | null;
  channel_partner_id: string | null;
  supplier_cost_fee_fen: string | null;
  selected_supplier_connection_version_id: string | null;
}

interface ExistingCallbackRow {
  id: string;
  order_id: string;
  merchant_id: string;
  provider_event_id: string;
  provider_transaction_id: string;
  amount_fen: string;
  currency: 'CNY';
  payload_sha256: string;
}

export interface VerifiedCollectionCallback {
  orderId: string;
  supplierConnectionVersionId: string;
  providerEventId: string;
  providerTransactionId: string;
  amountFen: number;
  currency: 'CNY';
  providerOccurredAt: Date;
  payloadSha256: string;
  sourceIp?: string;
}

export interface CollectionCallbackSettlementResult {
  orderId: string;
  callbackEventId: string;
  merchantSettlementFen: string;
  idempotentReplay: boolean;
}

/**
 * This is deliberately downstream of the fixed-source-IP callback ingress. It
 * accepts only a verified success fact, then atomically records the order
 * terminal state, merchant settlement fact, and notification work.
 */
@Injectable()
export class PaymentCallbackSettlementService {
  constructor(private readonly postgres: PostgresService) {}

  async recordVerifiedPaidCallback(input: VerifiedCollectionCallback): Promise<CollectionCallbackSettlementResult> {
    this.assertInput(input);

    return this.postgres.transaction(async (transaction) => {
      const order = await this.lockOrder(transaction, input.orderId);
      this.assertOrderMatchesCallback(order, input);

      const existing = await this.findExistingCallback(transaction, input);
      if (existing) {
        this.assertExistingCallbackMatches(existing, order, input);
        return this.result(order, existing.id, true);
      }

      if (order.order_status === 'paid') {
        throw new ConflictException({
          code: 'PAYMENT_ORDER_ALREADY_PAID',
          message: 'The payment order is already paid by a different verified provider transaction.',
        });
      }
      if (order.order_status !== 'awaiting_payment' && order.order_status !== 'unknown') {
        throw new ConflictException({
          code: 'PAYMENT_ORDER_CALLBACK_STATE_INVALID',
          message: 'A verified paid callback is only valid for an awaiting or unknown payment order.',
        });
      }

      const callbackEventId = uuidv7();
      const eventId = uuidv7();
      const settledAt = new Date();
      const insertedCallback = await transaction.query<{ id: string }>(`
        INSERT INTO channel_callback_event (
          id, supplier_connection_version_id, order_id, merchant_id, provider_event_id,
          provider_transaction_id, amount_fen, currency, provider_occurred_at,
          payload_sha256, source_ip, outcome, verified_at, created_at
        ) VALUES (
          $1, $2, $3, $4, $5,
          $6, $7, $8, $9,
          $10, $11::inet, 'paid', $12, $12
        )
        ON CONFLICT DO NOTHING
        RETURNING id
      `, [
        callbackEventId,
        input.supplierConnectionVersionId,
        order.id,
        order.merchant_id,
        input.providerEventId,
        input.providerTransactionId,
        input.amountFen,
        input.currency,
        input.providerOccurredAt,
        input.payloadSha256,
        input.sourceIp ?? null,
        settledAt,
      ]);

      if (insertedCallback.length === 0) {
        const concurrentCallback = await this.findExistingCallback(transaction, input);
        if (!concurrentCallback) {
          throw new ConflictException({
            code: 'CHANNEL_CALLBACK_IDEMPOTENCY_CONFLICT',
            message: 'The provider callback identifier is already reserved by a different callback.',
          });
        }
        this.assertExistingCallbackMatches(concurrentCallback, order, input);
        return this.result(order, concurrentCallback.id, true);
      }

      await transaction.query(`
        UPDATE payment_order
        SET order_status = 'paid', notification_status = 'pending', paid_at = $2, updated_at = $2
        WHERE id = $1
      `, [order.id, settledAt]);
      await transaction.query(`
        INSERT INTO order_event (
          id, order_id, merchant_id, event_type, from_status, to_status, source, payload, occurred_at
        ) VALUES ($1, $2, $3, 'channel_callback_paid', $4, 'paid', 'channel_callback', $5::jsonb, $6)
      `, [
        eventId,
        order.id,
        order.merchant_id,
        order.order_status,
        JSON.stringify({
          schemaVersion: 1,
          callbackEventId,
          supplierConnectionVersionId: input.supplierConnectionVersionId,
          providerEventId: input.providerEventId,
          providerTransactionId: input.providerTransactionId,
          amountFen: input.amountFen,
          currency: input.currency,
          providerOccurredAt: input.providerOccurredAt.toISOString(),
          payloadSha256: input.payloadSha256,
          sourceIp: input.sourceIp ?? null,
        }),
        settledAt,
      ]);
      await transaction.query(`
        INSERT INTO merchant_position_entry (
          id, merchant_id, source_order_type, source_order_id, position_side,
          entry_type, signed_amount_fen, source_event_id, occurred_at, created_at
        ) VALUES (
          $1, $2, 'collection', $3, 'platform_owes_merchant',
          'collection_settlement', $4, $5, $6, $6
        )
      `, [uuidv7(), order.merchant_id, order.id, order.merchant_settlement_fen, eventId, settledAt]);
      if (order.agent_id && order.agent_operating_fee_fen !== null && BigInt(order.agent_operating_fee_fen) > 0n) {
        await transaction.query(`
          INSERT INTO agent_earning_entry (
            id, agent_id, source_order_id, source_event_id, amount_fen, occurred_at, created_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $6)
        `, [uuidv7(), order.agent_id, order.id, eventId, order.agent_operating_fee_fen, settledAt]);
        await appendPartnerFinanceEntry(transaction, {
          description: 'Collection settlement credited to agent available balance.',
          entryType: 'collection_credit',
          idempotencyKey: `agent-collection-credit:${eventId}`,
          occurredAt: settledAt,
          owner: { ownerType: 'agent', agentId: order.agent_id },
          referenceId: order.id,
          referenceNo: order.id,
          referenceType: 'payment_order',
          signedAmountFen: order.agent_operating_fee_fen,
          sourceEventId: eventId,
        });
      }
      if (order.channel_partner_id && order.supplier_cost_fee_fen !== null && BigInt(order.supplier_cost_fee_fen) > 0n) {
        await appendPartnerFinanceEntry(transaction, {
          description: 'Collection settlement credited to channel partner available balance.',
          entryType: 'collection_credit',
          idempotencyKey: `channel-partner-collection-credit:${eventId}`,
          occurredAt: settledAt,
          owner: { ownerType: 'channel_partner', channelPartnerId: order.channel_partner_id },
          referenceId: order.id,
          referenceNo: order.id,
          referenceType: 'payment_order',
          signedAmountFen: order.supplier_cost_fee_fen,
          sourceEventId: eventId,
        });
      }
      await appendMerchantFinanceEntry(transaction, {
        description: 'Collection settlement credited to merchant available balance.',
        entryType: 'collection_credit',
        idempotencyKey: `collection-credit:${eventId}`,
        merchantId: String(order.merchant_id),
        occurredAt: settledAt,
        referenceId: order.id,
        referenceNo: order.merchant_order_no,
        referenceType: 'payment_order',
        signedAmountFen: order.merchant_settlement_fen,
        sourceEventId: eventId,
      });
      await transaction.query(`
        INSERT INTO merchant_notification_schedule (
          order_id, merchant_id, app_id, state, automatic_attempt_count,
          next_attempt_at, created_at, updated_at
        ) VALUES ($1, $2, $3, 'pending', 0, $4, $4, $4)
      `, [order.id, order.merchant_id, order.app_id, settledAt]);
      await transaction.query(`
        INSERT INTO outbox_event (
          id, aggregate_type, aggregate_id, event_type, payload, state, available_at, delivered_at, created_at
        ) VALUES ($1, 'payment_order', $2, 'payment.merchant_notification_requested', $3::jsonb, 'delivered', $4, $4, $4)
      `, [
        uuidv7(),
        order.id,
        JSON.stringify({
          schemaVersion: 1,
          orderId: order.id,
          merchantId: order.merchant_id,
          callbackEventId,
          paymentStatus: 'paid',
        }),
        settledAt,
      ]);

      return this.result(order, callbackEventId, false);
    });
  }

  private async lockOrder(transaction: PostgresTransaction, orderId: string): Promise<CallbackOrderRow> {
    const rows = await transaction.query<CallbackOrderRow>(`
      SELECT id, merchant_id, merchant_order_no, app_id, amount_fen, currency, order_status,
             merchant_settlement_fen, agent_id, agent_operating_fee_fen,
             channel_partner_id, supplier_cost_fee_fen,
             selected_supplier_connection_version_id
      FROM payment_order
      WHERE id = $1
      FOR UPDATE
    `, [orderId]);
    const order = rows[0];

    if (!order) {
      throw new NotFoundException({
        code: 'PAYMENT_ORDER_NOT_FOUND',
        message: 'The callback order was not found.',
      });
    }

    return order;
  }

  private async findExistingCallback(
    transaction: PostgresTransaction,
    input: VerifiedCollectionCallback,
  ): Promise<ExistingCallbackRow | undefined> {
    const rows = await transaction.query<ExistingCallbackRow>(`
      SELECT id, order_id, merchant_id, provider_event_id, provider_transaction_id,
             amount_fen, currency, payload_sha256
      FROM channel_callback_event
      WHERE supplier_connection_version_id = $1
        AND (provider_event_id = $2 OR provider_transaction_id = $3)
      FOR SHARE
    `, [input.supplierConnectionVersionId, input.providerEventId, input.providerTransactionId]);

    return rows[0];
  }

  private assertOrderMatchesCallback(order: CallbackOrderRow, input: VerifiedCollectionCallback): void {
    if (order.selected_supplier_connection_version_id !== input.supplierConnectionVersionId) {
      throw new ConflictException({
        code: 'CHANNEL_CALLBACK_SOURCE_MISMATCH',
        message: 'The verified callback does not match the order route snapshot.',
      });
    }
    if (order.amount_fen !== String(input.amountFen) || order.currency !== input.currency) {
      throw new ConflictException({
        code: 'CHANNEL_CALLBACK_AMOUNT_MISMATCH',
        message: 'The verified callback amount or currency does not match the order.',
      });
    }
  }

  private assertExistingCallbackMatches(
    existing: ExistingCallbackRow,
    order: CallbackOrderRow,
    input: VerifiedCollectionCallback,
  ): void {
    const sameTransaction = existing.provider_transaction_id === input.providerTransactionId;
    const sameEvent = existing.provider_event_id === input.providerEventId;
    const samePayment = existing.order_id === order.id
      && existing.merchant_id === order.merchant_id
      && existing.amount_fen === String(input.amountFen)
      && existing.currency === input.currency;
    const sameEventEvidence = sameEvent
      && sameTransaction
      && existing.payload_sha256 === input.payloadSha256;

    if (!samePayment || !(sameEventEvidence || sameTransaction)) {
      throw new ConflictException({
        code: 'CHANNEL_CALLBACK_IDEMPOTENCY_CONFLICT',
        message: 'The provider callback identifier is already bound to different payment evidence.',
      });
    }
  }

  private result(
    order: CallbackOrderRow,
    callbackEventId: string,
    idempotentReplay: boolean,
  ): CollectionCallbackSettlementResult {
    return {
      orderId: order.id,
      callbackEventId,
      merchantSettlementFen: order.merchant_settlement_fen,
      idempotentReplay,
    };
  }

  private assertInput(input: VerifiedCollectionCallback): void {
    const identifiers = [input.orderId, input.supplierConnectionVersionId];
    if (!identifiers.every((value) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value))) {
      throw new BadRequestException({ code: 'INVALID_CHANNEL_CALLBACK_IDENTIFIER', message: 'Callback identifiers must be UUIDs.' });
    }
    if (![input.providerEventId, input.providerTransactionId].every((value) => value.trim().length > 0 && value.length <= 160)) {
      throw new BadRequestException({ code: 'INVALID_CHANNEL_CALLBACK_REFERENCE', message: 'Provider callback references are required.' });
    }
    if (!Number.isSafeInteger(input.amountFen) || input.amountFen <= 0 || input.currency !== 'CNY') {
      throw new BadRequestException({ code: 'INVALID_CHANNEL_CALLBACK_AMOUNT', message: 'Callback amount must be a positive CNY fen integer.' });
    }
    if (Number.isNaN(input.providerOccurredAt.getTime())) {
      throw new BadRequestException({ code: 'INVALID_CHANNEL_CALLBACK_TIME', message: 'Callback occurrence time is invalid.' });
    }
    if (!/^[0-9a-f]{64}$/.test(input.payloadSha256)) {
      throw new BadRequestException({ code: 'INVALID_CHANNEL_CALLBACK_PAYLOAD_HASH', message: 'Callback payload hash must be lowercase SHA-256.' });
    }
    if (input.sourceIp !== undefined && isIP(input.sourceIp) === 0) {
      throw new BadRequestException({ code: 'INVALID_CHANNEL_CALLBACK_SOURCE_IP', message: 'Callback source IP is invalid.' });
    }
  }
}
