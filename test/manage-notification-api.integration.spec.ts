import 'dotenv/config';

import { randomUUID } from 'node:crypto';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Pool } from 'pg';

import { createApplication } from '../src/app.factory';
import { hashConsolePassword } from '../src/console-access/console-password';
import { migrateDatabase } from '../scripts/migrate';
import { clearTestConsoleMfa, configureTestConsoleMfa, testMfaCode, testMfaKeyId, testMfaMaterial } from './console-mfa.fixture';

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error('TEST_DATABASE_URL is required for management notification API tests.');
const parsedDatabaseUrl = new URL(databaseUrl);
if (!['127.0.0.1', 'localhost', '::1'].includes(parsedDatabaseUrl.hostname) || !parsedDatabaseUrl.pathname.endsWith('_test')) {
  throw new Error('TEST_DATABASE_URL must target a local database whose name ends in _test.');
}

const pool = new Pool({ connectionString: databaseUrl, max: 3 });
const password = 'management-notification-test-password';
let app: Awaited<ReturnType<typeof createApplication>>;
let orderId = '';
let operatorUserId = '';
let notificationAttemptId = '';

async function login(loginName: string) {
  const response = await app.inject({
    method: 'POST',
    url: '/api/v1/manage/auth/login',
    payload: { loginName, password, subjectType: 'platform', mfaCode: testMfaCode() },
  });
  expect(response.statusCode).toBe(201);
  return response.json().accessToken as string;
}

describe('management merchant-notification controls', () => {
  beforeAll(async () => {
    await pool.query(`
      TRUNCATE cold_data.order_event, cold_data.payment_order,
        console_user, merchant, agent RESTART IDENTITY CASCADE
    `);
    await migrateDatabase(databaseUrl);
  });

  beforeEach(async () => {
    await pool.query(`
      TRUNCATE
        merchant_notification_attempt_result, merchant_notification_attempt, merchant_notification_schedule,
        archive_manifest, outbox_event, order_event, payment_order_registry, payment_order,
        merchant_product_pricing_version, merchant_product, product,
        console_session, audit_event, role_permission, user_role, permission, role,
        merchant_app, console_user, merchant, agent RESTART IDENTITY CASCADE
    `);
    const merchantId = '10001';
    const appId = randomUUID();
    orderId = randomUUID();
    operatorUserId = '1';
    const supportUserId = '2';
    const shareholderUserId = '3';
    const productId = randomUUID();
    const merchantProductId = randomUUID();
    const pricingVersionId = randomUUID();
    const operatorRoleId = randomUUID();
    const supportRoleId = randomUUID();
    const shareholderRoleId = randomUUID();
    const mfaMaterial = testMfaMaterial();
    const passwordHash = await hashConsolePassword(password);

    await pool.query(
      `INSERT INTO merchant (id, merchant_no, display_name, status)
       VALUES ($1, '10001', 'Notification API merchant', 'active')`,
      [merchantId],
    );
    await pool.query(
      `INSERT INTO merchant_app (id, merchant_id, app_id, display_name, api_key_hash, signing_key_version, status)
       VALUES ($1, $2, 'app_notification_api', 'Notification API app', repeat('a', 64), 'md5-v1', 'active')`,
      [appId, merchantId],
    );
    await pool.query(
      `INSERT INTO console_user (
        id, login_name, subject_type, password_hash, status, mfa_status,
        mfa_secret_ciphertext, mfa_secret_iv, mfa_secret_tag, mfa_encryption_key_id, mfa_enabled_at
      ) VALUES
        ($1, 'notification_operator', 'platform', $4, 'active', 'enabled', $5, $6, $7, $8, now()),
        ($2, 'notification_support', 'platform', $4, 'active', 'enabled', $5, $6, $7, $8, now()),
        ($3, 'notification_shareholder', 'platform', $4, 'active', 'enabled', $5, $6, $7, $8, now())`,
      [
        operatorUserId,
        supportUserId,
        shareholderUserId,
        passwordHash,
        mfaMaterial.ciphertext,
        mfaMaterial.initializationVector,
        mfaMaterial.authenticationTag,
        testMfaKeyId,
      ],
    );
    await pool.query(
      `INSERT INTO role (id, code, display_name, subject_type) VALUES
        ($1, 'test.notification_operator', 'Notification operator', 'platform'),
        ($2, 'test.notification_support', 'Notification support', 'platform'),
        ($3, 'test.notification_shareholder', 'Notification shareholder', 'platform')`,
      [operatorRoleId, supportRoleId, shareholderRoleId],
    );
    await pool.query(`INSERT INTO permission (code, display_name) VALUES
      ('order:read', 'Read payment orders'),
      ('order:notification:target:write', 'Change notification target'),
      ('order:notification:manual', 'Manual notification')`);
    await pool.query(
      `INSERT INTO user_role (user_id, role_id) VALUES ($1, $2), ($3, $4), ($5, $6)`,
      [operatorUserId, operatorRoleId, supportUserId, supportRoleId, shareholderUserId, shareholderRoleId],
    );
    await pool.query(
      `INSERT INTO role_permission (role_id, permission_code) VALUES
        ($1, 'order:read'), ($1, 'order:notification:target:write'), ($1, 'order:notification:manual'),
        ($2, 'order:read'), ($2, 'order:notification:manual'),
        ($3, 'order:read')`,
      [operatorRoleId, supportRoleId, shareholderRoleId],
    );
    await pool.query(
      `INSERT INTO product (id, product_code, display_name, payment_method, status)
       VALUES ($1, 'notification-api-product', 'Notification API Product', 'scan', 'active')`,
      [productId],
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
      ) VALUES ($1, $2, 1, 0, 0, 'half_up', now(), 'published', $3, $3, now())`,
      [pricingVersionId, merchantProductId, operatorUserId],
    );
    await pool.query(
      `INSERT INTO payment_order_registry (order_id, merchant_id, app_id, merchant_order_no, request_fingerprint)
       VALUES ($1, $2, $3, 'notification-api-order', repeat('b', 64))`,
      [orderId, merchantId, appId],
    );
    await pool.query(
      `INSERT INTO payment_order (
        id, created_at, merchant_id, app_id, merchant_order_no, product_code, amount_fen, currency,
        notify_url, order_status, notification_status, reconciliation_status, repair_status, updated_at,
        product_id, merchant_pricing_version_id, merchant_rate_bps, merchant_fixed_fee_fen,
        merchant_rounding_mode, merchant_fee_fen, merchant_settlement_fen
      ) VALUES (
        $1, now(), $2, $3, 'notification-api-order', 'notification-api-product', 100, 'CNY',
        'https://merchant.example.test/notify', 'paid', 'pending', 'not_started', 'none', now(),
        $4, $5, 0, 0, 'half_up', 0, 100
      )`,
      [orderId, merchantId, appId, productId, pricingVersionId],
    );
    await pool.query(
      `INSERT INTO merchant_notification_schedule (
        order_id, merchant_id, app_id, state, automatic_attempt_count, next_attempt_at
      ) VALUES ($1, $2, $3, 'pending', 0, now())`,
      [orderId, merchantId, appId],
    );
    notificationAttemptId = randomUUID();
    await pool.query(`
      INSERT INTO merchant_notification_attempt (
        id, order_id, merchant_id, app_id, trigger_type, automatic_attempt_no, target_url,
        payload_sha256, actor_user_id, request_id, started_at
      ) VALUES ($1, $2, $3, $4, 'automatic', 1, 'https://attempt-target.example.test/notify',
                repeat('c', 64), NULL, NULL, now() - interval '1 minute')
    `, [notificationAttemptId, orderId, merchantId, appId]);
    await pool.query(`
      INSERT INTO merchant_notification_attempt_result (
        id, attempt_id, outcome, response_status, failure_code, failure_safe, completed_at
      ) VALUES ($1, $2, 'failed', 503, 'http_status', 'Merchant callback returned HTTP 503.', now())
    `, [randomUUID(), notificationAttemptId]);

    process.env.NODE_ENV = 'test';
    process.env.APP_MODE = 'all';
    process.env.LOG_LEVEL = 'fatal';
    process.env.METRICS_TOKEN = 'management-notification-test-metrics-token-that-is-long-enough';
    process.env.MERCHANT_API_KEYS_JSON = JSON.stringify([{
      merchantId: 'management-notification-api',
      apiKey: 'management-notification-api-key-that-is-long-enough',
    }]);
    configureTestConsoleMfa();
    app = await createApplication(false, 'all');
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    delete process.env.APP_MODE;
    delete process.env.MERCHANT_API_KEYS_JSON;
    clearTestConsoleMfa();
  });

  afterAll(async () => {
    await pool.end();
  });

  it('enforces role/MFA boundaries, updates a safe target, and never returns that target in read responses', async () => {
    const [operatorToken, supportToken, shareholderToken] = await Promise.all([
      login('notification_operator'),
      login('notification_support'),
      login('notification_shareholder'),
    ]);

    const shareholderManual = await app.inject({
      method: 'POST', url: `/api/v1/manage/orders/${orderId}/notification/manual`,
      headers: { authorization: `Bearer ${shareholderToken}` },
    });
    expect(shareholderManual.statusCode).toBe(403);
    expect(shareholderManual.json().error.code).toBe('CONSOLE_PERMISSION_DENIED');

    const supportTarget = await app.inject({
      method: 'PATCH', url: `/api/v1/manage/orders/${orderId}/notification-target`,
      headers: { authorization: `Bearer ${supportToken}` },
      payload: { targetUrl: 'https://1.1.1.1/merchant-notify' },
    });
    expect(supportTarget.statusCode).toBe(403);
    expect(supportTarget.json().error.code).toBe('CONSOLE_PERMISSION_DENIED');

    const updated = await app.inject({
      method: 'PATCH', url: `/api/v1/manage/orders/${orderId}/notification-target`,
      headers: { authorization: `Bearer ${operatorToken}` },
      payload: { targetUrl: 'https://1.1.1.1/merchant-notify' },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({ orderId, notificationStatus: 'pending', updatedAt: expect.any(String) });
    const storedTarget = await pool.query<{ notify_url: string }>('SELECT notify_url FROM payment_order WHERE id = $1', [orderId]);
    expect(storedTarget.rows).toEqual([{ notify_url: 'https://1.1.1.1/merchant-notify' }]);

    const detail = await app.inject({
      method: 'GET', url: `/api/v1/manage/orders/${orderId}`,
      headers: { authorization: `Bearer ${operatorToken}` },
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json()).toMatchObject({
      platformOrderId: orderId,
      notification: {
        automaticAttemptCount: 0,
        state: 'pending',
        attempts: [{ automaticAttemptNo: 1, outcome: 'failed', responseStatus: 503, triggerType: 'automatic' }],
      },
    });
    expect(detail.json()).not.toHaveProperty('notifyUrl');
    expect(JSON.stringify(detail.json())).not.toContain('1.1.1.1');

    const attempts = await app.inject({
      method: 'GET', url: `/api/v1/manage/orders/${orderId}/notification-attempts`,
      headers: { authorization: `Bearer ${shareholderToken}` },
    });
    expect(attempts.statusCode).toBe(200);
    expect(attempts.json()).toEqual({
      items: [{
        attemptId: notificationAttemptId,
        automaticAttemptNo: 1,
        completedAt: expect.any(String),
        outcome: 'failed',
        responseStatus: 503,
        startedAt: expect.any(String),
        triggerType: 'automatic',
      }],
      nextCursor: null,
    });
    expect(JSON.stringify(attempts.json())).not.toContain('attempt-target.example.test');

    const supportManual = await app.inject({
      method: 'POST', url: `/api/v1/manage/orders/${orderId}/notification/manual`,
      headers: { authorization: `Bearer ${supportToken}` },
    });
    // The support permission and recent MFA were accepted; this fixture has no
    // recoverable signing credential, so the server safely refuses to send.
    expect(supportManual.statusCode).toBe(503);
    expect(supportManual.json().error.code).toBe('credential_unavailable');

    const audit = await pool.query<{ action: string; summary: string }>(`
      SELECT action, after_summary::text AS summary
      FROM audit_event
      WHERE actor_user_id = $1 AND action = 'payment_order.notification_target_updated'
      ORDER BY occurred_at ASC
    `, [operatorUserId]);
    expect(audit.rows).toEqual([{
      action: 'payment_order.notification_target_updated',
      summary: '{"targetChanged": true}',
    }]);
    expect(audit.rows[0]?.summary).not.toContain('1.1.1.1');
  });
});
