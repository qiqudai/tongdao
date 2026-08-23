import 'dotenv/config';

import { randomUUID } from 'node:crypto';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Pool } from 'pg';

import { createApplication } from '../src/app.factory';
import { hashConsolePassword } from '../src/console-access/console-password';
import { migrateDatabase } from '../scripts/migrate';
import { clearTestConsoleMfa, configureTestConsoleMfa, testMfaCode, testMfaKeyId, testMfaMaterial } from './console-mfa.fixture';

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error('TEST_DATABASE_URL is required for cold-data management API tests.');
const parsedDatabaseUrl = new URL(databaseUrl);
if (!['127.0.0.1', 'localhost', '::1'].includes(parsedDatabaseUrl.hostname) || !parsedDatabaseUrl.pathname.endsWith('_test')) {
  throw new Error('TEST_DATABASE_URL must target a local database whose name ends in _test.');
}

const pool = new Pool({ connectionString: databaseUrl, max: 3 });
const password = 'cold-data-management-password';
let app: Awaited<ReturnType<typeof createApplication>>;
let orderId = '';
let superAdminUserId = '';
const priorTestArchiveDatabaseUrl = process.env.TEST_ARCHIVE_DATABASE_URL;
const priorArchiveDatabaseUrl = process.env.ARCHIVE_DATABASE_URL;

async function login(loginName: string): Promise<string> {
  const response = await app.inject({
    method: 'POST',
    url: '/api/v1/manage/auth/login',
    payload: { loginName, password, subjectType: 'platform', mfaCode: testMfaCode() },
  });
  expect(response.statusCode).toBe(201);
  return response.json().accessToken as string;
}

describe('super-admin same-database cold-data recovery API', () => {
  beforeAll(async () => {
    await migrateDatabase(databaseUrl);
    await pool.query(`
      TRUNCATE cold_data.order_event, cold_data.payment_order,
        console_user, merchant, agent RESTART IDENTITY CASCADE
    `);
  });

  beforeEach(async () => {
    await pool.query(`
      TRUNCATE cold_data.order_event, cold_data.payment_order,
        archive_manifest, outbox_event, order_event, payment_order_registry, payment_order,
        console_session, audit_event, role_permission, user_role, permission, role,
        merchant_app, console_user, merchant, agent RESTART IDENTITY CASCADE
    `);
    const merchantId = '10001';
    const appId = randomUUID();
    orderId = randomUUID();
    superAdminUserId = '1';
    const financeUserId = '2';
    const superRoleId = randomUUID();
    const financeRoleId = randomUUID();
    const archiveAttemptId = randomUUID();
    const eventId = randomUUID();
    const passwordHash = await hashConsolePassword(password);
    const mfaMaterial = testMfaMaterial();

    await pool.query(
      `INSERT INTO merchant (id, merchant_no, display_name, status) VALUES ($1, '10001', 'Cold data merchant', 'active')`,
      [merchantId],
    );
    await pool.query(
      `INSERT INTO merchant_app (id, merchant_id, app_id, display_name, api_key_hash, signing_key_version, status)
       VALUES ($1, $2, 'app_cold_data', 'Cold data app', repeat('a', 64), 'md5-v1', 'active')`,
      [appId, merchantId],
    );
    await pool.query(
      `INSERT INTO console_user (
        id, login_name, subject_type, password_hash, status, mfa_status,
        mfa_secret_ciphertext, mfa_secret_iv, mfa_secret_tag, mfa_encryption_key_id, mfa_enabled_at
      ) VALUES
        ($1, 'cold_super_admin', 'platform', $3, 'active', 'enabled', $4, $5, $6, $7, now()),
        ($2, 'cold_finance', 'platform', $3, 'active', 'enabled', $4, $5, $6, $7, now())`,
      [
        superAdminUserId,
        financeUserId,
        passwordHash,
        mfaMaterial.ciphertext,
        mfaMaterial.initializationVector,
        mfaMaterial.authenticationTag,
        testMfaKeyId,
      ],
    );
    await pool.query(
      `INSERT INTO role (id, code, display_name, subject_type) VALUES
        ($1, 'platform.super_admin', 'Super administrator', 'platform'),
        ($2, 'platform.finance', 'Finance', 'platform')`,
      [superRoleId, financeRoleId],
    );
    await pool.query(`INSERT INTO permission (code, display_name) VALUES ('archive:cold:read', 'Read cold data')`);
    await pool.query('INSERT INTO user_role (user_id, role_id) VALUES ($1, $2), ($3, $4)', [
      superAdminUserId, superRoleId, financeUserId, financeRoleId,
    ]);
    await pool.query("INSERT INTO role_permission (role_id, permission_code) VALUES ($1, 'archive:cold:read')", [superRoleId]);
    await pool.query(
      `INSERT INTO payment_order_registry (
        order_id, merchant_id, app_id, merchant_order_no, request_fingerprint, storage_tier, created_at
      ) VALUES ($1, $2, $3, 'cold-order', repeat('b', 64), 'live', '2026-01-01T12:00:00.000Z')`,
      [orderId, merchantId, appId],
    );
    await pool.query(`
      INSERT INTO archive_manifest (
        id, source_domain, source_day_utc, destination_ref, expected_count, expected_amount_fen,
        expected_event_count, content_checksum, status_checksum, event_checksum, state, archive_attempt_id, validated_at
      ) VALUES (
        $1, 'payment_order', '2026-01-01', 'cold_data.payment_order', 1, 500,
        1, repeat('c', 64), repeat('d', 64), repeat('e', 64), 'validated', $2, now()
      )
    `, [randomUUID(), archiveAttemptId]);
    await pool.query(`
      INSERT INTO cold_data.payment_order (
        archive_attempt_id, id, source_day_utc, registry_created_at, request_fingerprint, created_at,
        merchant_id, app_id, merchant_order_no, product_code, amount_fen, currency, notify_url,
        order_status, notification_status, reconciliation_status, repair_status, updated_at
      ) VALUES (
        $1, $2, '2026-01-01', '2026-01-01T12:00:00.000Z', repeat('b', 64), '2026-01-01T12:00:00.000Z',
        $3, $4, 'cold-order', 'archive-product', 500, 'CNY', 'https://secret.example.test/notify',
        'paid', 'delivered', 'matched', 'none', '2026-01-01T12:01:00.000Z'
      )
    `, [archiveAttemptId, orderId, merchantId, appId]);
    await pool.query(`
      INSERT INTO cold_data.order_event (
        archive_attempt_id, id, source_day_utc, order_id, merchant_id, event_type, from_status, to_status, source, payload, occurred_at
      ) VALUES ($1, $2, '2026-01-01', $3, $4, 'payment_confirmed', 'awaiting_payment', 'paid', 'archive_test', '{"safe":true}'::jsonb, '2026-01-01T12:01:00.000Z')
    `, [archiveAttemptId, eventId, orderId, merchantId]);

    process.env.NODE_ENV = 'test';
    process.env.APP_MODE = 'all';
    process.env.LOG_LEVEL = 'fatal';
    process.env.METRICS_TOKEN = 'cold-data-management-test-metrics-token-that-is-long-enough';
    process.env.MERCHANT_API_KEYS_JSON = JSON.stringify([{
      merchantId: 'cold-data-management',
      apiKey: 'cold-data-management-api-key-that-is-long-enough',
    }]);
    delete process.env.TEST_ARCHIVE_DATABASE_URL;
    delete process.env.ARCHIVE_DATABASE_URL;
    configureTestConsoleMfa();
    app = await createApplication(false, 'all');
    await app.init();
  });

  afterEach(async () => {
    await app?.close();
    delete process.env.APP_MODE;
    delete process.env.MERCHANT_API_KEYS_JSON;
    clearTestConsoleMfa();
    if (priorTestArchiveDatabaseUrl === undefined) delete process.env.TEST_ARCHIVE_DATABASE_URL;
    else process.env.TEST_ARCHIVE_DATABASE_URL = priorTestArchiveDatabaseUrl;
    if (priorArchiveDatabaseUrl === undefined) delete process.env.ARCHIVE_DATABASE_URL;
    else process.env.ARCHIVE_DATABASE_URL = priorArchiveDatabaseUrl;
  });

  afterAll(async () => {
    await pool.end();
  });

  it('allows only a recent-MFA super administrator to recover a safe cold-order snapshot and audits it', async () => {
    const [superToken, financeToken] = await Promise.all([
      login('cold_super_admin'),
      login('cold_finance'),
    ]);

    const financeRead = await app.inject({
      method: 'GET',
      url: `/api/v1/manage/cold-orders/${orderId}`,
      headers: { authorization: `Bearer ${financeToken}` },
    });
    expect(financeRead.statusCode).toBe(403);
    expect(financeRead.json().error.code).toBe('CONSOLE_PERMISSION_DENIED');

    const financeList = await app.inject({
      method: 'GET',
      url: '/api/v1/manage/cold-orders?limit=20',
      headers: { authorization: `Bearer ${financeToken}` },
    });
    expect(financeList.statusCode).toBe(403);
    expect(financeList.json().error.code).toBe('CONSOLE_PERMISSION_DENIED');

    const invalidListCursor = await app.inject({
      method: 'GET',
      url: '/api/v1/manage/cold-orders?afterCreatedAt=2026-01-01T00%3A00%3A00.000Z',
      headers: { authorization: `Bearer ${superToken}` },
    });
    expect(invalidListCursor.statusCode).toBe(400);
    expect(invalidListCursor.json().error.code).toBe('INVALID_COLD_ORDER_LIST_REQUEST');
    const invalidSourceDay = await app.inject({
      method: 'GET',
      url: '/api/v1/manage/cold-orders?sourceDayUtc=2026-02-30',
      headers: { authorization: `Bearer ${superToken}` },
    });
    expect(invalidSourceDay.statusCode).toBe(400);
    expect(invalidSourceDay.json().error.code).toBe('INVALID_COLD_ORDER_LIST_REQUEST');

    const listed = await app.inject({
      method: 'GET',
      url: '/api/v1/manage/cold-orders?sourceDayUtc=2026-01-01&limit=20',
      headers: { authorization: `Bearer ${superToken}` },
    });
    expect(listed.statusCode).toBe(200);
    expect(listed.json()).toMatchObject({
      items: [{
        id: orderId,
        sourceDayUtc: '2026-01-01',
        merchantOrderNo: 'cold-order',
        amountFen: '500',
        orderStatus: 'paid',
      }],
      nextCursor: null,
    });
    expect(JSON.stringify(listed.json())).not.toContain('secret.example.test');
    const listAudit = await pool.query<{ action: string; summary: string }>(`
      SELECT action, after_summary::text AS summary
      FROM audit_event
      WHERE actor_user_id = $1 AND action = 'cold_data.orders_listed'
    `, [superAdminUserId]);
    expect(listAudit.rows.map((row) => ({
      action: row.action,
      summary: JSON.parse(row.summary),
    }))).toEqual([{
      action: 'cold_data.orders_listed',
      summary: {
        merchantId: null,
        merchantOrderNo: null,
        orderStatus: null,
        returnedCount: 1,
        sourceDayUtc: '2026-01-01',
      },
    }]);

    const recovered = await app.inject({
      method: 'GET',
      url: `/api/v1/manage/cold-orders/${orderId}`,
      headers: { authorization: `Bearer ${superToken}` },
    });
    expect(recovered.statusCode).toBe(200);
    expect(recovered.json()).toMatchObject({
      id: orderId,
      sourceDayUtc: '2026-01-01',
      merchantOrderNo: 'cold-order',
      amountFen: '500',
      orderStatus: 'paid',
      events: [{ eventType: 'payment_confirmed', toStatus: 'paid' }],
    });
    expect(JSON.stringify(recovered.json())).not.toContain('secret.example.test');

    const audit = await pool.query<{ action: string; resource_id: string; summary: string }>(`
      SELECT action, resource_id::text AS resource_id, after_summary::text AS summary
      FROM audit_event
      WHERE actor_user_id = $1 AND action = 'cold_data.order_recovered'
    `, [superAdminUserId]);
    expect(audit.rows).toEqual([{
      action: 'cold_data.order_recovered',
      resource_id: orderId,
      summary: '{"eventCount": 1, "sourceDayUtc": "2026-01-01"}',
    }]);
  });
});
