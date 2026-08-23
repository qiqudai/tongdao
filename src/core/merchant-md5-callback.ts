import { createHash, timingSafeEqual } from 'node:crypto';

export type MerchantMd5FieldValue = boolean | number | string | null | undefined;

export interface MerchantMd5Signature {
  canonical: string;
  sign: string;
}

export interface MerchantMd5CallbackInput {
  amountFen: number;
  body?: string;
  extParam?: string;
  merchantNo: string;
  merchantOrderNo: string;
  platformOrderId: string;
  signingKey: string;
  subject: string;
}

export interface MerchantMd5CallbackPayload {
  canonical: string;
  fields: Readonly<Record<string, string | number>>;
  payloadSha256: string;
  serialized: string;
}

function compareAscii(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

function valueForSigning(value: MerchantMd5FieldValue): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Merchant MD5 fields must contain finite numbers.');
    if (Object.is(value, -0) || value === 0) return undefined;
    return String(value);
  }
  if (typeof value === 'boolean') return value ? 'true' : undefined;
  return value;
}

function assertSigningKey(signingKey: string): void {
  if (signingKey.trim().length === 0) throw new Error('Merchant signing key must not be empty.');
}

/**
 * The merchant contract signs every non-empty, non-zero top-level JSON field
 * except `sign`, in ASCII key order, then appends `&key=<merchant key>`.
 * This deliberately does not use JSON serialization as a signing format.
 */
export function signMerchantMd5Fields(
  fields: Readonly<Record<string, MerchantMd5FieldValue>>,
  signingKey: string,
): MerchantMd5Signature {
  assertSigningKey(signingKey);
  const canonical = Object.entries(fields)
    .filter(([key]) => key !== 'sign')
    .map(([key, value]) => [key, valueForSigning(value)] as const)
    .filter((entry): entry is readonly [string, string] => entry[1] !== undefined)
    .sort(([left], [right]) => compareAscii(left, right))
    .map(([key, value]) => `${key}=${value}`)
    .join('&');
  if (canonical.length === 0) throw new Error('Merchant MD5 fields must contain at least one signable value.');
  return {
    canonical,
    sign: createHash('md5').update(`${canonical}&key=${signingKey}`, 'utf8').digest('hex'),
  };
}

export function verifyMerchantMd5Signature(
  fields: Readonly<Record<string, MerchantMd5FieldValue>>,
  signingKey: string,
): boolean {
  const provided = fields.sign;
  if (typeof provided !== 'string' || !/^[0-9a-f]{32}$/.test(provided)) return false;
  const expected = signMerchantMd5Fields(fields, signingKey).sign;
  return timingSafeEqual(Buffer.from(provided, 'ascii'), Buffer.from(expected, 'ascii'));
}

export function formatCnyFen(amountFen: number): string {
  if (!Number.isSafeInteger(amountFen) || amountFen < 0) {
    throw new Error('Merchant amountFen must be a non-negative safe integer.');
  }
  const yuan = Math.floor(amountFen / 100);
  const fen = String(amountFen % 100).padStart(2, '0');
  return `${yuan}.${fen}`;
}

export function buildMerchantMd5CallbackPayload(input: MerchantMd5CallbackInput): MerchantMd5CallbackPayload {
  if (!Number.isSafeInteger(input.amountFen) || input.amountFen <= 0) {
    throw new Error('Merchant callback amountFen must be a positive safe integer.');
  }
  const fields: Record<string, string | number> = {
    mchId: input.merchantNo,
    tradeNo: input.platformOrderId,
    outTradeNo: input.merchantOrderNo,
    amount: input.amountFen,
    subject: input.subject,
    state: 1,
    notifyTime: Date.now(),
  };
  if (input.body) fields.body = input.body;
  if (input.extParam) fields.extParam = input.extParam;
  const { canonical, sign } = signMerchantMd5Fields(fields, input.signingKey);
  const signedFields = { ...fields, sign };
  const serialized = JSON.stringify(signedFields);
  return {
    canonical,
    fields: signedFields,
    payloadSha256: createHash('sha256').update(serialized, 'utf8').digest('hex'),
    serialized,
  };
}
