import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * A small AES-256-GCM envelope for secrets that must be recoverable by an
 * explicitly authorized console operation.  Callers must supply a stable,
 * resource-specific AAD value so encrypted material cannot be copied between
 * unrelated records and decrypted successfully.
 */
export interface EncryptedSecretEnvelope {
  authenticationTag: Buffer;
  ciphertext: Buffer;
  initializationVector: Buffer;
}

function assertKey(key: Buffer): void {
  if (key.length !== 32) throw new Error('Secret encryption key must be exactly 32 bytes.');
}

export function encryptSecret(
  plaintext: string,
  key: Buffer,
  associatedData: string,
): EncryptedSecretEnvelope {
  assertKey(key);
  const initializationVector = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, initializationVector);
  cipher.setAAD(Buffer.from(associatedData, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return {
    authenticationTag: cipher.getAuthTag(),
    ciphertext,
    initializationVector,
  };
}

export function decryptSecret(
  encrypted: EncryptedSecretEnvelope,
  key: Buffer,
  associatedData: string,
): string {
  assertKey(key);
  const decipher = createDecipheriv('aes-256-gcm', key, encrypted.initializationVector);
  decipher.setAAD(Buffer.from(associatedData, 'utf8'));
  decipher.setAuthTag(encrypted.authenticationTag);
  return Buffer.concat([decipher.update(encrypted.ciphertext), decipher.final()]).toString('utf8');
}
