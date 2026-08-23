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

const consoleDatabaseUrl = process.env.CONSOLE_TEST_DATABASE_URL;
if (!consoleDatabaseUrl) {
  throw new Error('CONSOLE_TEST_DATABASE_URL is required. Console identity tests require real PostgreSQL persistence.');
}

function expectLocalTestDatabase(databaseUrl: string): void {
  const parsed = new URL(databaseUrl);
  if (!['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname) || !parsed.pathname.endsWith('_test')) {
    throw new Error('CONSOLE_TEST_DATABASE_URL must target a local database whose name ends in _test.');
  }
}

expectLocalTestDatabase(consoleDatabaseUrl);

describe('operations console role-only identity administration', () => {
  const pool = new Pool({ connectionString: consoleDatabaseUrl, max: 2 });
  const adminPassword = 'IdentityAdminPassword9';
  let adminUserId: string;
  let app: Awaited<ReturnType<typeof createApplication>>;

  async function login(loginName: string, password: string) {
    return app.inject({
      method: 'POST',
      url: '/api/v1/manage/auth/login',
      payload: { loginName, password, subjectType: 'platform', mfaCode: testMfaCode() },
    });
  }

  beforeEach(async () => {
    await pool.query(`
      TRUNCATE cold_data.order_event, cold_data.payment_order,
        console_user, merchant, agent RESTART IDENTITY CASCADE
    `);
    await migrateDatabase(consoleDatabaseUrl);
    await pool.query(`
      TRUNCATE console_session, audit_event, role_permission, user_role, permission, role, console_user
      RESTART IDENTITY CASCADE
    `);
    await pool.query(`
      INSERT INTO console_security_policy (
        policy_key, password_expiry_reminder_days, max_concurrent_sessions, updated_by_user_id, updated_at
      ) VALUES ('default', 90, 0, NULL, now())
      ON CONFLICT (policy_key) DO UPDATE
      SET password_expiry_reminder_days = EXCLUDED.password_expiry_reminder_days,
          max_concurrent_sessions = EXCLUDED.max_concurrent_sessions,
          updated_by_user_id = NULL,
          updated_at = now()
    `);

    const adminRoleId = randomUUID();
    const shareholderRoleId = randomUUID();
    const supportRoleId = randomUUID();
    const merchantRoleId = randomUUID();
    const mfaMaterial = testMfaMaterial();
    const adminUser = await pool.query<{ id: number }>(`
      INSERT INTO console_user (
        id, login_name, display_name, subject_type, password_hash, status, mfa_status,
        mfa_secret_ciphertext, mfa_secret_iv, mfa_secret_tag, mfa_encryption_key_id, mfa_enabled_at
      ) VALUES (
        DEFAULT, 'identity_admin', 'Identity administrator', 'platform', $1, 'active', 'enabled',
        $2, $3, $4, $5, now()
      )
      RETURNING id
    `, [
      await hashConsolePassword(adminPassword),
      mfaMaterial.ciphertext,
      mfaMaterial.initializationVector,
      mfaMaterial.authenticationTag,
      testMfaKeyId,
    ]);
    adminUserId = String(adminUser.rows[0]!.id);
    await pool.query(`
      INSERT INTO role (id, code, display_name, subject_type) VALUES
        ($1, 'platform.identity_admin', 'Identity administrator', 'platform'),
        ($2, 'platform.shareholder', 'Shareholder read-only', 'platform'),
        ($3, 'platform.customer_support', 'Customer support', 'platform'),
        ($4, 'merchant.reader', 'Merchant reader', 'merchant')
    `, [adminRoleId, shareholderRoleId, supportRoleId, merchantRoleId]);
    await pool.query(`
      INSERT INTO permission (code, display_name) VALUES
        ('security:role:read', 'Read platform roles'),
        ('security:user:read', 'Read platform users'),
        ('security:user:write', 'Manage platform users')
    `);
    await pool.query('INSERT INTO user_role (user_id, role_id) VALUES ($1, $2)', [adminUserId, adminRoleId]);
    await pool.query(`
      INSERT INTO role_permission (role_id, permission_code) VALUES
        ($1, 'security:role:read'),
        ($1, 'security:user:read'),
        ($1, 'security:user:write')
    `, [adminRoleId]);

    process.env.NODE_ENV = 'test';
    process.env.APP_MODE = 'manage';
    process.env.METRICS_TOKEN = 'console-identity-test-metrics-token-that-is-long-enough';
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

  it('uses only same-subject roles, preserves shareholder read-only assignment, and audits user/password changes', async () => {
    const adminLogin = await login('identity_admin', adminPassword);
    expect(adminLogin.statusCode).toBe(201);
    const accessToken = adminLogin.json().accessToken as string;
    const headers = { authorization: `Bearer ${accessToken}` };

    const roles = await app.inject({ method: 'GET', url: '/api/v1/manage/security/roles', headers });
    expect(roles.statusCode).toBe(200);
    expect(roles.json().items).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'platform.shareholder', permissionCodes: [] }),
      expect.objectContaining({ code: 'platform.customer_support' }),
    ]));

    const weakPassword = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/security/users',
      headers,
      payload: {
        displayName: 'Weak password user',
        loginName: 'weak_password_user',
        password: 'alllowercasepassword1',
        roleCodes: ['platform.customer_support'],
      },
    });
    expect(weakPassword.statusCode).toBe(400);
    expect(weakPassword.json().error.code).toBe('CONSOLE_PASSWORD_POLICY_VIOLATION');

    const incompatibleShareholderRoles = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/security/users',
      headers,
      payload: {
        displayName: 'Invalid shareholder combination',
        loginName: 'invalid_shareholder',
        password: 'ShareholderPassword8',
        roleCodes: ['platform.shareholder', 'platform.customer_support'],
      },
    });
    expect(incompatibleShareholderRoles.statusCode).toBe(400);
    expect(incompatibleShareholderRoles.json().error.code).toBe('CONSOLE_SHAREHOLDER_ROLE_MUST_BE_READ_ONLY');

    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/security/users',
      headers,
      payload: {
        displayName: 'Shareholder user',
        loginName: 'shareholder_user',
        password: 'ShareholderPassword8',
        roleCodes: ['platform.shareholder'],
      },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({
      displayName: 'Shareholder user',
      loginName: 'shareholder_user',
      mfaRequired: true,
      mfaStatus: 'disabled',
      roleCodes: ['platform.shareholder'],
      status: 'active',
    });
    const shareholderUserId = created.json().id as string;
    expect(shareholderUserId).toMatch(/^[1-9]\d*$/);

    const unboundLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/auth/login',
      payload: {
        loginName: 'shareholder_user',
        password: 'ShareholderPassword8',
        subjectType: 'platform',
      },
    });
    expect(unboundLogin.statusCode).toBe(201);
    expect(unboundLogin.json().securityNotices).toEqual([
      { code: 'CONSOLE_MFA_ENROLLMENT_REQUIRED' },
    ]);

    const users = await app.inject({ method: 'GET', url: '/api/v1/manage/security/users', headers });
    expect(users.statusCode).toBe(200);
    expect(users.json().items).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: shareholderUserId, roleCodes: ['platform.shareholder'] }),
    ]));

    const selfUpdate = await app.inject({
      method: 'PATCH',
      url: `/api/v1/manage/security/users/${adminUserId}`,
      headers,
      payload: {
        displayName: 'Changed administrator',
        roleCodes: ['platform.identity_admin'],
        status: 'active',
      },
    });
    expect(selfUpdate.statusCode).toBe(409);
    expect(selfUpdate.json().error.code).toBe('CONSOLE_SELF_ROLE_OR_STATUS_CHANGE_FORBIDDEN');

    const updated = await app.inject({
      method: 'PATCH',
      url: `/api/v1/manage/security/users/${shareholderUserId}`,
      headers,
      payload: {
        displayName: 'Support user',
        roleCodes: ['platform.customer_support'],
        status: 'active',
      },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({
      displayName: 'Support user',
      roleCodes: ['platform.customer_support'],
    });

    const invalidSubjectRole = await pool.query(`
      INSERT INTO user_role (user_id, role_id)
      SELECT $1::integer, id FROM role WHERE code = 'merchant.reader'
    `, [shareholderUserId]).catch((error: { code?: string }) => error);
    expect(invalidSubjectRole).toMatchObject({ code: '23514' });

    const passwordReset = await app.inject({
      method: 'POST',
      url: `/api/v1/manage/security/users/${shareholderUserId}/password/reset`,
      headers,
      payload: { newPassword: 'TargetResetPassword8', reason: 'Verified operator password reset request.' },
    });
    expect(passwordReset.statusCode).toBe(201);
    expect(passwordReset.json()).toEqual({ status: 'ok' });

    const ownPasswordChange = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/security/password/change',
      headers,
      payload: { currentPassword: adminPassword, newPassword: 'IdentityChangedPassword8' },
    });
    expect(ownPasswordChange.statusCode).toBe(201);
    expect(ownPasswordChange.json()).toEqual({ status: 'ok' });

    const oldPasswordLogin = await login('identity_admin', adminPassword);
    expect(oldPasswordLogin.statusCode).toBe(401);
    const newPasswordLogin = await login('identity_admin', 'IdentityChangedPassword8');
    expect(newPasswordLogin.statusCode).toBe(201);

    const passwordHashes = await pool.query<{ login_name: string; password_hash: string }>(`
      SELECT login_name, password_hash
      FROM console_user
      WHERE login_name IN ('identity_admin', 'shareholder_user')
      ORDER BY login_name
    `);
    for (const row of passwordHashes.rows) {
      expect(row.password_hash).not.toContain('Password');
    }
    const auditActions = await pool.query<{ action: string }>(`
      SELECT action
      FROM audit_event
      WHERE action IN ('console.platform_user_created', 'console.platform_user_updated', 'console.password_changed', 'console.password_reset')
      ORDER BY occurred_at ASC, audit_sequence ASC
    `);
    expect(auditActions.rows.map((row) => row.action)).toEqual([
      'console.platform_user_created',
      'console.platform_user_updated',
      'console.password_reset',
      'console.password_changed',
    ]);
  });
});
