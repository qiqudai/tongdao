import { encryptTotpSecret, generateTotpCode } from '../src/console-access/console-totp';

export const testMfaKeyId = 'test-console-mfa-v1';
export const testCredentialKeyId = 'test-console-credential-v1';

const testMfaKey = Buffer.alloc(32, 23);
const testCredentialKey = Buffer.alloc(32, 47);
const testMfaSecret = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';

export function configureTestConsoleMfa(): void {
  process.env.CONSOLE_MFA_ENCRYPTION_KEYS_JSON = JSON.stringify({
    [testMfaKeyId]: testMfaKey.toString('base64url'),
  });
  process.env.CONSOLE_MFA_ACTIVE_KEY_ID = testMfaKeyId;
  process.env.CONSOLE_CREDENTIAL_ENCRYPTION_KEYS_JSON = JSON.stringify({
    [testCredentialKeyId]: testCredentialKey.toString('base64url'),
  });
  process.env.CONSOLE_CREDENTIAL_ACTIVE_KEY_ID = testCredentialKeyId;
}

export function clearTestConsoleMfa(): void {
  delete process.env.CONSOLE_MFA_ENCRYPTION_KEYS_JSON;
  delete process.env.CONSOLE_MFA_ACTIVE_KEY_ID;
  delete process.env.CONSOLE_CREDENTIAL_ENCRYPTION_KEYS_JSON;
  delete process.env.CONSOLE_CREDENTIAL_ACTIVE_KEY_ID;
}

export function testMfaCode(): string {
  return generateTotpCode(testMfaSecret);
}

export function testMfaMaterial() {
  return encryptTotpSecret(testMfaSecret, testMfaKey);
}
