import { Injectable } from '@nestjs/common';
import { isIP } from 'node:net';
import { z } from 'zod';

import { ApplicationMode, applicationModes, defaultPortForMode, readApplicationMode } from '../core/application-mode';

const merchantCredentialSchema = z.object({
  merchantId: z.string().trim().min(1).max(64),
  apiKey: z.string().min(32).max(256),
});

const environmentSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_MODE: z.enum(applicationModes).default('all'),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65_535).optional(),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  METRICS_TOKEN: z.string().min(32).max(256),
  MERCHANT_API_KEYS_JSON: z.string().min(1).optional(),
  DATABASE_URL: z.string().url().optional(),
  TEST_DATABASE_URL: z.string().url().optional(),
  CONSOLE_TEST_DATABASE_URL: z.string().url().optional(),
  ARCHIVE_DATABASE_URL: z.string().url().optional(),
  TEST_ARCHIVE_DATABASE_URL: z.string().url().optional(),
  REDIS_URL: z.string().url().optional(),
  TEST_REDIS_URL: z.string().url().optional(),
  RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(1_000_000).default(6_000),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1_000).max(3_600_000).default(60_000),
  RATE_LIMIT_NAMESPACE: z.string().trim().min(1).max(128).default('payment-orchestration-rate-limit:'),
  COLLECTION_IP_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(1_000_000).optional(),
  COLLECTION_IP_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1_000).max(3_600_000).optional(),
  AGENT_CALLBACK_IP_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(1_000_000).default(1_200),
  AGENT_CALLBACK_IP_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1_000).max(3_600_000).default(60_000),
  TRUSTED_PROXY_CIDRS: z.string().trim().min(1).max(2_048).optional(),
  CONSOLE_SESSION_TTL_SECONDS: z.coerce.number().int().min(300).max(86_400).default(28_800),
  CONSOLE_MFA_MAX_AGE_SECONDS: z.coerce.number().int().min(60).max(3_600).default(600),
  CONSOLE_TOTP_ISSUER: z.string().trim().min(1).max(80).default('Payment Orchestration'),
  CONSOLE_MFA_ENCRYPTION_KEYS_JSON: z.string().min(1).optional(),
  CONSOLE_MFA_ACTIVE_KEY_ID: z.string().trim().min(1).max(64).optional(),
  CONSOLE_CREDENTIAL_ENCRYPTION_KEYS_JSON: z.string().min(1).optional(),
  CONSOLE_CREDENTIAL_ACTIVE_KEY_ID: z.string().trim().min(1).max(64).optional(),
  MERCHANT_NOTIFICATION_BATCH_SIZE: z.coerce.number().int().min(1).max(100).default(25),
  MERCHANT_NOTIFICATION_INTERNAL_RETRY_SECONDS: z.coerce.number().int().min(30).max(3_600).default(300),
  MERCHANT_NOTIFICATION_LEASE_SECONDS: z.coerce.number().int().min(30).max(300).default(45),
  MERCHANT_NOTIFICATION_POLL_INTERVAL_MS: z.coerce.number().int().min(250).max(60_000).default(1_000),
  MERCHANT_NOTIFICATION_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(120_000).default(15_000),
  MERCHANT_EXPORT_POLL_INTERVAL_MS: z.coerce.number().int().min(250).max(60_000).default(1_000),
});

export type MerchantCredential = z.infer<typeof merchantCredentialSchema>;

export interface ApplicationConfig {
  environment: 'development' | 'test' | 'production';
  mode: ApplicationMode;
  host: string;
  port: number;
  logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace';
  metricsToken: string;
  merchantCredentials: MerchantCredential[];
  databaseUrl?: string;
  archiveDatabaseUrl?: string;
  redisUrl?: string;
  rateLimit: {
    max: number;
    windowMs: number;
    namespace: string;
  };
  collectionIpRateLimit: {
    max: number;
    windowMs: number;
  };
  agentCallbackIpRateLimit: {
    max: number;
    windowMs: number;
  };
  trustedProxyCidrs: readonly string[];
  consoleSessionTtlSeconds: number;
  consoleMfaMaxAgeSeconds: number;
  consoleTotpIssuer: string;
  consoleMfaEncryptionKeys: ReadonlyMap<string, Buffer>;
  consoleMfaActiveKeyId?: string;
  /** Separate from TOTP keys so a credential-key rotation cannot affect MFA. */
  consoleCredentialEncryptionKeys: ReadonlyMap<string, Buffer>;
  consoleCredentialActiveKeyId?: string;
  archiveCopyBatchSize: number;
  archiveLeaseSeconds: number;
  merchantNotification: {
    batchSize: number;
    internalRetrySeconds: number;
    leaseSeconds: number;
    pollIntervalMs: number;
    timeoutMs: number;
    workerEnabled: boolean;
  };
  merchantExport: {
    pollIntervalMs: number;
    workerEnabled: boolean;
  };
  paymentExecutionEnabled: false;
}

function parseMerchantCredentials(rawValue: string): MerchantCredential[] {
  let parsed: unknown;

  try {
    parsed = JSON.parse(rawValue);
  } catch {
    throw new Error('MERCHANT_API_KEYS_JSON must be valid JSON.');
  }

  const credentials = z.array(merchantCredentialSchema).min(1).parse(parsed);
  const merchantIds = new Set<string>();
  const apiKeys = new Set<string>();

  for (const credential of credentials) {
    if (merchantIds.has(credential.merchantId) || apiKeys.has(credential.apiKey)) {
      throw new Error('MERCHANT_API_KEYS_JSON contains a duplicate merchantId or API key.');
    }

    merchantIds.add(credential.merchantId);
    apiKeys.add(credential.apiKey);
  }

  return credentials;
}

function parseEncryptionKeys(input: {
  activeKeyId: string | undefined;
  activeKeyIdName: string;
  keysName: string;
  rawValue: string | undefined;
}): ReadonlyMap<string, Buffer> {
  const { activeKeyId, activeKeyIdName, keysName, rawValue } = input;
  if (!rawValue) {
    if (activeKeyId) throw new Error(`${activeKeyIdName} requires ${keysName}.`);
    return new Map();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawValue);
  } catch {
    throw new Error(`${keysName} must be valid JSON.`);
  }
  const values = z.record(z.string().trim().min(1).max(64), z.string().min(40).max(256)).parse(parsed);
  const keys = new Map<string, Buffer>();
  for (const [keyId, encodedKey] of Object.entries(values)) {
    if (!/^[A-Za-z0-9_-]+$/.test(encodedKey)) {
      throw new Error(`${keysName} entry ${keyId} must use unpadded base64url encoding.`);
    }
    const key = Buffer.from(encodedKey, 'base64url');
    if (key.length !== 32) throw new Error(`${keysName} entry ${keyId} must decode to exactly 32 bytes.`);
    keys.set(keyId, key);
  }
  if (!activeKeyId || !keys.has(activeKeyId)) {
    throw new Error(`${activeKeyIdName} must select a key in ${keysName}.`);
  }
  return keys;
}

function parseTrustedProxyCidrs(rawValue: string | undefined): readonly string[] {
  if (!rawValue) return [];

  const cidrs = rawValue.split(',').map((value) => value.trim());
  if (cidrs.length > 32 || cidrs.some((value) => value.length === 0)) {
    throw new Error('TRUSTED_PROXY_CIDRS must contain between 1 and 32 comma-separated IP addresses or CIDRs.');
  }

  for (const cidr of cidrs) {
    const [address, prefix, unexpected] = cidr.split('/');
    const family = address ? isIP(address) : 0;
    const maximumPrefix = family === 4 ? 32 : family === 6 ? 128 : undefined;

    if (maximumPrefix === undefined || unexpected !== undefined) {
      throw new Error(`TRUSTED_PROXY_CIDRS contains an invalid address: ${cidr}.`);
    }
    if (prefix !== undefined && (!/^\d+$/.test(prefix) || Number(prefix) > maximumPrefix)) {
      throw new Error(`TRUSTED_PROXY_CIDRS contains an invalid CIDR prefix: ${cidr}.`);
    }
  }

  return [...new Set(cidrs)];
}

export function loadApplicationConfig(): ApplicationConfig {
  const environment = environmentSchema.parse(process.env);
  const mode = readApplicationMode(environment.APP_MODE);
  const databaseUrl = environment.NODE_ENV === 'test'
    ? (mode === 'manage' ? environment.CONSOLE_TEST_DATABASE_URL ?? environment.TEST_DATABASE_URL : environment.TEST_DATABASE_URL) ?? environment.DATABASE_URL
    : environment.DATABASE_URL;
  const archiveDatabaseUrl = environment.NODE_ENV === 'test'
    ? environment.TEST_ARCHIVE_DATABASE_URL ?? environment.ARCHIVE_DATABASE_URL
    : environment.ARCHIVE_DATABASE_URL;
  const redisUrl = environment.NODE_ENV === 'test' ? environment.TEST_REDIS_URL : environment.REDIS_URL;
  const merchantCredentials = mode === 'all' || mode === 'gateway'
    ? parseMerchantCredentials(environment.MERCHANT_API_KEYS_JSON ?? '')
    : [];
  const consoleMfaEncryptionKeys = parseEncryptionKeys({
    activeKeyId: environment.CONSOLE_MFA_ACTIVE_KEY_ID,
    activeKeyIdName: 'CONSOLE_MFA_ACTIVE_KEY_ID',
    keysName: 'CONSOLE_MFA_ENCRYPTION_KEYS_JSON',
    rawValue: environment.CONSOLE_MFA_ENCRYPTION_KEYS_JSON,
  });
  const consoleCredentialEncryptionKeys = parseEncryptionKeys({
    activeKeyId: environment.CONSOLE_CREDENTIAL_ACTIVE_KEY_ID,
    activeKeyIdName: 'CONSOLE_CREDENTIAL_ACTIVE_KEY_ID',
    keysName: 'CONSOLE_CREDENTIAL_ENCRYPTION_KEYS_JSON',
    rawValue: environment.CONSOLE_CREDENTIAL_ENCRYPTION_KEYS_JSON,
  });
  const trustedProxyCidrs = parseTrustedProxyCidrs(environment.TRUSTED_PROXY_CIDRS);

  if (environment.NODE_ENV === 'production' && (mode === 'all' || mode === 'gateway') && !redisUrl) {
    throw new Error('REDIS_URL is required for a production gateway rate-limit control plane.');
  }
  return {
    environment: environment.NODE_ENV,
    mode,
    host: environment.HOST,
    port: environment.PORT ?? defaultPortForMode(mode),
    logLevel: environment.LOG_LEVEL,
    metricsToken: environment.METRICS_TOKEN,
    merchantCredentials,
    databaseUrl,
    archiveDatabaseUrl,
    redisUrl,
    rateLimit: {
      max: environment.RATE_LIMIT_MAX,
      windowMs: environment.RATE_LIMIT_WINDOW_MS,
      namespace: environment.RATE_LIMIT_NAMESPACE,
    },
    collectionIpRateLimit: {
      max: environment.COLLECTION_IP_RATE_LIMIT_MAX ?? environment.RATE_LIMIT_MAX,
      windowMs: environment.COLLECTION_IP_RATE_LIMIT_WINDOW_MS ?? environment.RATE_LIMIT_WINDOW_MS,
    },
    agentCallbackIpRateLimit: {
      max: environment.AGENT_CALLBACK_IP_RATE_LIMIT_MAX,
      windowMs: environment.AGENT_CALLBACK_IP_RATE_LIMIT_WINDOW_MS,
    },
    trustedProxyCidrs,
    consoleSessionTtlSeconds: environment.CONSOLE_SESSION_TTL_SECONDS,
    consoleMfaMaxAgeSeconds: environment.CONSOLE_MFA_MAX_AGE_SECONDS,
    consoleTotpIssuer: environment.CONSOLE_TOTP_ISSUER,
    consoleMfaEncryptionKeys,
    consoleMfaActiveKeyId: environment.CONSOLE_MFA_ACTIVE_KEY_ID,
    consoleCredentialEncryptionKeys,
    consoleCredentialActiveKeyId: environment.CONSOLE_CREDENTIAL_ACTIVE_KEY_ID,
    archiveCopyBatchSize: 1_000,
    archiveLeaseSeconds: 900,
    merchantNotification: {
      batchSize: environment.MERCHANT_NOTIFICATION_BATCH_SIZE,
      internalRetrySeconds: environment.MERCHANT_NOTIFICATION_INTERNAL_RETRY_SECONDS,
      leaseSeconds: environment.MERCHANT_NOTIFICATION_LEASE_SECONDS,
      pollIntervalMs: environment.MERCHANT_NOTIFICATION_POLL_INTERVAL_MS,
      timeoutMs: environment.MERCHANT_NOTIFICATION_TIMEOUT_MS,
      workerEnabled: environment.NODE_ENV !== 'test' && (mode === 'task' || mode === 'all'),
    },
    merchantExport: {
      pollIntervalMs: environment.MERCHANT_EXPORT_POLL_INTERVAL_MS,
      workerEnabled: environment.NODE_ENV !== 'test' && (mode === 'task' || mode === 'all'),
    },
    paymentExecutionEnabled: false,
  };
}

@Injectable()
export class ApplicationConfigService {
  readonly value = loadApplicationConfig();
}
