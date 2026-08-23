import 'dotenv/config';

import { randomUUID } from 'node:crypto';

import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Pool } from 'pg';

import { createApplication } from '../src/app.factory';
import { hashConsolePassword } from '../src/console-access/console-password';
import { migrateDatabase } from '../scripts/migrate';
import {
  clearTestConsoleMfa,
  configureTestConsoleMfa,
  testMfaCode,
  testMfaKeyId,
  testMfaMaterial,
} from './console-mfa.fixture';

const databaseUrl = process.env.CONSOLE_TEST_DATABASE_URL;
if (!databaseUrl) throw new Error('CONSOLE_TEST_DATABASE_URL is required for immutable audit API tests.');
const parsedDatabaseUrl = new URL(databaseUrl);
if (!['127.0.0.1', 'localhost', '::1'].includes(parsedDatabaseUrl.hostname) || !parsedDatabaseUrl.pathname.endsWith('_test')) {
  throw new Error('CONSOLE_TEST_DATABASE_URL must target a local database whose name ends in _test.');
}

describe('super-admin immutable audit-event catalogue', () => {
  const pool = new Pool({ connectionString: databaseUrl, max: 2 });
  const password = 'AuditCataloguePassword9';
  let app: Awaited<ReturnType<typeof createApplication>>;
  let superAdminUserId = 0;

  async function login(loginName: string): Promise<string> {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/auth/login',
      payload: { loginName, password, subjectType: 'platform', mfaCode: testMfaCode() },
    });
    expect(response.statusCode).toBe(201);
    return response.json().accessToken as string;
  }

  beforeEach(async () => {
    await migrateDatabase(databaseUrl);
    await pool.query(`
      TRUNCATE console_session, audit_event, role_permission, user_role, permission, role,
        merchant_app, console_user, merchant, agent RESTART IDENTITY CASCADE
    `);
    const supportUserId = 1;
    superAdminUserId = 2;
    const superRoleId = randomUUID();
    const supportRoleId = randomUUID();
    const merchantId = 10002;
    const mfaMaterial = testMfaMaterial();
    const passwordHash = await hashConsolePassword(password);
    await pool.query(
      `INSERT INTO merchant (id, merchant_no, display_name, status)
       VALUES ($1, '10002', 'Audit merchant', 'active')`,
      [merchantId],
    );
    await pool.query(`
      INSERT INTO console_user (
        id, login_name, display_name, subject_type, password_hash, status, mfa_status,
        mfa_secret_ciphertext, mfa_secret_iv, mfa_secret_tag, mfa_encryption_key_id, mfa_enabled_at
      ) VALUES
        ($1, 'audit_super', 'Audit super admin', 'platform', $3, 'active', 'enabled', $4, $5, $6, $7, now()),
        ($2, 'audit_support', 'Audit support', 'platform', $3, 'active', 'enabled', $4, $5, $6, $7, now())
    `, [
      superAdminUserId,
      supportUserId,
      passwordHash,
      mfaMaterial.ciphertext,
      mfaMaterial.initializationVector,
      mfaMaterial.authenticationTag,
      testMfaKeyId,
    ]);
    await pool.query(`
      INSERT INTO role (id, code, display_name, subject_type) VALUES
        ($1, 'platform.super_admin', 'Super administrator', 'platform'),
        ($2, 'platform.customer_support', 'Customer support', 'platform')
    `, [superRoleId, supportRoleId]);
    await pool.query(`INSERT INTO permission (code, display_name) VALUES ('audit:read', 'Read immutable audit events')`);
    await pool.query(`INSERT INTO user_role (user_id, role_id) VALUES ($1, $2), ($3, $4)`, [
      superAdminUserId,
      superRoleId,
      supportUserId,
      supportRoleId,
    ]);
    await pool.query(`INSERT INTO role_permission (role_id, permission_code) VALUES ($1, 'audit:read')`, [superRoleId]);
    await pool.query(`
      INSERT INTO audit_event (
        id, request_id, actor_user_id, merchant_id, action, resource_type, resource_id,
        source_ip, reason, before_summary, after_summary, occurred_at
      ) VALUES (
        $1, $2, $3, $4, 'merchant.credentials_revealed', 'merchant_app', $5,
        '203.0.113.8'::inet, 'Credential reveal was requested for an authorized incident review.',
        '{"publicNote":"before","apiKey":"must-not-leak"}'::jsonb,
        '{"publicNote":"after","nested":{"token":"must-not-leak"},"vaultRef":"must-not-leak"}'::jsonb,
        now()
      )
    `, [randomUUID(), randomUUID(), superAdminUserId, merchantId, randomUUID()]);

    process.env.NODE_ENV = 'test';
    process.env.APP_MODE = 'manage';
    process.env.LOG_LEVEL = 'fatal';
    process.env.METRICS_TOKEN = 'manage-audit-test-metrics-token-that-is-long-enough';
    configureTestConsoleMfa();
    app = await createApplication(false, 'manage');
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    delete process.env.APP_MODE;
    clearTestConsoleMfa();
  });

  afterAll(async () => {
    await pool.end();
  });

  it('requires the dedicated permission and a recent MFA assertion, returns only redacted summaries, and audits reads', async () => {
    const [superToken, supportToken] = await Promise.all([login('audit_super'), login('audit_support')]);

    const forbidden = await app.inject({
      method: 'GET',
      url: '/api/v1/manage/audit-events?limit=10',
      headers: { authorization: `Bearer ${supportToken}` },
    });
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.json().error.code).toBe('CONSOLE_PERMISSION_DENIED');

    const invalidCursor = await app.inject({
      method: 'GET',
      url: '/api/v1/manage/audit-events?afterSequence=not-a-number',
      headers: { authorization: `Bearer ${superToken}` },
    });
    expect(invalidCursor.statusCode).toBe(400);
    expect(invalidCursor.json().error.code).toBe('INVALID_MANAGE_AUDIT_EVENT_LIST_REQUEST');

    const listed = await app.inject({
      method: 'GET',
      url: '/api/v1/manage/audit-events?action=merchant.credentials_revealed&merchantNo=10002&limit=10',
      headers: { authorization: `Bearer ${superToken}` },
    });
    expect(listed.statusCode).toBe(200);
    expect(listed.json()).toMatchObject({
      items: [expect.objectContaining({
        action: 'merchant.credentials_revealed',
        actorLoginName: 'audit_super',
        merchantNo: '10002',
        sourceIp: '203.0.113.8',
        beforeSummary: { apiKey: '[redacted]', publicNote: 'before' },
        afterSummary: { nested: { token: '[redacted]' }, publicNote: 'after', vaultRef: '[redacted]' },
      })],
      nextAfterSequence: null,
    });
    expect(JSON.stringify(listed.json())).not.toContain('must-not-leak');

    const readAudit = await pool.query<{ action: string; summary: { returnedCount: number } }>(`
      SELECT action, after_summary AS summary
      FROM audit_event
      WHERE actor_user_id = $1 AND action = 'audit.events_listed'
    `, [superAdminUserId]);
    expect(readAudit.rows).toEqual([
      { action: 'audit.events_listed', summary: expect.objectContaining({ returnedCount: 1 }) },
    ]);
  });
});
