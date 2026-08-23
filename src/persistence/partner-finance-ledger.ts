import { uuidv7 } from '../core/uuidv7';
import { PostgresTransaction } from './postgres.service';

export type PartnerFinanceOwner =
  | { agentId: string; ownerType: 'agent' }
  | { channelPartnerId: string; ownerType: 'channel_partner' };

export type PartnerFinanceEntryType =
  | 'collection_credit'
  | 'withdrawal_reserve_debit'
  | 'withdrawal_release_credit';

export type PartnerFinanceReferenceType = 'payment_order' | 'partner_withdrawal_application';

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

function ownerColumns(owner: PartnerFinanceOwner): { agentId: string | null; channelPartnerId: string | null } {
  return owner.ownerType === 'agent'
    ? { agentId: owner.agentId, channelPartnerId: null }
    : { agentId: null, channelPartnerId: owner.channelPartnerId };
}

export async function appendPartnerFinanceEntry(
  transaction: PostgresTransaction,
  input: {
    description: string;
    entryType: PartnerFinanceEntryType;
    idempotencyKey: string;
    occurredAt: Date;
    owner: PartnerFinanceOwner;
    referenceId: string;
    referenceNo?: string;
    referenceType: PartnerFinanceReferenceType;
    signedAmountFen: number | string;
    sourceEventId?: string;
  },
): Promise<{ balanceAfterFen: string; balanceBeforeFen: string; entryId: string }> {
  const signedAmountFen = asInteger(input.signedAmountFen, 'partner finance entry amount');
  if (signedAmountFen === 0n) throw new Error('Partner finance entry amount must be non-zero.');
  const owner = ownerColumns(input.owner);
  const balanceRows = await transaction.query<BalanceRow>(`
    SELECT available_amount_fen
    FROM partner_withdrawable_balance
    WHERE owner_type = $1
      AND agent_id IS NOT DISTINCT FROM $2::integer
      AND channel_partner_id IS NOT DISTINCT FROM $3::integer
    FOR UPDATE
  `, [input.owner.ownerType, owner.agentId, owner.channelPartnerId]);
  const balanceBeforeFen = asInteger(balanceRows[0]?.available_amount_fen ?? '0', 'partner available balance');
  const balanceAfterFen = balanceBeforeFen + signedAmountFen;

  if (balanceRows[0]) {
    await transaction.query(`
      UPDATE partner_withdrawable_balance
      SET available_amount_fen = $4::bigint, updated_at = $5
      WHERE owner_type = $1
        AND agent_id IS NOT DISTINCT FROM $2::integer
        AND channel_partner_id IS NOT DISTINCT FROM $3::integer
    `, [input.owner.ownerType, owner.agentId, owner.channelPartnerId, balanceAfterFen.toString(), input.occurredAt]);
  } else {
    await transaction.query(`
      INSERT INTO partner_withdrawable_balance (
        owner_type, agent_id, channel_partner_id, available_amount_fen, updated_at
      ) VALUES ($1, $2::integer, $3::integer, $4::bigint, $5)
    `, [input.owner.ownerType, owner.agentId, owner.channelPartnerId, balanceAfterFen.toString(), input.occurredAt]);
  }

  const entryId = uuidv7();
  await transaction.query(`
    INSERT INTO partner_finance_entry (
      id, owner_type, agent_id, channel_partner_id, entry_type, signed_amount_fen,
      balance_before_fen, balance_after_fen, reference_type, reference_id, reference_no,
      source_event_id, idempotency_key, description, occurred_at, created_at
    ) VALUES (
      $1, $2, $3::integer, $4::integer, $5, $6::bigint,
      $7::bigint, $8::bigint, $9, $10, $11,
      $12, $13, $14, $15, $15
    )
  `, [
    entryId,
    input.owner.ownerType,
    owner.agentId,
    owner.channelPartnerId,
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
    input.occurredAt,
  ]);
  return {
    entryId,
    balanceBeforeFen: balanceBeforeFen.toString(),
    balanceAfterFen: balanceAfterFen.toString(),
  };
}
