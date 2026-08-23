import 'dotenv/config';

import { createHash, randomUUID } from 'node:crypto';
import { afterEach, afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Pool } from 'pg';

import { MerchantAccessService } from '../src/access/merchant-access.service';
import { createApplication } from '../src/app.factory';
import { hashConsolePassword } from '../src/console-access/console-password';
import { migrateDatabase } from '../scripts/migrate';
import { clearTestConsoleMfa, configureTestConsoleMfa, testMfaCode, testMfaKeyId, testMfaMaterial } from './console-mfa.fixture';

const consoleDatabaseUrl = process.env.CONSOLE_TEST_DATABASE_URL;
const originalTestDatabaseUrl = process.env.TEST_DATABASE_URL;
if (!consoleDatabaseUrl) {
  throw new Error('CONSOLE_TEST_DATABASE_URL is required. Merchant-onboarding tests require real PostgreSQL persistence.');
}

function expectLocalTestDatabase(databaseUrl: string): void {
  const parsed = new URL(databaseUrl);
  if (!['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname) || !parsed.pathname.endsWith('_test')) {
    throw new Error('CONSOLE_TEST_DATABASE_URL must target a local database whose name ends in _test.');
  }
}

expectLocalTestDatabase(consoleDatabaseUrl);

interface LoginResult {
  accessToken: string;
}

describe('merchant onboarding and recoverable credential management', () => {
  const pool = new Pool({ connectionString: consoleDatabaseUrl, max: 4 });
  const password = 'MerchantOnboardingOperator9';
  let app: Awaited<ReturnType<typeof createApplication>>;
  let operationsUserId: number;

  async function login(loginName: string): Promise<LoginResult> {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/auth/login',
      payload: { loginName, password, subjectType: 'platform', mfaCode: testMfaCode() },
    });
    expect(response.statusCode).toBe(201);
    const result = response.json() as LoginResult;
    await pool.query(
      'UPDATE console_session SET mfa_verified_at = NULL WHERE token_hash = $1',
      [createHash('sha256').update(result.accessToken).digest('hex')],
    );
    return result;
  }

  async function assertRecentMfa(accessToken: string): Promise<void> {
    await pool.query(
      'UPDATE console_session SET mfa_verified_at = now() WHERE token_hash = $1',
      [createHash('sha256').update(accessToken).digest('hex')],
    );
  }

  beforeAll(async () => {
    // Migration 053 deliberately rejects populated UUID identity data. This is
    // the dedicated local _test database, so reset only the identity roots and
    // their dependent test records before applying the real migrations.
    await pool.query('TRUNCATE merchant, agent, console_user RESTART IDENTITY CASCADE');
    await migrateDatabase(consoleDatabaseUrl);
  });

  beforeEach(async () => {
    await pool.query(`
      TRUNCATE archive_manifest, outbox_event, order_event, payment_order_registry,
        payment_order, merchant_product_pricing_version, merchant_product, product,
        console_session, audit_event, role_permission, user_role, permission, role,
        merchant_app, console_user, merchant, agent RESTART IDENTITY CASCADE
    `);
    const superRoleId = randomUUID();
    const operationsRoleId = randomUUID();
    const readerRoleId = randomUUID();
    const merchantOwnerRoleId = randomUUID();
    const mfaMaterial = testMfaMaterial();
    const passwordHash = await hashConsolePassword(password);

    const platformUsers = await pool.query<{ id: number; login_name: string }>(`
      INSERT INTO console_user (
        login_name, display_name, subject_type, password_hash, status, mfa_status,
        mfa_secret_ciphertext, mfa_secret_iv, mfa_secret_tag, mfa_encryption_key_id, mfa_enabled_at
      ) VALUES
        ('merchant_super', 'Merchant super administrator', 'platform', $1, 'active', 'enabled', $2, $3, $4, $5, now()),
        ('merchant_operations', 'Merchant operations', 'platform', $1, 'active', 'enabled', $2, $3, $4, $5, now()),
        ('merchant_reader', 'Merchant reader', 'platform', $1, 'active', 'enabled', $2, $3, $4, $5, now())
      RETURNING id, login_name
    `, [
      passwordHash,
      mfaMaterial.ciphertext,
      mfaMaterial.initializationVector,
      mfaMaterial.authenticationTag,
      testMfaKeyId,
    ]);
    const platformUserIdByLogin = new Map(platformUsers.rows.map((row) => [row.login_name, row.id]));
    const superUserId = platformUserIdByLogin.get('merchant_super');
    operationsUserId = platformUserIdByLogin.get('merchant_operations') ?? 0;
    const readerUserId = platformUserIdByLogin.get('merchant_reader');
    if (!superUserId || !operationsUserId || !readerUserId) {
      throw new Error('Merchant onboarding test fixture did not create all platform users.');
    }
    await pool.query(`
      INSERT INTO role (id, code, display_name, subject_type) VALUES
        ($1, 'platform.merchant_super', 'Merchant super administrator', 'platform'),
        ($2, 'platform.merchant_operations', 'Merchant operations', 'platform'),
        ($3, 'platform.merchant_reader', 'Merchant reader', 'platform'),
        ($4, 'merchant.owner', 'Merchant owner', 'merchant')
    `, [superRoleId, operationsRoleId, readerRoleId, merchantOwnerRoleId]);
    await pool.query(`
      INSERT INTO permission (code, display_name) VALUES
        ('merchant:read', 'Read merchant directory'),
        ('merchant:write', 'Onboard merchant'),
        ('merchant:credential:read', 'Reveal merchant credentials'),
        ('merchant:credential:rotate', 'Rotate merchant credentials'),
        ('merchant:application:read', 'Read own applications'),
        ('merchant:product:read', 'Read own products'),
        ('merchant:order:read', 'Read own orders'),
        ('merchant:payout:read', 'Read own payouts'),
        ('merchant:payout:write', 'Write own payouts')
    `);
    await pool.query(`
      INSERT INTO user_role (user_id, role_id) VALUES
        ($1, $4), ($2, $5), ($3, $6)
    `, [superUserId, operationsUserId, readerUserId, superRoleId, operationsRoleId, readerRoleId]);
    await pool.query(`
      INSERT INTO role_permission (role_id, permission_code) VALUES
        ($1, 'merchant:read'),
        ($1, 'merchant:write'),
        ($1, 'merchant:credential:read'),
        ($1, 'merchant:credential:rotate'),
        ($2, 'merchant:read'),
        ($2, 'merchant:write'),
        ($3, 'merchant:read'),
        ($4, 'merchant:application:read'),
        ($4, 'merchant:product:read'),
        ($4, 'merchant:order:read'),
        ($4, 'merchant:payout:read'),
        ($4, 'merchant:payout:write')
    `, [superRoleId, operationsRoleId, readerRoleId, merchantOwnerRoleId]);

    process.env.NODE_ENV = 'test';
    process.env.APP_MODE = 'all';
    process.env.METRICS_TOKEN = 'merchant-onboarding-test-metrics-token-that-is-long-enough';
    process.env.CONSOLE_CREDENTIAL_ENCRYPTION_KEYS_JSON = JSON.stringify({
      'merchant-onboarding-credential-v1': Buffer.alloc(32, 11).toString('base64url'),
    });
    process.env.CONSOLE_CREDENTIAL_ACTIVE_KEY_ID = 'merchant-onboarding-credential-v1';
    process.env.MERCHANT_API_KEYS_JSON = JSON.stringify([{
      merchantId: 'merchant-onboarding-environment-fixture',
      apiKey: 'merchant-onboarding-environment-fixture-key-that-is-long-enough',
    }]);
    process.env.TEST_DATABASE_URL = consoleDatabaseUrl;
    configureTestConsoleMfa();
    app = await createApplication(false, 'all');
    await app.init();
  });

  afterEach(async () => {
    await app?.close();
    delete process.env.APP_MODE;
    delete process.env.CONSOLE_CREDENTIAL_ENCRYPTION_KEYS_JSON;
    delete process.env.CONSOLE_CREDENTIAL_ACTIVE_KEY_ID;
    delete process.env.MERCHANT_API_KEYS_JSON;
    if (originalTestDatabaseUrl === undefined) delete process.env.TEST_DATABASE_URL;
    else process.env.TEST_DATABASE_URL = originalTestDatabaseUrl;
    clearTestConsoleMfa();
  });

  afterAll(async () => {
    await pool.end();
  });

  it('creates a real merchant identity, limits credential access to super administrators, and atomically invalidates old keys on rotation', async () => {
    const superAdmin = await login('merchant_super');
    const operations = await login('merchant_operations');
    const reader = await login('merchant_reader');
    const headers = (token: string) => ({ authorization: `Bearer ${token}` });
    const onboardingInput = {
      displayName: 'Onboarded merchant',
      loginName: 'onboarded_merchant_admin',
      password: 'OnboardedMerchantPassword9',
    };

    const readerDenied = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/merchants',
      headers: headers(reader.accessToken),
      payload: onboardingInput,
    });
    expect(readerDenied.statusCode).toBe(403);
    expect(readerDenied.json().error.code).toBe('CONSOLE_PERMISSION_DENIED');

    const mfaRequired = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/merchants',
      headers: headers(operations.accessToken),
      payload: onboardingInput,
    });
    expect(mfaRequired.statusCode).toBe(428);
    expect(mfaRequired.json().error.code).toBe('CONSOLE_MFA_RECENT_ASSERTION_REQUIRED');

    await assertRecentMfa(operations.accessToken);
    const weakPassword = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/merchants',
      headers: headers(operations.accessToken),
      payload: { ...onboardingInput, loginName: 'weak_merchant_admin', password: 'onlylowercasepassword9' },
    });
    expect(weakPassword.statusCode).toBe(400);
    expect(weakPassword.json().error.code).toBe('CONSOLE_PASSWORD_POLICY_VIOLATION');

    const onboarded = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/merchants',
      headers: headers(operations.accessToken),
      payload: onboardingInput,
    });
    expect(onboarded.statusCode).toBe(201);
    const onboarding = onboarded.json() as {
      application: { appId: string; credentialVersion: number; id: string; signingKeyVersion: string; status: string };
      merchant: { id: string; merchantNo: string; status: string };
      primaryUser: { id: string; loginName: string; mfaRequired: boolean };
    };
    expect(onboarding).toMatchObject({
      application: { appId: expect.stringMatching(/^app_/), credentialVersion: 1, signingKeyVersion: 'md5-v1', status: 'active' },
      merchant: { id: expect.stringMatching(/^1\d{4}$/), merchantNo: expect.stringMatching(/^1\d{4}$/), status: 'active' },
      primaryUser: { loginName: onboardingInput.loginName, mfaRequired: true },
    });
    expect(onboarding.merchant.id).toBe(onboarding.merchant.merchantNo);
    expect(onboarding).not.toHaveProperty('apiKey');
    expect(onboarding).not.toHaveProperty('signing');
    expect(onboarding.application).not.toHaveProperty('apiKey');
    expect(onboarding.application).not.toHaveProperty('signingKey');

    const persisted = await pool.query<{
      api_key_ciphertext: Buffer;
      api_key_encryption_key_id: string;
      api_key_hash: string;
      credential_version: number;
      mfa_required: boolean;
      mfa_status: string;
      role_code: string;
    }>(`
      SELECT merchant_app.api_key_hash, merchant_app.api_key_ciphertext, merchant_app.api_key_encryption_key_id,
             merchant_app.credential_version, console_user.mfa_required, console_user.mfa_status, role.code AS role_code
      FROM merchant_app
      INNER JOIN console_user ON console_user.merchant_id = merchant_app.merchant_id
      INNER JOIN user_role ON user_role.user_id = console_user.id
      INNER JOIN role ON role.id = user_role.role_id
      WHERE merchant_app.id = $1::uuid AND console_user.id = $2::integer
    `, [onboarding.application.id, onboarding.primaryUser.id]);
    expect(persisted.rows).toEqual([expect.objectContaining({
      api_key_ciphertext: expect.any(Buffer),
      api_key_encryption_key_id: expect.any(String),
      api_key_hash: expect.stringMatching(/^[0-9a-f]{64}$/),
      credential_version: 1,
      mfa_required: true,
      mfa_status: 'disabled',
      role_code: 'merchant.owner',
    })]);

    const duplicateLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/merchants',
      headers: headers(operations.accessToken),
      payload: { ...onboardingInput, displayName: 'Must not create an orphan merchant' },
    });
    expect(duplicateLogin.statusCode).toBe(409);
    expect(duplicateLogin.json().error.code).toBe('CONSOLE_LOGIN_NAME_ALREADY_EXISTS');
    const onboardingCounts = await pool.query<{
      applications: string;
      merchantUsers: string;
      merchants: string;
    }>(`
      SELECT
        (SELECT count(*) FROM merchant) AS merchants,
        (SELECT count(*) FROM merchant_app) AS applications,
        (SELECT count(*) FROM console_user WHERE subject_type = 'merchant') AS merchant_users
    `);
    expect(onboardingCounts.rows).toEqual([{ applications: '1', merchant_users: '1', merchants: '1' }]);

    const merchantLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/merchant/auth/login',
      payload: { loginName: onboardingInput.loginName, password: onboardingInput.password },
    });
    expect(merchantLogin.statusCode).toBe(201);
    expect(merchantLogin.json().securityNotices).toEqual([{ code: 'CONSOLE_MFA_ENROLLMENT_REQUIRED' }]);

    const operationsRevealDenied = await app.inject({
      method: 'POST',
      url: `/api/v1/manage/merchants/${onboarding.merchant.id}/apps/${onboarding.application.id}/credentials/reveal`,
      headers: headers(operations.accessToken),
    });
    expect(operationsRevealDenied.statusCode).toBe(403);

    const superMfaRequired = await app.inject({
      method: 'POST',
      url: `/api/v1/manage/merchants/${onboarding.merchant.id}/apps/${onboarding.application.id}/credentials/reveal`,
      headers: headers(superAdmin.accessToken),
    });
    expect(superMfaRequired.statusCode).toBe(428);

    await assertRecentMfa(superAdmin.accessToken);
    const revealed = await app.inject({
      method: 'POST',
      url: `/api/v1/manage/merchants/${onboarding.merchant.id}/apps/${onboarding.application.id}/credentials/reveal`,
      headers: headers(superAdmin.accessToken),
    });
    expect(revealed.statusCode).toBe(201);
    expect(revealed.headers['cache-control']).toContain('no-store');
    const firstCredentials = revealed.json() as { apiKey: string; signing: { algorithm: string; key: string; version: string } };
    expect(firstCredentials).toMatchObject({
      apiKey: expect.stringMatching(/^mch_live_/),
      signing: { algorithm: 'md5', key: expect.stringMatching(/^[0-9a-f]{64}$/), version: 'md5-v1' },
    });
    const merchantAccessService = app.get(MerchantAccessService);
    expect(await merchantAccessService.authenticate(firstCredentials.apiKey)).toEqual({
      merchantId: Number(onboarding.merchant.id),
      appId: onboarding.application.id,
    });

    const operationsRotateDenied = await app.inject({
      method: 'POST',
      url: `/api/v1/manage/merchants/${onboarding.merchant.id}/apps/${onboarding.application.id}/credentials/rotate`,
      headers: headers(operations.accessToken),
    });
    expect(operationsRotateDenied.statusCode).toBe(403);

    const rotated = await app.inject({
      method: 'POST',
      url: `/api/v1/manage/merchants/${onboarding.merchant.id}/apps/${onboarding.application.id}/credentials/rotate`,
      headers: headers(superAdmin.accessToken),
    });
    expect(rotated.statusCode).toBe(201);
    expect(rotated.json()).toMatchObject({ credentialVersion: 2, signingKeyVersion: 'md5-v2', status: 'active' });
    expect(rotated.json()).not.toHaveProperty('apiKey');
    expect(rotated.json()).not.toHaveProperty('signing');
    expect(await merchantAccessService.authenticate(firstCredentials.apiKey)).toBeUndefined();

    const revealedAfterRotation = await app.inject({
      method: 'POST',
      url: `/api/v1/manage/merchants/${onboarding.merchant.id}/apps/${onboarding.application.id}/credentials/reveal`,
      headers: headers(superAdmin.accessToken),
    });
    expect(revealedAfterRotation.statusCode).toBe(201);
    const secondCredentials = revealedAfterRotation.json() as { apiKey: string; signing: { key: string; version: string } };
    expect(secondCredentials.apiKey).not.toBe(firstCredentials.apiKey);
    expect(secondCredentials.signing.key).not.toBe(firstCredentials.signing.key);
    expect(secondCredentials.signing.version).toBe('md5-v2');
    expect(await merchantAccessService.authenticate(secondCredentials.apiKey)).toEqual({
      merchantId: Number(onboarding.merchant.id),
      appId: onboarding.application.id,
    });

    const credentialAudit = await pool.query<{ action: string; after_summary: unknown }>(`
      SELECT action, after_summary
      FROM audit_event
      WHERE resource_id = $1::text
        AND action LIKE 'merchant.app_credentials_%'
      ORDER BY audit_sequence ASC
    `, [onboarding.application.id]);
    expect(credentialAudit.rows.map((row) => row.action)).toEqual([
      'merchant.app_credentials_provisioned',
      'merchant.app_credentials_revealed',
      'merchant.app_credentials_rotated',
      'merchant.app_credentials_revealed',
    ]);
    const auditText = JSON.stringify(credentialAudit.rows);
    expect(auditText).not.toContain(firstCredentials.apiKey);
    expect(auditText).not.toContain(firstCredentials.signing.key);
    expect(auditText).not.toContain(secondCredentials.apiKey);
    expect(auditText).not.toContain(secondCredentials.signing.key);
  });

  it('allocates distinct five-digit 1xxxx merchant IDs for concurrent real onboarding requests', async () => {
    const operations = await login('merchant_operations');
    await assertRecentMfa(operations.accessToken);
    const headers = { authorization: `Bearer ${operations.accessToken}` };

    const responses = await Promise.all(Array.from({ length: 4 }, async (_value, index) => app.inject({
      method: 'POST',
      url: '/api/v1/manage/merchants',
      headers,
      payload: {
        displayName: `Concurrent merchant ${index + 1}`,
        loginName: `concurrent_merchant_${index + 1}`,
        password: 'ConcurrentMerchantPassword9',
      },
    })));

    for (const response of responses) expect(response.statusCode).toBe(201);
    const merchants = responses.map((response) => response.json() as {
      merchant: { id: string; merchantNo: string; status: string };
    }).map((result) => result.merchant);
    expect(new Set(merchants.map((merchant) => merchant.id)).size).toBe(merchants.length);
    for (const merchant of merchants) {
      expect(merchant.status).toBe('active');
      expect(merchant.id).toBe(merchant.merchantNo);
      expect(merchant.id).toMatch(/^1\d{4}$/);
      expect(Number(merchant.id)).toBeGreaterThanOrEqual(10_000);
      expect(Number(merchant.id)).toBeLessThanOrEqual(19_999);
    }

    const persisted = await pool.query<{ id: number; merchant_no: string }>(`
      SELECT id, merchant_no
      FROM merchant
      WHERE id = ANY($1::integer[])
      ORDER BY id ASC
    `, [merchants.map((merchant) => Number(merchant.id))]);
    expect(persisted.rows).toHaveLength(merchants.length);
    expect(persisted.rows.map((row) => String(row.id))).toEqual(persisted.rows.map((row) => row.merchant_no));
  });

  it('rejects merchant IDs outside the allocated 1xxxx or 1xxxxx range before catalog lookup', async () => {
    const operations = await login('merchant_operations');
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/manage/merchants/90000',
      headers: { authorization: `Bearer ${operations.accessToken}` },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('INVALID_MANAGE_MERCHANT_ID');
  });

  it('allows pending merchants to receive an active agent and corrected display name while keeping operational permissions closed', async () => {
    const operations = await login('merchant_operations');
    await assertRecentMfa(operations.accessToken);
    const headers = { authorization: `Bearer ${operations.accessToken}` };
    const onboarded = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/merchants',
      headers,
      payload: {
        displayName: 'Pending merchant',
        loginName: 'pending_merchant_admin',
        password: 'PendingMerchantPassword9',
      },
    });
    expect(onboarded.statusCode).toBe(201);
    const merchantId = (onboarded.json() as { merchant: { id: string } }).merchant.id;
    const activeAgent = await pool.query<{ id: number }>(`
      INSERT INTO agent (agent_no, display_name, status)
      VALUES ('agent-pending-test', 'Pending test agent', 'active')
      RETURNING id
    `);
    const pendingAgentId = activeAgent.rows[0]?.id;
    if (!pendingAgentId) throw new Error('Pending merchant test fixture did not create an active agent.');
    await pool.query("UPDATE merchant SET status = 'pending', payout_enabled = false WHERE id = $1::integer", [merchantId]);
    await pool.query(
      'UPDATE console_session SET mfa_verified_at = NULL WHERE token_hash = $1',
      [createHash('sha256').update(operations.accessToken).digest('hex')],
    );

    const configured = await app.inject({
      method: 'PATCH',
      url: `/api/v1/manage/merchants/${merchantId}`,
      headers,
      payload: {
        agentId: String(pendingAgentId),
        displayName: 'Pending merchant configured',
      },
    });

    expect(configured.statusCode).toBe(200);
    expect(configured.json()).toMatchObject({
      agentNo: 'agent-pending-test',
      displayName: 'Pending merchant configured',
      payoutEnabled: false,
      status: 'pending',
    });

    const operationalPermissionDenied = await app.inject({
      method: 'PATCH',
      url: `/api/v1/manage/merchants/${merchantId}`,
      headers,
      payload: { payoutEnabled: true },
    });
    expect(operationalPermissionDenied.statusCode).toBe(409);
    expect(operationalPermissionDenied.json().error.code).toBe('MANAGE_MERCHANT_STATUS_NOT_CONTROLLABLE');
  });

  it('rejects inactive agent assignment, audits a controlled update, and revokes merchant sessions on suspension', async () => {
    const operations = await login('merchant_operations');
    await assertRecentMfa(operations.accessToken);
    const headers = { authorization: `Bearer ${operations.accessToken}` };
    const onboarded = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/merchants',
      headers,
      payload: {
        displayName: 'Controlled merchant',
        loginName: 'controlled_merchant_admin',
        password: 'ControlledMerchantPassword9',
      },
    });
    expect(onboarded.statusCode).toBe(201);
    const onboarding = onboarded.json() as {
      merchant: { id: string };
      primaryUser: { loginName: string };
    };
    const agents = await pool.query<{ id: number; agent_no: string }>(`
      INSERT INTO agent (agent_no, display_name, status)
      VALUES
        ('agent-active-test', 'Active test agent', 'active'),
        ('agent-suspended-test', 'Suspended test agent', 'suspended')
      RETURNING id, agent_no
    `);
    const activeAgent = agents.rows.find((agent) => agent.agent_no === 'agent-active-test');
    const suspendedAgent = agents.rows.find((agent) => agent.agent_no === 'agent-suspended-test');
    if (!activeAgent || !suspendedAgent) throw new Error('Merchant update test fixture did not create both agent states.');

    const inactiveAgentAssignment = await app.inject({
      method: 'PATCH',
      url: `/api/v1/manage/merchants/${onboarding.merchant.id}`,
      headers,
      payload: { agentId: String(suspendedAgent.id) },
    });
    expect(inactiveAgentAssignment.statusCode).toBe(409);
    expect(inactiveAgentAssignment.json().error.code).toBe('MANAGE_MERCHANT_AGENT_NOT_ACTIVE');
    const unchanged = await pool.query<{ agent_id: number | null; status: string }>(
      'SELECT agent_id, status FROM merchant WHERE id = $1::integer',
      [onboarding.merchant.id],
    );
    expect(unchanged.rows).toEqual([{ agent_id: null, status: 'active' }]);

    const configured = await app.inject({
      method: 'PATCH',
      url: `/api/v1/manage/merchants/${onboarding.merchant.id}`,
      headers,
      payload: {
        agentId: String(activeAgent.id),
        displayName: 'Controlled merchant renamed',
        payoutEnabled: true,
      },
    });
    expect(configured.statusCode).toBe(200);
    expect(configured.json()).toMatchObject({
      agentNo: 'agent-active-test',
      displayName: 'Controlled merchant renamed',
      payoutEnabled: true,
      status: 'active',
    });

    const merchantLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/merchant/auth/login',
      payload: { loginName: onboarding.primaryUser.loginName, password: 'ControlledMerchantPassword9' },
    });
    expect(merchantLogin.statusCode).toBe(201);
    const merchantAccessToken = (merchantLogin.json() as { accessToken: string }).accessToken;

    const suspended = await app.inject({
      method: 'PATCH',
      url: `/api/v1/manage/merchants/${onboarding.merchant.id}`,
      headers,
      payload: { status: 'suspended' },
    });
    expect(suspended.statusCode).toBe(200);
    expect(suspended.json()).toMatchObject({ status: 'suspended' });
    const merchantSession = await pool.query<{ revoked_at: Date | null }>(
      'SELECT revoked_at FROM console_session WHERE token_hash = $1',
      [createHash('sha256').update(merchantAccessToken).digest('hex')],
    );
    expect(merchantSession.rows).toEqual([expect.objectContaining({ revoked_at: expect.any(Date) })]);

    const auditRows = await pool.query<{
      action: string;
      actor_user_id: number;
      after_summary: Record<string, unknown>;
      before_summary: Record<string, unknown>;
    }>(`
      SELECT action, actor_user_id, before_summary, after_summary
      FROM audit_event
      WHERE merchant_id = $1::integer AND action = 'merchant.configuration_updated'
      ORDER BY audit_sequence ASC
    `, [onboarding.merchant.id]);
    expect(auditRows.rows).toEqual([
      expect.objectContaining({
        action: 'merchant.configuration_updated',
        actor_user_id: operationsUserId,
        before_summary: expect.objectContaining({ agentNo: null, displayName: 'Controlled merchant', payoutEnabled: false, status: 'active' }),
        after_summary: expect.objectContaining({ agentNo: 'agent-active-test', displayName: 'Controlled merchant renamed', payoutEnabled: true, status: 'active' }),
      }),
      expect.objectContaining({
        action: 'merchant.configuration_updated',
        actor_user_id: operationsUserId,
        before_summary: expect.objectContaining({ status: 'active' }),
        after_summary: expect.objectContaining({ status: 'suspended' }),
      }),
    ]);
  });
});
