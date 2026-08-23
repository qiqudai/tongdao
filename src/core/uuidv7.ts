import { randomBytes } from 'node:crypto';

function byteToHex(value: number): string {
  return value.toString(16).padStart(2, '0');
}

/**
 * Generates an RFC 9562 UUIDv7 using the current Unix-epoch millisecond.
 * The random tail avoids collisions between concurrent processes; the value is
 * time-sortable across different milliseconds without putting business data in
 * the identifier.
 */
export function uuidv7(nowMilliseconds = Date.now()): string {
  const bytes = randomBytes(16);
  const timestamp = BigInt(nowMilliseconds);

  bytes[0] = Number((timestamp >> 40n) & 0xffn);
  bytes[1] = Number((timestamp >> 32n) & 0xffn);
  bytes[2] = Number((timestamp >> 24n) & 0xffn);
  bytes[3] = Number((timestamp >> 16n) & 0xffn);
  bytes[4] = Number((timestamp >> 8n) & 0xffn);
  bytes[5] = Number(timestamp & 0xffn);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;

  const hex = Array.from(bytes, byteToHex).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
