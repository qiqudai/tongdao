import 'dotenv/config';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHash, randomUUID } from 'node:crypto';
import { Pool } from 'pg';

import { createApplication } from '../src/app.factory';
import { hashConsolePassword } from '../src/console-access/console-password';
import { generateTotpCode } from '../src/console-access/console-totp';
import { migrateDatabase } from '../scripts/migrate';

const consoleDatabaseUrl = process.env.CONSOLE_TEST_DATABASE_URL;
if (!consoleDatabaseUrl) {
  throw new Error('CONSOLE_TEST_DATABASE_URL is required. Console authentication tests require real PostgreSQL persistence.');
}

function expectLocalTestDatabase(databaseUrl: string): void {
  const parsed = new URL(databaseUrl);
  if (!['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname) || !parsed.pathname.endsWith('_test')) {
    throw new Error('CONSOLE_TEST_DATABASE_URL must target a local database whose name ends in _test.');
  }
}

expectLocalTestDatabase(consoleDatabaseUrl);

describe('operations-console persistent authentication', () => {
  const pool = new Pool({ connectionString: consoleDatabaseUrl, max: 2 });
  const password = 'console-auth-integration-password';
  let app: Awaited<ReturnType<typeof createApplication>>;
  let userId: string;
  let roleId: string;

  beforeEach(async () => {
    await migrateDatabase(consoleDatabaseUrl);
    await pool.query(`
      TRUNCATE console_session, audit_event, role_permission, user_role, permission, role, console_user
      RESTART IDENTITY CASCADE
    `);
    roleId = randomUUID();
    const user = await pool.query<{ id: number }>(
      `INSERT INTO console_user (login_name, subject_type, password_hash, status)
       VALUES ('ops_admin', 'platform', $1, 'active')
       RETURNING id`,
      [await hashConsolePassword(password)],
    );
    userId = String(user.rows[0]!.id);
    await pool.query(
      `INSERT INTO role (id, code, display_name, subject_type)
       VALUES ($1, 'platform.ops_admin', 'Operations administrator', 'platform')`,
      [roleId],
    );
    await pool.query(
      `INSERT INTO permission (code, display_name) VALUES ('product:configure', 'Configure merchant products')`,
    );
    await pool.query('INSERT INTO user_role (user_id, role_id) VALUES ($1, $2)', [userId, roleId]);
    await pool.query(
      `INSERT INTO role_permission (role_id, permission_code) VALUES ($1, 'product:configure')`,
      [roleId],
    );
    await pool.query(`
      INSERT INTO console_security_policy (
        policy_key, password_expiry_reminder_days, max_concurrent_sessions,
        require_mfa_for_network_allowlist, require_mfa_for_security_operations,
        require_mfa_for_session_revocation, updated_by_user_id, updated_at
      ) VALUES ('default', 90, 0, true, true, true, NULL, now())
      ON CONFLICT (policy_key) DO UPDATE
      SET password_expiry_reminder_days = EXCLUDED.password_expiry_reminder_days,
          max_concurrent_sessions = EXCLUDED.max_concurrent_sessions,
          require_mfa_for_network_allowlist = EXCLUDED.require_mfa_for_network_allowlist,
          require_mfa_for_security_operations = EXCLUDED.require_mfa_for_security_operations,
          require_mfa_for_session_revocation = EXCLUDED.require_mfa_for_session_revocation,
          updated_by_user_id = NULL,
          updated_at = now()
    `);

    process.env.NODE_ENV = 'test';
    process.env.APP_MODE = 'manage';
    process.env.METRICS_TOKEN = 'console-auth-test-metrics-token-that-is-long-enough';
    process.env.CONSOLE_MFA_ENCRYPTION_KEYS_JSON = JSON.stringify({
      'test-mfa-v1': Buffer.alloc(32, 7).toString('base64url'),
    });
    process.env.CONSOLE_MFA_ACTIVE_KEY_ID = 'test-mfa-v1';
    app = await createApplication(false, 'manage');
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    delete process.env.APP_MODE;
    delete process.env.CONSOLE_MFA_ENCRYPTION_KEYS_JSON;
    delete process.env.CONSOLE_MFA_ACTIVE_KEY_ID;
  });

  it('issues a durable token, exposes only server-derived permissions, and revokes the session on logout', async () => {
    const login = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/auth/login',
      payload: { loginName: 'ops_admin', password, subjectType: 'platform' },
    });

    expect(login.statusCode).toBe(201);
    const loginBody = login.json();
    expect(loginBody).toMatchObject({
      accessToken: expect.stringMatching(/^[A-Za-z0-9_-]{32,}$/),
      principal: {
        userId,
        loginName: 'ops_admin',
        subjectType: 'platform',
        permissionCodes: ['product:configure'],
      },
    });
    const accessToken = loginBody.accessToken as string;
    const session = await pool.query<{ token_hash: string }>('SELECT token_hash FROM console_session');
    expect(session.rows).toHaveLength(1);
    expect(session.rows[0]?.token_hash).not.toBe(accessToken);

    const me = await app.inject({
      method: 'GET',
      url: '/api/v1/manage/auth/me',
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({
      userId,
      mfaStatus: 'disabled',
      permissionCodes: ['product:configure'],
    });

    const logout = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/auth/logout',
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(logout.statusCode).toBe(201);
    expect(logout.json()).toEqual({ status: 'ok' });

    const revoked = await app.inject({
      method: 'GET',
      url: '/api/v1/manage/auth/me',
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(revoked.statusCode).toBe(401);
    expect(revoked.json().error.code).toBe('CONSOLE_ACCESS_TOKEN_INVALID');
  });

  it('does not reveal whether a login name exists when credentials are wrong', async () => {
    const wrongPassword = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/auth/login',
      payload: { loginName: 'ops_admin', password: 'wrong-console-auth-password', subjectType: 'platform' },
    });
    const missingUser = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/auth/login',
      payload: { loginName: 'unknown_user', password, subjectType: 'platform' },
    });

    for (const response of [wrongPassword, missingUser]) {
      expect(response.statusCode).toBe(401);
      expect(response.json().error.code).toBe('CONSOLE_CREDENTIALS_INVALID');
    }
  });

  it('rejects a non-platform subject at the operations portal boundary', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/auth/login',
      payload: { loginName: 'ops_admin', password, subjectType: 'merchant' },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('INVALID_CONSOLE_LOGIN_REQUEST');
  });

  it('refuses to issue a session for an MFA-bound account until a real MFA verifier is available', async () => {
    await pool.query(
      `UPDATE console_user SET mfa_secret_ref = 'vault://console/mfa/ops_admin' WHERE id = $1`,
      [userId],
    );

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/auth/login',
      payload: { loginName: 'ops_admin', password, subjectType: 'platform' },
    });
    const sessions = await pool.query<{ count: string }>('SELECT count(*) FROM console_session');

    expect(response.statusCode).toBe(428);
    expect(response.json().error.code).toBe('CONSOLE_MFA_REQUIRED');
    expect(sessions.rows[0]?.count).toBe('0');
  });

  it('enrolls encrypted TOTP material, requires it for the next login, and audits activation', async () => {
    const initialLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/auth/login',
      payload: { loginName: 'ops_admin', password, subjectType: 'platform' },
    });
    expect(initialLogin.statusCode).toBe(201);
    const initialToken = initialLogin.json().accessToken as string;

    const enrollment = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/auth/mfa/enroll',
      headers: { authorization: `Bearer ${initialToken}` },
      payload: { password },
    });
    expect(enrollment.statusCode).toBe(201);
    const enrollmentBody = enrollment.json() as { secret: string; otpAuthUri: string; issuer: string; accountName: string };
    expect(enrollmentBody).toMatchObject({
      secret: expect.stringMatching(/^[A-Z2-7]{32}$/),
      otpAuthUri: expect.stringContaining('otpauth://totp/'),
      accountName: 'ops_admin',
    });
    const mfaRow = await pool.query<{
      mfa_status: string; mfa_secret_ciphertext: Buffer; mfa_secret_iv: Buffer; mfa_secret_tag: Buffer; mfa_encryption_key_id: string;
    }>(`SELECT mfa_status, mfa_secret_ciphertext, mfa_secret_iv, mfa_secret_tag, mfa_encryption_key_id
        FROM console_user WHERE id = $1`, [userId]);
    expect(mfaRow.rows[0]).toMatchObject({
      mfa_status: 'enrollment_pending',
      mfa_secret_iv: expect.any(Buffer),
      mfa_secret_tag: expect.any(Buffer),
      mfa_encryption_key_id: 'test-mfa-v1',
    });
    expect(mfaRow.rows[0]?.mfa_secret_ciphertext.equals(Buffer.from(enrollmentBody.secret))).toBe(false);

    const confirmation = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/auth/mfa/confirm',
      headers: { authorization: `Bearer ${initialToken}` },
      payload: { code: generateTotpCode(enrollmentBody.secret) },
    });
    expect(confirmation.statusCode).toBe(201);
    expect(confirmation.json()).toEqual({ status: 'ok' });
    const activated = await pool.query<{ mfa_status: string; mfa_enabled_at: Date | null }>(
      'SELECT mfa_status, mfa_enabled_at FROM console_user WHERE id = $1', [userId],
    );
    expect(activated.rows[0]).toMatchObject({ mfa_status: 'enabled', mfa_enabled_at: expect.any(Date) });

    const mfaStatus = await app.inject({
      method: 'GET',
      url: '/api/v1/manage/auth/me',
      headers: { authorization: `Bearer ${initialToken}` },
    });
    expect(mfaStatus.statusCode).toBe(200);
    expect(mfaStatus.json()).toMatchObject({ mfaStatus: 'enabled' });

    const assertion = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/auth/mfa/verify',
      headers: { authorization: `Bearer ${initialToken}` },
      payload: { code: generateTotpCode(enrollmentBody.secret) },
    });
    expect(assertion.statusCode).toBe(201);
    const assertedSession = await pool.query<{ mfa_verified_at: Date | null }>(
      'SELECT mfa_verified_at FROM console_session WHERE user_id = $1 AND revoked_at IS NULL ORDER BY expires_at ASC LIMIT 1',
      [userId],
    );
    expect(assertedSession.rows[0]?.mfa_verified_at).toBeInstanceOf(Date);

    const currentCode = generateTotpCode(enrollmentBody.secret);
    const invalidAssertion = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/auth/mfa/verify',
      headers: { authorization: `Bearer ${initialToken}` },
      payload: { code: currentCode === '000000' ? '999999' : '000000' },
    });
    expect(invalidAssertion.statusCode).toBe(400);
    expect(invalidAssertion.json().error.code).toBe('CONSOLE_MFA_INVALID');
    const stillAuthenticated = await app.inject({
      method: 'GET',
      url: '/api/v1/manage/auth/me',
      headers: { authorization: `Bearer ${initialToken}` },
    });
    expect(stillAuthenticated.statusCode).toBe(200);

    const missingCodeLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/auth/login',
      payload: { loginName: 'ops_admin', password, subjectType: 'platform' },
    });
    expect(missingCodeLogin.statusCode).toBe(428);
    expect(missingCodeLogin.json().error.code).toBe('CONSOLE_MFA_REQUIRED');
    const invalidCodeLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/auth/login',
      payload: { loginName: 'ops_admin', password, subjectType: 'platform', mfaCode: '000000' },
    });
    expect(invalidCodeLogin.statusCode).toBe(401);
    expect(invalidCodeLogin.json().error.code).toBe('CONSOLE_MFA_INVALID');
    const validCodeLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/auth/login',
      payload: { loginName: 'ops_admin', password, subjectType: 'platform', mfaCode: generateTotpCode(enrollmentBody.secret) },
    });
    expect(validCodeLogin.statusCode).toBe(201);
    const auditActions = await pool.query<{ action: string }>(
      `SELECT action FROM audit_event WHERE actor_user_id = $1 AND action LIKE 'console.mfa_%' ORDER BY audit_sequence ASC`,
      [userId],
    );
    expect(auditActions.rows.map((row) => row.action)).toEqual([
      'console.mfa_enrollment_started',
      'console.mfa_enabled',
      'console.mfa_asserted',
    ]);
  });

  it('returns password-expiry and unfamiliar-source notices from persisted policy and prior sessions', async () => {
    await pool.query(`
      UPDATE console_security_policy
      SET password_expiry_reminder_days = 30, max_concurrent_sessions = 0
      WHERE policy_key = 'default'
    `);
    await pool.query(`
      UPDATE console_user
      SET password_changed_at = now() - interval '31 days'
      WHERE id = $1
    `, [userId]);

    const firstLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/auth/login',
      payload: { loginName: 'ops_admin', password, subjectType: 'platform' },
      remoteAddress: '198.51.100.10',
    });
    expect(firstLogin.statusCode).toBe(201);
    expect(firstLogin.json().securityNotices).toEqual(expect.arrayContaining([
      { code: 'CONSOLE_MFA_ENROLLMENT_REQUIRED' },
      expect.objectContaining({
        code: 'CONSOLE_PASSWORD_EXPIRY_REMINDER',
        expiresAt: expect.any(String),
      }),
    ]));

    const unfamiliarLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/auth/login',
      payload: { loginName: 'ops_admin', password, subjectType: 'platform' },
      remoteAddress: '198.51.100.11',
    });
    expect(unfamiliarLogin.statusCode).toBe(201);
    expect(unfamiliarLogin.json().securityNotices).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'CONSOLE_PASSWORD_EXPIRY_REMINDER', expiresAt: expect.any(String) }),
      { code: 'CONSOLE_UNFAMILIAR_SOURCE_IP' },
    ]));
    const sourceIps = await pool.query<{ source_ip: string }>(`
      SELECT source_ip::text FROM console_session WHERE user_id = $1 ORDER BY issued_at ASC
    `, [userId]);
    expect(sourceIps.rows.map((row) => row.source_ip)).toEqual(['198.51.100.10/32', '198.51.100.11/32']);
  });

  it('locks a first-login account to MFA enrollment, then lets a recently verified security operator reset another account MFA', async () => {
    const initialLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/auth/login',
      payload: { loginName: 'ops_admin', password, subjectType: 'platform' },
    });
    expect(initialLogin.statusCode).toBe(201);
    expect(initialLogin.json()).toMatchObject({
      securityNotices: [{ code: 'CONSOLE_MFA_ENROLLMENT_REQUIRED' }],
    });
    const accessToken = initialLogin.json().accessToken as string;

    const blockedBusinessRequest = await app.inject({
      method: 'GET',
      url: '/api/v1/manage/merchants',
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(blockedBusinessRequest.statusCode).toBe(428);
    expect(blockedBusinessRequest.json().error.code).toBe('CONSOLE_MFA_ENROLLMENT_REQUIRED');

    const enrollment = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/auth/mfa/enroll',
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { password },
    });
    expect(enrollment.statusCode).toBe(201);
    const secret = (enrollment.json() as { secret: string }).secret;
    const confirmation = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/auth/mfa/confirm',
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { code: generateTotpCode(secret) },
    });
    expect(confirmation.statusCode).toBe(201);
    const assertion = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/auth/mfa/verify',
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { code: generateTotpCode(secret) },
    });
    expect(assertion.statusCode).toBe(201);

    await pool.query(`
      INSERT INTO permission (code, display_name) VALUES
        ('security:mfa:reset', 'Reset console MFA'),
        ('security:policy:read', 'Read console security policy'),
        ('security:policy:write', 'Update console security policy')
    `);
    await pool.query(`
      INSERT INTO role_permission (role_id, permission_code) VALUES
        ($1, 'security:mfa:reset'),
        ($1, 'security:policy:read'),
        ($1, 'security:policy:write')
    `, [roleId]);

    const policy = await app.inject({
      method: 'GET',
      url: '/api/v1/manage/security/policy',
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(policy.statusCode).toBe(200);
    expect(policy.json()).toEqual({
      maxConcurrentSessions: 0,
      passwordExpiryReminderDays: 90,
      requireMfaForNetworkAllowlist: true,
      requireMfaForSecurityOperations: true,
      requireMfaForSessionRevocation: true,
    });

    const changedPolicy = await app.inject({
      method: 'PUT',
      url: '/api/v1/manage/security/policy',
      headers: { authorization: `Bearer ${accessToken}` },
      payload: {
        maxConcurrentSessions: 1,
        passwordExpiryReminderDays: 30,
        requireMfaForNetworkAllowlist: false,
        requireMfaForSecurityOperations: false,
        requireMfaForSessionRevocation: false,
      },
    });
    expect(changedPolicy.statusCode).toBe(200);
    expect(changedPolicy.json()).toEqual({
      maxConcurrentSessions: 1,
      passwordExpiryReminderDays: 30,
      requireMfaForNetworkAllowlist: false,
      requireMfaForSecurityOperations: false,
      requireMfaForSessionRevocation: false,
    });

    const targetUser = await pool.query<{ id: number }>(`
      INSERT INTO console_user (
        login_name, subject_type, password_hash, mfa_secret_ref, status
      ) VALUES ('mfa_reset_target', 'platform', $1, 'vault://console/mfa/mfa-reset-target', 'active')
      RETURNING id
    `, [await hashConsolePassword(password)]);
    const targetUserId = String(targetUser.rows[0]!.id);
    await pool.query(
      'UPDATE console_session SET mfa_verified_at = NULL WHERE token_hash = $1',
      [createHash('sha256').update(accessToken).digest('hex')],
    );

    const invalidTarget = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/security/users/00000000-0000-0000-0000-000000000000/mfa/reset',
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { reason: 'Administrator verified the user lost their MFA device.' },
    });
    expect(invalidTarget.statusCode).toBe(400);
    expect(invalidTarget.json().error.code).toBe('INVALID_CONSOLE_USER_ID');

    const reset = await app.inject({
      method: 'POST',
      url: `/api/v1/manage/security/users/${targetUserId}/mfa/reset`,
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { reason: 'Administrator verified the user lost their MFA device.' },
    });
    expect(reset.statusCode).toBe(201);
    expect(reset.json()).toEqual({ mfaStatus: 'disabled', targetUserId });
    const target = await pool.query<{
      mfa_required: boolean; mfa_secret_ref: string | null; mfa_status: string;
    }>('SELECT mfa_required, mfa_secret_ref, mfa_status FROM console_user WHERE id = $1', [targetUserId]);
    expect(target.rows).toEqual([{ mfa_required: true, mfa_secret_ref: null, mfa_status: 'disabled' }]);
    const resetAudit = await pool.query<{ action: string; actor_user_id: number; resource_id: string }>(`
      SELECT action, actor_user_id, resource_id
      FROM audit_event
      WHERE action = 'console.mfa_reset'
    `);
    expect(resetAudit.rows).toEqual([{ action: 'console.mfa_reset', actor_user_id: Number(userId), resource_id: targetUserId }]);

    await pool.query(
      'UPDATE console_session SET mfa_verified_at = now() WHERE token_hash = $1',
      [createHash('sha256').update(accessToken).digest('hex')],
    );

    const restoredPolicy = await app.inject({
      method: 'PUT',
      url: '/api/v1/manage/security/policy',
      headers: { authorization: `Bearer ${accessToken}` },
      payload: {
        maxConcurrentSessions: 0,
        passwordExpiryReminderDays: 90,
        requireMfaForNetworkAllowlist: true,
        requireMfaForSecurityOperations: true,
        requireMfaForSessionRevocation: true,
      },
    });
    expect(restoredPolicy.statusCode).toBe(200);
  });
});
