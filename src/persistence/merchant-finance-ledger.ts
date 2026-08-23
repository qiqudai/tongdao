import { uuidv7 } from '../core/uuidv7';
import { PostgresTransaction } from './postgres.service';

export type MerchantFinanceEntryType =
  | 'collection_credit'
  | 'collection_refund_debit'
  | 'manual_credit'
  | 'manual_debit'
  | 'withdrawal_reserve_debit'
  | 'withdrawal_release_credit';

export type MerchantFinanceReferenceType =
  | 'collection_refund'
  | 'merchant_manual_adjustment'
  | 'payment_order'
  | 'settlement_application';

interface BalanceRow {
  available_amount_fen: string;
}

function asInteger(value: number | string, field: string): bigint {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new Error(`${field} must be a safe integer.`);
    return BigInt(value);
  }
  if (!/^-?\d+$/.test(value)) throw new Error(`${field} must be an integer string.`);
  return BigInt(value);
}

export async function appendMerchantFinanceEntry(
  transaction: PostgresTransaction,
  input: {
    description: string;
    entryType: MerchantFinanceEntryType;
    idempotencyKey: string;
    merchantId: string;
    occurredAt: Date;
    referenceId: string;
    referenceNo?: string;
    referenceType: MerchantFinanceReferenceType;
    signedAmountFen: number | string;
    sourceEventId?: string;
  },
): Promise<{ balanceAfterFen: string; balanceBeforeFen: string; entryId: string }> {
  const signedAmountFen = asInteger(input.signedAmountFen, 'merchant finance entry amount');
  if (signedAmountFen === 0n) throw new Error('Merchant finance entry amount must be non-zero.');
  const balanceRows = await transaction.query<BalanceRow>(`
    SELECT available_amount_fen
    FROM merchant_withdrawable_balance
    WHERE merchant_id = $1::integer
    FOR UPDATE
  `, [input.merchantId]);
  const balanceBeforeFen = asInteger(balanceRows[0]?.available_amount_fen ?? '0', 'merchant available balance');
  const balanceAfterFen = balanceBeforeFen + signedAmountFen;
  const now = input.occurredAt;

  if (balanceRows[0]) {
    await transaction.query(`
      UPDATE merchant_withdrawable_balance
      SET available_amount_fen = $2::bigint, updated_at = $3
      WHERE merchant_id = $1::integer
    `, [input.merchantId, balanceAfterFen.toString(), now]);
  } else {
    await transaction.query(`
      INSERT INTO merchant_withdrawable_balance (merchant_id, available_amount_fen, updated_at)
      VALUES ($1::integer, $2::bigint, $3)
    `, [input.merchantId, balanceAfterFen.toString(), now]);
  }

  const entryId = uuidv7();
  await transaction.query(`
    INSERT INTO merchant_finance_entry (
      id, merchant_id, entry_type, signed_amount_fen, balance_before_fen, balance_after_fen,
      reference_type, reference_id, reference_no, source_event_id, idempotency_key,
      description, occurred_at, created_at
    ) VALUES (
      $1, $2::integer, $3, $4::bigint, $5::bigint, $6::bigint,
      $7, $8, $9, $10, $11,
      $12, $13, $13
    )
  `, [
    entryId,
    input.merchantId,
    input.entryType,
    signedAmountFen.toString(),
    balanceBeforeFen.toString(),
    balanceAfterFen.toString(),
    input.referenceType,
    input.referenceId,
    input.referenceNo ?? null,
    input.sourceEventId ?? null,
    input.idempotencyKey,
    input.description,
    now,
  ]);
  return {
    entryId,
    balanceBeforeFen: balanceBeforeFen.toString(),
    balanceAfterFen: balanceAfterFen.toString(),
  };
}
