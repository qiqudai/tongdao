import 'dotenv/config';

import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Pool } from 'pg';

import { ApplicationConfigService } from '../src/config/application-config';
import { merchantCredentialAssociatedData } from '../src/core/merchant-credential-envelope';
import { encryptSecret } from '../src/core/secret-envelope';
import { MerchantNotificationHttpClient, MerchantNotificationHttpResult } from '../src/merchant-notifications/merchant-notification-http-client';
import {
  maximumAutomaticMerchantNotificationAttempts,
  MerchantNotificationService,
  merchantNotificationRetryDelaySecondsAfterAttempt,
} from '../src/merchant-notifications/merchant-notification.service';
import { PostgresService } from '../src/persistence/postgres.service';
import { migrateDatabase } from '../scripts/migrate';

const databaseUrl = process.env.ORDER_TEST_DATABASE_URL;

if (!databaseUrl) throw new Error('ORDER_TEST_DATABASE_URL is required for merchant notification integration tests.');
const parsedDatabaseUrl = new URL(databaseUrl);
if (!['127.0.0.1', 'localhost', '::1'].includes(parsedDatabaseUrl.hostname) || !parsedDatabaseUrl.pathname.endsWith('_test')) {
  throw new Error('ORDER_TEST_DATABASE_URL must target a local database whose name ends in _test.');
}

const credentialEncryptionKey = Buffer.alloc(32, 23);
const pool = new Pool({ connectionString: databaseUrl, max: 4 });
const postgres = new PostgresService({ value: { databaseUrl } } as ApplicationConfigService);

let merchantId = 0;
let appId = '';
let orderId = '';
let actorUserId = 0;
let nextMerchantId = 10010;
let service: MerchantNotificationService;
let nextResults: MerchantNotificationHttpResult[] = [];
let dispatched: Array<{ payload: unknown; targetUrl: string }> = [];

function testConfig(): ApplicationConfigService {
  return {
    value: {
      consoleCredentialEncryptionKeys: new Map([['test-credential', credentialEncryptionKey]]),
      merchantNotification: {
        batchSize: 25,
        internalRetrySeconds: 300,
        leaseSeconds: 45,
        pollIntervalMs: 1_000,
        timeoutMs: 15_000,
        workerEnabled: false,
      },
    },
  } as unknown as ApplicationConfigService;
}

function testClient(): MerchantNotificationHttpClient {
  return {
    dispatch: vi.fn(async (input: { payload: unknown; targetUrl: string }) => {
      dispatched.push(input);
      return nextResults.shift() ?? { ok: true, responseStatus: 204 };
    }),
  } as unknown as MerchantNotificationHttpClient;
}

async function createPaidNotificationSchedule(input: {
  automaticAttemptCount?: number;
  label?: string;
  nextAttemptAt?: Date;
  notifyUrl?: string;
} = {}) {
  merchantId = nextMerchantId++;
  appId = randomUUID();
  orderId = randomUUID();
  actorUserId = merchantId - 9000;
  const productId = randomUUID();
  const merchantProductId = randomUUID();
  const pricingVersionId = randomUUID();
  const suffix = input.label ? `_${input.label}` : '';
  const merchantNo = merchantId.toString();
  const applicationCode = `app_notification_test${suffix}`;
  const operatorLogin = `notification_operator${suffix}`;
  const productCode = `notification-product${suffix}`;
  const merchantOrderNo = `merchant-notification-order${suffix}`;
  const apiKeyHash = input.label ? 'c'.repeat(64) : 'a'.repeat(64);
  const signingKey = 'notification-test-signing-key-0123456789';
  const envelope = encryptSecret(
    signingKey,
    credentialEncryptionKey,
    merchantCredentialAssociatedData(appId, 'signing_key'),
  );
  const createdAt = new Date('2026-07-24T04:00:00.000Z');

  await pool.query(
    `INSERT INTO merchant (id, merchant_no, display_name, status)
     VALUES ($1, $2, 'Notification Test Merchant', 'active')`,
    [merchantId, merchantNo],
  );
  await pool.query(
    `INSERT INTO merchant_app (
      id, merchant_id, app_id, display_name, api_key_hash, signing_key_version, status,
      signing_key_ciphertext, signing_key_iv, signing_key_tag, signing_key_encryption_key_id,
      credential_version
    ) VALUES ($1, $2, $3, 'Notification Test App', $4, 'md5-v1', 'active',
              $5, $6, $7, 'test-credential', 1)`,
    [appId, merchantId, applicationCode, apiKeyHash, envelope.ciphertext, envelope.initializationVector, envelope.authenticationTag],
  );
  await pool.query(
    `INSERT INTO console_user (id, login_name, subject_type, password_hash, status)
     VALUES ($1, $2, 'platform', 'test-password-hash', 'active')`,
    [actorUserId, operatorLogin],
  );
  await pool.query(
    `INSERT INTO product (id, product_code, display_name, payment_method, status)
     VALUES ($1, $2, 'Notification Product', 'scan', 'active')`,
    [productId, productCode],
  );
  await pool.query(
    `INSERT INTO merchant_product (id, merchant_id, product_id, min_amount_fen, max_amount_fen, status)
     VALUES ($1, $2, $3, 1, 1000000, 'active')`,
    [merchantProductId, merchantId, productId],
  );
  await pool.query(
    `INSERT INTO merchant_product_pricing_version (
      id, merchant_product_id, version, merchant_rate_bps, merchant_fixed_fee_fen,
      rounding_mode, effective_from, status, created_by_user_id, published_by_user_id, published_at
    ) VALUES ($1, $2, 1, 0, 0, 'half_up', $3, 'published', $4, $4, $3)`,
    [pricingVersionId, merchantProductId, createdAt, actorUserId],
  );
  await pool.query(
    `INSERT INTO payment_order_registry (order_id, merchant_id, app_id, merchant_order_no, request_fingerprint, created_at)
     VALUES ($1, $2, $3, $4, repeat('b', 64), $5)`,
    [orderId, merchantId, appId, merchantOrderNo, createdAt],
  );
  await pool.query(
    `INSERT INTO payment_order (
      id, created_at, merchant_id, app_id, merchant_order_no, product_code, amount_fen, currency,
      notify_url, order_status, notification_status, reconciliation_status, repair_status, updated_at,
      product_id, merchant_pricing_version_id, merchant_rate_bps, merchant_fixed_fee_fen,
      merchant_rounding_mode, merchant_fee_fen, merchant_settlement_fen
    ) VALUES (
      $1, $2, $3, $4, $5, $6, 1050, 'CNY',
      $7, 'paid', 'pending', 'not_started', 'none', $2,
      $8, $9, 0, 0, 'half_up', 0, 1050
    )`,
    [
      orderId,
      createdAt,
      merchantId,
      appId,
      merchantOrderNo,
      productCode,
      input.notifyUrl ?? 'https://merchant.example.test/payment-notify?tenant=blue',
      productId,
      pricingVersionId,
    ],
  );
  await pool.query(
    `INSERT INTO merchant_notification_schedule (
      order_id, merchant_id, app_id, state, automatic_attempt_count, next_attempt_at, created_at, updated_at
    ) VALUES ($1, $2, $3, 'pending', $4, $5, $6, $6)`,
    [
      orderId,
      merchantId,
      appId,
      input.automaticAttemptCount ?? 0,
      input.nextAttemptAt ?? new Date(Date.now() - 1_000),
      createdAt,
    ],
  );
  return { signingKey };
}

describe('merchant notification delivery workflow', () => {
  beforeAll(async () => {
    await migrateDatabase(databaseUrl);
  });

  beforeEach(async () => {
    await pool.query(`
      TRUNCATE
        merchant_notification_attempt_result, merchant_notification_attempt, merchant_notification_schedule,
        archive_manifest, outbox_event, order_event, payment_order_registry, payment_order,
        merchant_product_pricing_version, merchant_product, product, merchant_app,
        console_session, audit_event, user_role, role_permission, permission, role,
        console_user, merchant, agent RESTART IDENTITY CASCADE
    `);
    nextMerchantId = 10010;
    nextResults = [];
    dispatched = [];
    service = new MerchantNotificationService(testConfig(), postgres, testClient());
  });

  afterAll(async () => {
    await postgres.onApplicationShutdown();
    await pool.end();
  });

  it('records a documented JSON automatic attempt and atomically marks a SUCCESS delivery complete', async () => {
    const { signingKey } = await createPaidNotificationSchedule();
    nextResults = [{ ok: true, responseStatus: 204 }];

    await expect(service.runDueBatch()).resolves.toEqual({ attempted: 1, delivered: 1, failed: 0 });
    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]).toMatchObject({
      targetUrl: 'https://merchant.example.test/payment-notify?tenant=blue',
      payload: expect.objectContaining({
        fields: expect.objectContaining({
          amount: 1050,
          mchId: '10010',
          outTradeNo: 'merchant-notification-order',
          state: 1,
          subject: 'notification-product',
        }),
      }),
    });
    const payload = dispatched[0]?.payload as { canonical: string; fields: { sign: string } };
    expect(payload.canonical).toContain('amount=1050&mchId=10010');
    expect(payload.fields.sign).toMatch(/^[0-9a-f]{32}$/);
    expect(payload.canonical).not.toContain(signingKey);

    const rows = await pool.query<{
      automatic_attempt_count: number;
      notification_delivered_at: Date | null;
      notification_status: string;
      result_outcome: string;
      schedule_state: string;
    }>(`
      SELECT schedule.state AS schedule_state, schedule.automatic_attempt_count,
             payment_order.notification_status, payment_order.notification_delivered_at,
             result.outcome AS result_outcome
      FROM merchant_notification_schedule AS schedule
      INNER JOIN payment_order ON payment_order.id = schedule.order_id
      INNER JOIN merchant_notification_attempt AS attempt ON attempt.order_id = schedule.order_id
      INNER JOIN merchant_notification_attempt_result AS result ON result.attempt_id = attempt.id
      WHERE schedule.order_id = $1
    `, [orderId]);
    expect(rows.rows).toEqual([{
      schedule_state: 'delivered',
      automatic_attempt_count: 1,
      notification_status: 'delivered',
      notification_delivered_at: expect.any(Date),
      result_outcome: 'delivered',
    }]);
  });

  it('preserves a documented callback query string without blocking delivery', async () => {
    await createPaidNotificationSchedule({
      notifyUrl: 'https://merchant.example.test/payment-notify?sign=legacy-value',
    });
    const deferredOrderId = orderId;
    await createPaidNotificationSchedule({ label: 'healthy' });
    const deliveredOrderId = orderId;
    nextResults = [{ ok: true, responseStatus: 204 }];

    await expect(service.runDueBatch(1)).resolves.toEqual({ attempted: 1, delivered: 1, failed: 0 });
    expect(dispatched).toHaveLength(1);

    const rows = await pool.query<{
      last_error_code: string | null;
      notification_status: string;
      order_id: string;
      state: string;
    }>(`
      SELECT schedule.order_id, schedule.state, schedule.last_error_code, payment_order.notification_status
      FROM merchant_notification_schedule AS schedule
      INNER JOIN payment_order ON payment_order.id = schedule.order_id
      WHERE schedule.order_id = ANY($1::uuid[])
      ORDER BY schedule.order_id ASC
    `, [[deferredOrderId, deliveredOrderId]]);
    const byOrderId = new Map(rows.rows.map((row) => [row.order_id, row]));
    expect(byOrderId.get(deferredOrderId)).toMatchObject({
      state: 'delivered',
      last_error_code: null,
      notification_status: 'delivered',
    });
    expect(byOrderId.get(deliveredOrderId)).toMatchObject({
      state: 'pending',
      last_error_code: null,
      notification_status: 'pending',
    });
  });

  it('keeps a failed manual replay separate from the automatic 53-attempt budget and writes an audit event', async () => {
    await createPaidNotificationSchedule({ nextAttemptAt: new Date(Date.now() + 60_000) });
    nextResults = [{ ok: false, errorCode: 'http_status', errorSafe: 'Merchant callback returned HTTP 503.', responseStatus: 503 }];

    await expect(service.dispatchManual(
      { orderId },
      { actorUserId: String(actorUserId), requestId: randomUUID(), sourceIp: '127.0.0.1' },
    )).resolves.toEqual({ orderId, notificationStatus: 'pending', responseStatus: 503 });

    const rows = await pool.query<{
      automatic_attempt_count: number;
      notification_status: string;
      result_outcome: string;
      schedule_state: string;
      trigger_type: string;
    }>(`
      SELECT schedule.state AS schedule_state, schedule.automatic_attempt_count,
             payment_order.notification_status, attempt.trigger_type, result.outcome AS result_outcome
      FROM merchant_notification_schedule AS schedule
      INNER JOIN payment_order ON payment_order.id = schedule.order_id
      INNER JOIN merchant_notification_attempt AS attempt ON attempt.order_id = schedule.order_id
      INNER JOIN merchant_notification_attempt_result AS result ON result.attempt_id = attempt.id
      WHERE schedule.order_id = $1
    `, [orderId]);
    expect(rows.rows).toEqual([{
      schedule_state: 'pending',
      automatic_attempt_count: 0,
      notification_status: 'pending',
      trigger_type: 'manual',
      result_outcome: 'failed',
    }]);
    const auditRows = await pool.query<{ action: string; summary: string }>(`
      SELECT action, after_summary::text AS summary
      FROM audit_event
      WHERE resource_id = $1
    `, [orderId]);
    expect(auditRows.rows).toEqual([{
      action: 'payment_order.merchant_notification_manual_requested',
      summary: '{"automaticAttemptCount": 0}',
    }]);
    expect(auditRows.rows[0]?.summary).not.toContain('notification-test-signing-key');
  });

  it('marks the order notification failed only after the 53rd automatic request fails', async () => {
    await createPaidNotificationSchedule({ automaticAttemptCount: maximumAutomaticMerchantNotificationAttempts - 1 });
    nextResults = [{ ok: false, errorCode: 'timeout', errorSafe: 'Merchant callback timed out.' }];

    await expect(service.runDueBatch()).resolves.toEqual({ attempted: 1, delivered: 0, failed: 1 });
    const rows = await pool.query<{
      automatic_attempt_count: number;
      notification_status: string;
      schedule_state: string;
    }>(`
      SELECT schedule.state AS schedule_state, schedule.automatic_attempt_count, payment_order.notification_status
      FROM merchant_notification_schedule AS schedule
      INNER JOIN payment_order ON payment_order.id = schedule.order_id
      WHERE schedule.order_id = $1
    `, [orderId]);
    expect(rows.rows).toEqual([{
      schedule_state: 'failed',
      automatic_attempt_count: maximumAutomaticMerchantNotificationAttempts,
      notification_status: 'failed',
    }]);
  });

  it('recovers an expired final automatic lease as immutable failure evidence without issuing a duplicate request', async () => {
    await createPaidNotificationSchedule({ automaticAttemptCount: maximumAutomaticMerchantNotificationAttempts });
    const expiredAttemptId = randomUUID();
    await pool.query(`
      INSERT INTO merchant_notification_attempt (
        id, order_id, merchant_id, app_id, trigger_type, automatic_attempt_no, target_url,
        payload_sha256, actor_user_id, request_id, started_at
      ) VALUES ($1, $2, $3, $4, 'automatic', $5, 'https://merchant.example.test/payment-notify',
                repeat('d', 64), NULL, NULL, now() - interval '1 hour')
    `, [expiredAttemptId, orderId, merchantId, appId, maximumAutomaticMerchantNotificationAttempts]);
    await pool.query(`
      UPDATE merchant_notification_schedule
      SET state = 'inflight', next_attempt_at = NULL, lease_token = $2::uuid,
          lease_expires_at = now() - interval '1 second', inflight_attempt_id = $1::uuid,
          inflight_resume_state = 'pending', inflight_resume_next_attempt_at = NULL,
          last_attempt_started_at = now() - interval '1 hour'
      WHERE order_id = $3::uuid
    `, [expiredAttemptId, randomUUID(), orderId]);

    await expect(service.runDueBatch()).resolves.toEqual({ attempted: 0, delivered: 0, failed: 0 });
    expect(dispatched).toHaveLength(0);
    const rows = await pool.query<{
      failure_code: string;
      notification_status: string;
      outcome: string;
      state: string;
    }>(`
      SELECT schedule.state, payment_order.notification_status, result.outcome, result.failure_code
      FROM merchant_notification_schedule AS schedule
      INNER JOIN payment_order ON payment_order.id = schedule.order_id
      INNER JOIN merchant_notification_attempt_result AS result ON result.attempt_id = $2::uuid
      WHERE schedule.order_id = $1::uuid
    `, [orderId, expiredAttemptId]);
    expect(rows.rows).toEqual([{
      state: 'failed',
      notification_status: 'failed',
      outcome: 'failed',
      failure_code: 'lease_expired',
    }]);
  });

  it('uses the exact requested retry intervals and has no 54th automatic attempt', () => {
    expect(merchantNotificationRetryDelaySecondsAfterAttempt(1)).toBe(60);
    expect(merchantNotificationRetryDelaySecondsAfterAttempt(2)).toBe(120);
    expect(merchantNotificationRetryDelaySecondsAfterAttempt(3)).toBe(300);
    expect(merchantNotificationRetryDelaySecondsAfterAttempt(4)).toBe(600);
    expect(merchantNotificationRetryDelaySecondsAfterAttempt(5)).toBe(1_800);
    expect(merchantNotificationRetryDelaySecondsAfterAttempt(6)).toBe(3_600);
    expect(merchantNotificationRetryDelaySecondsAfterAttempt(7)).toBe(3_600);
    expect(merchantNotificationRetryDelaySecondsAfterAttempt(52)).toBe(3_600);
    expect(merchantNotificationRetryDelaySecondsAfterAttempt(53)).toBeUndefined();
  });
});
