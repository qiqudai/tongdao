import { Injectable } from '@nestjs/common';

import { PostgresService } from '../persistence/postgres.service';

export type MerchantFinanceEntryType =
  | 'collection_credit'
  | 'collection_refund_debit'
  | 'manual_credit'
  | 'manual_debit'
  | 'withdrawal_release_credit'
  | 'withdrawal_reserve_debit';

export type MerchantFinanceReferenceType =
  | 'collection_refund'
  | 'merchant_manual_adjustment'
  | 'payment_order'
  | 'settlement_application';

export interface MerchantFinanceCatalogItem {
  balanceAfterFen: number;
  balanceBeforeFen: number;
  createdAt: string;
  description: string;
  entryId: string;
  entryType: MerchantFinanceEntryType;
  merchantOrderNo: string | null;
  occurredAt: string;
  platformOrderId: string | null;
  referenceId: string;
  referenceNo: string | null;
  referenceType: MerchantFinanceReferenceType;
  signedAmountFen: number;
}

export interface MerchantFinanceCatalogQuery {
  entryType?: MerchantFinanceEntryType;
  limit: number;
  merchantId: string;
  occurredFrom?: Date;
  occurredTo?: Date;
  offset: number;
  orderNo?: string;
  platformOrderId?: string;
  snapshotAt: Date;
}

interface MerchantFinanceCatalogRow {
  balance_after_fen: string;
  balance_before_fen: string;
  created_at: Date;
  description: string;
  entry_id: string;
  entry_type: MerchantFinanceEntryType;
  merchant_order_no: string | null;
  occurred_at: Date;
  platform_order_id: string | null;
  reference_id: string;
  reference_no: string | null;
  reference_type: MerchantFinanceReferenceType;
  signed_amount_fen: string;
}

interface MerchantFinanceCatalogTotalRow {
  total: string;
}

function asSafeFen(value: string, field: string, allowNegative = false): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || (!allowNegative && parsed < 0)) {
    throw new Error(`Database returned an unsafe ${field}.`);
  }
  return parsed;
}

function itemFromRow(row: MerchantFinanceCatalogRow): MerchantFinanceCatalogItem {
  return {
    balanceAfterFen: asSafeFen(row.balance_after_fen, 'merchant finance balance after', true),
    balanceBeforeFen: asSafeFen(row.balance_before_fen, 'merchant finance balance before', true),
    createdAt: row.created_at.toISOString(),
    description: row.description,
    entryId: row.entry_id,
    entryType: row.entry_type,
    merchantOrderNo: row.merchant_order_no,
    occurredAt: row.occurred_at.toISOString(),
    platformOrderId: row.platform_order_id,
    referenceId: row.reference_id,
    referenceNo: row.reference_no,
    referenceType: row.reference_type,
    signedAmountFen: asSafeFen(row.signed_amount_fen, 'merchant finance adjustment', true),
  };
}

@Injectable()
export class MerchantFinanceCatalogRepository {
  constructor(private readonly postgres: PostgresService) {}

  async listForMerchant(input: MerchantFinanceCatalogQuery): Promise<{
    items: readonly MerchantFinanceCatalogItem[];
    total: number;
  }> {
    return this.postgres.transaction(async (transaction) => {
      await transaction.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
      const hasReferenceFilter = input.orderNo !== undefined || input.platformOrderId !== undefined;
      const rows = await transaction.query<MerchantFinanceCatalogRow>(hasReferenceFilter ? `
        SELECT merchant_finance_entry.id AS entry_id,
               merchant_finance_entry.entry_type,
               merchant_finance_entry.signed_amount_fen,
               merchant_finance_entry.balance_before_fen,
               merchant_finance_entry.balance_after_fen,
               merchant_finance_entry.reference_type,
               merchant_finance_entry.reference_id,
               merchant_finance_entry.reference_no,
               merchant_finance_entry.description,
               merchant_finance_entry.occurred_at,
               merchant_finance_entry.created_at,
               COALESCE(payment_order.merchant_order_no, refund_order.merchant_order_no) AS merchant_order_no,
               COALESCE(payment_order.id, refund_order.id) AS platform_order_id
        FROM merchant_finance_entry
        LEFT JOIN payment_order
          ON merchant_finance_entry.reference_type = 'payment_order'
         AND merchant_finance_entry.reference_id = payment_order.id
         AND payment_order.merchant_id = merchant_finance_entry.merchant_id
        LEFT JOIN collection_refund_record
          ON merchant_finance_entry.reference_type = 'collection_refund'
         AND merchant_finance_entry.reference_id = collection_refund_record.id
         AND collection_refund_record.merchant_id = merchant_finance_entry.merchant_id
        LEFT JOIN payment_order AS refund_order
          ON refund_order.id = collection_refund_record.order_id
         AND refund_order.merchant_id = merchant_finance_entry.merchant_id
        WHERE merchant_finance_entry.merchant_id = $1::integer
          AND merchant_finance_entry.occurred_at <= $2::timestamptz
          AND ($3::varchar IS NULL OR merchant_finance_entry.entry_type = $3)
          AND ($4::timestamptz IS NULL OR merchant_finance_entry.occurred_at >= $4)
          AND ($5::timestamptz IS NULL OR merchant_finance_entry.occurred_at < $5)
          AND ($6::varchar IS NULL
            OR payment_order.merchant_order_no = $6
            OR refund_order.merchant_order_no = $6
            OR merchant_finance_entry.reference_no = $6)
          AND ($7::uuid IS NULL
            OR payment_order.id = $7
            OR refund_order.id = $7)
        ORDER BY merchant_finance_entry.occurred_at DESC, merchant_finance_entry.id DESC
        LIMIT $8::integer
        OFFSET $9::integer
      ` : `
        WITH page AS MATERIALIZED (
          SELECT merchant_finance_entry.id,
                 merchant_finance_entry.occurred_at,
                 merchant_finance_entry.merchant_id
          FROM merchant_finance_entry
          WHERE merchant_finance_entry.merchant_id = $1::integer
            AND merchant_finance_entry.occurred_at <= $2::timestamptz
            AND ($3::varchar IS NULL OR merchant_finance_entry.entry_type = $3)
            AND ($4::timestamptz IS NULL OR merchant_finance_entry.occurred_at >= $4)
            AND ($5::timestamptz IS NULL OR merchant_finance_entry.occurred_at < $5)
          ORDER BY merchant_finance_entry.occurred_at DESC, merchant_finance_entry.id DESC
          LIMIT $6::integer
          OFFSET $7::integer
        )
        SELECT merchant_finance_entry.id AS entry_id,
               merchant_finance_entry.entry_type,
               merchant_finance_entry.signed_amount_fen,
               merchant_finance_entry.balance_before_fen,
               merchant_finance_entry.balance_after_fen,
               merchant_finance_entry.reference_type,
               merchant_finance_entry.reference_id,
               merchant_finance_entry.reference_no,
               merchant_finance_entry.description,
               merchant_finance_entry.occurred_at,
               merchant_finance_entry.created_at,
               COALESCE(payment_order.merchant_order_no, refund_order.merchant_order_no) AS merchant_order_no,
               COALESCE(payment_order.id, refund_order.id) AS platform_order_id
        FROM page
        INNER JOIN merchant_finance_entry
          ON merchant_finance_entry.id = page.id
        LEFT JOIN payment_order
          ON merchant_finance_entry.reference_type = 'payment_order'
         AND merchant_finance_entry.reference_id = payment_order.id
         AND payment_order.merchant_id = merchant_finance_entry.merchant_id
        LEFT JOIN collection_refund_record
          ON merchant_finance_entry.reference_type = 'collection_refund'
         AND merchant_finance_entry.reference_id = collection_refund_record.id
         AND collection_refund_record.merchant_id = merchant_finance_entry.merchant_id
        LEFT JOIN payment_order AS refund_order
          ON refund_order.id = collection_refund_record.order_id
         AND refund_order.merchant_id = merchant_finance_entry.merchant_id
        ORDER BY page.occurred_at DESC, page.id DESC
      `, hasReferenceFilter ? [
        input.merchantId,
        input.snapshotAt,
        input.entryType ?? null,
        input.occurredFrom ?? null,
        input.occurredTo ?? null,
        input.orderNo ?? null,
        input.platformOrderId ?? null,
        input.limit,
        input.offset,
      ] : [
        input.merchantId,
        input.snapshotAt,
        input.entryType ?? null,
        input.occurredFrom ?? null,
        input.occurredTo ?? null,
        input.limit,
        input.offset,
      ]);
      const totalRows = await transaction.query<MerchantFinanceCatalogTotalRow>(hasReferenceFilter ? `
        SELECT COUNT(*)::bigint AS total
        FROM merchant_finance_entry
        LEFT JOIN payment_order
          ON merchant_finance_entry.reference_type = 'payment_order'
         AND merchant_finance_entry.reference_id = payment_order.id
         AND payment_order.merchant_id = merchant_finance_entry.merchant_id
        LEFT JOIN collection_refund_record
          ON merchant_finance_entry.reference_type = 'collection_refund'
         AND merchant_finance_entry.reference_id = collection_refund_record.id
         AND collection_refund_record.merchant_id = merchant_finance_entry.merchant_id
        LEFT JOIN payment_order AS refund_order
          ON refund_order.id = collection_refund_record.order_id
         AND refund_order.merchant_id = merchant_finance_entry.merchant_id
        WHERE merchant_finance_entry.merchant_id = $1::integer
          AND merchant_finance_entry.occurred_at <= $2::timestamptz
          AND ($3::varchar IS NULL OR merchant_finance_entry.entry_type = $3)
          AND ($4::timestamptz IS NULL OR merchant_finance_entry.occurred_at >= $4)
          AND ($5::timestamptz IS NULL OR merchant_finance_entry.occurred_at < $5)
          AND ($6::varchar IS NULL
            OR payment_order.merchant_order_no = $6
            OR refund_order.merchant_order_no = $6
            OR merchant_finance_entry.reference_no = $6)
          AND ($7::uuid IS NULL
            OR payment_order.id = $7
            OR refund_order.id = $7)
      ` : `
        SELECT COUNT(*)::bigint AS total
        FROM merchant_finance_entry
        WHERE merchant_finance_entry.merchant_id = $1::integer
          AND merchant_finance_entry.occurred_at <= $2::timestamptz
          AND ($3::varchar IS NULL OR merchant_finance_entry.entry_type = $3)
          AND ($4::timestamptz IS NULL OR merchant_finance_entry.occurred_at >= $4)
          AND ($5::timestamptz IS NULL OR merchant_finance_entry.occurred_at < $5)
      `, hasReferenceFilter ? [
        input.merchantId,
        input.snapshotAt,
        input.entryType ?? null,
        input.occurredFrom ?? null,
        input.occurredTo ?? null,
        input.orderNo ?? null,
        input.platformOrderId ?? null,
      ] : [
        input.merchantId,
        input.snapshotAt,
        input.entryType ?? null,
        input.occurredFrom ?? null,
        input.occurredTo ?? null,
      ]);
      return {
        items: rows.map(itemFromRow),
        total: asSafeFen(totalRows[0]?.total ?? '0', 'merchant finance entry total'),
      };
    });
  }
}
