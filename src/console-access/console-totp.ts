import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const base32Alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const totpPeriodSeconds = 30;
const totpDigits = 6;

export interface EncryptedTotpSecret {
  ciphertext: Buffer;
  initializationVector: Buffer;
  authenticationTag: Buffer;
}

function encodeBase32(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += base32Alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += base32Alphabet[(value << (5 - bits)) & 31];
  return output;
}

function decodeBase32(encoded: string): Buffer {
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const character of encoded.toUpperCase().replaceAll(' ', '')) {
    const index = base32Alphabet.indexOf(character);
    if (index < 0) throw new Error('Invalid Base32 TOTP secret.');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function hotp(secret: Buffer, counter: bigint): string {
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeBigUInt64BE(counter);
  const digest = createHmac('sha1', secret).update(counterBuffer).digest();
  const offset = digest[19]! & 0x0f;
  const binary = ((digest[offset]! & 0x7f) << 24)
    | (digest[offset + 1]! << 16)
    | (digest[offset + 2]! << 8)
    | digest[offset + 3]!;
  return String(binary % (10 ** totpDigits)).padStart(totpDigits, '0');
}

export function generateTotpSecret(): string {
  return encodeBase32(randomBytes(20));
}

export function generateTotpCode(secret: string, timestamp = Date.now()): string {
  return hotp(decodeBase32(secret), BigInt(Math.floor(timestamp / 1_000 / totpPeriodSeconds)));
}

export function verifyTotpCode(secret: string, candidate: string, timestamp = Date.now()): boolean {
  if (!/^\d{6}$/.test(candidate)) return false;
  const currentCounter = BigInt(Math.floor(timestamp / 1_000 / totpPeriodSeconds));
  const actual = Buffer.from(candidate);
  for (const offset of [-1n, 0n, 1n]) {
    const expected = Buffer.from(hotp(decodeBase32(secret), currentCounter + offset));
    if (expected.length === actual.length && timingSafeEqual(expected, actual)) return true;
  }
  return false;
}

export function encryptTotpSecret(secret: string, key: Buffer): EncryptedTotpSecret {
  if (key.length !== 32) throw new Error('TOTP encryption key must be exactly 32 bytes.');
  const initializationVector = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, initializationVector);
  const ciphertext = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return { ciphertext, initializationVector, authenticationTag: cipher.getAuthTag() };
}

export function decryptTotpSecret(encrypted: EncryptedTotpSecret, key: Buffer): string {
  if (key.length !== 32) throw new Error('TOTP encryption key must be exactly 32 bytes.');
  const decipher = createDecipheriv('aes-256-gcm', key, encrypted.initializationVector);
  decipher.setAuthTag(encrypted.authenticationTag);
  return Buffer.concat([decipher.update(encrypted.ciphertext), decipher.final()]).toString('utf8');
}

export function createOtpAuthUri(input: { issuer: string; accountName: string; secret: string }): string {
  const label = `${input.issuer}:${input.accountName}`;
  const params = new URLSearchParams({ secret: input.secret, issuer: input.issuer, algorithm: 'SHA1', digits: String(totpDigits), period: String(totpPeriodSeconds) });
  return `otpauth://totp/${encodeURIComponent(label)}?${params.toString()}`;
}
