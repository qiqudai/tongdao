import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
const algorithm = 'scrypt';
const version = 'v1';
const cost = 16_384;
const blockSize = 8;
const parallelization = 1;
const keyLength = 32;

export function assertConsolePasswordPolicy(password: string): void {
  if (password.length < 12 || password.length > 256) {
    throw new TypeError('Password must contain between 12 and 256 characters.');
  }
  if (!/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/\d/.test(password)) {
    throw new TypeError('Password must contain an uppercase letter, a lowercase letter, and a digit.');
  }
}

async function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, keyLength, {
      N: cost,
      r: blockSize,
      p: parallelization,
      maxmem: 64 * 1024 * 1024,
    }, (error, derivedKey) => {
      if (error) {
        reject(error);
      } else {
        resolve(derivedKey);
      }
    });
  });
}

export async function hashConsolePassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = await derive(password, salt);
  return [algorithm, version, cost, blockSize, parallelization, salt.toString('base64url'), derived.toString('base64url')].join('$');
}

export async function verifyConsolePassword(password: string, encodedHash: string): Promise<boolean> {
  const parts = encodedHash.split('$');
  if (parts.length !== 7 || parts[0] !== algorithm || parts[1] !== version) {
    return false;
  }

  const parsedCost = Number(parts[2]);
  const parsedBlockSize = Number(parts[3]);
  const parsedParallelization = Number(parts[4]);
  const salt = parts[5] ? Buffer.from(parts[5], 'base64url') : undefined;
  const expected = parts[6] ? Buffer.from(parts[6], 'base64url') : undefined;
  if (
    parsedCost !== cost
    || parsedBlockSize !== blockSize
    || parsedParallelization !== parallelization
    || !salt
    || salt.length < 16
    || !expected
    || expected.length !== keyLength
  ) {
    return false;
  }

  const actual = await derive(password, salt);
  return timingSafeEqual(actual, expected);
}

export async function consumePasswordVerificationCost(password: string): Promise<void> {
  await derive(password, randomBytes(16));
}
