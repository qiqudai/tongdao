import 'dotenv/config';

import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Pool } from 'pg';

import { createApplication } from '../src/app.factory';
import { hashConsolePassword } from '../src/console-access/console-password';
import { generateTotpCode } from '../src/console-access/console-totp';
import { migrateDatabase } from '../scripts/migrate';
import { clearTestConsoleMfa, configureTestConsoleMfa, testMfaCode, testMfaKeyId, testMfaMaterial } from './console-mfa.fixture';

const consoleDatabaseUrl = process.env.CONSOLE_TEST_DATABASE_URL;
const originalTestDatabaseUrl = process.env.TEST_DATABASE_URL;
const originalAppMode = process.env.APP_MODE;
if (!consoleDatabaseUrl) {
  throw new Error('CONSOLE_TEST_DATABASE_URL is required. Agent-onboarding tests require real PostgreSQL persistence.');
}

function expectLocalTestDatabase(databaseUrl: string): void {
  const parsed = new URL(databaseUrl);
  if (!['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname) || !parsed.pathname.endsWith('_test')) {
    throw new Error('CONSOLE_TEST_DATABASE_URL must target a local database whose name ends in _test.');
  }
}

expectLocalTestDatabase(consoleDatabaseUrl);

describe('platform agent onboarding and persistent agent access', () => {
  const pool = new Pool({ connectionString: consoleDatabaseUrl, max: 4 });
  const password = 'AgentOnboardingOperator9';
  let app: Awaited<ReturnType<typeof createApplication>>;

  beforeEach(async () => {
    await migrateDatabase(consoleDatabaseUrl);
    await pool.query(`
      TRUNCATE archive_manifest, outbox_event, order_event, payment_order_registry,
        payment_order, merchant_product_pricing_version, merchant_product, product,
        console_session, audit_event, role_permission, user_role, permission, role,
        merchant_app, console_user, merchant, agent RESTART IDENTITY CASCADE
    `);
    const platformRoleId = randomUUID();
    const agentOwnerRoleId = randomUUID();
    const platformUserId = 1000;
    const mfaMaterial = testMfaMaterial();
    await pool.query(`
      INSERT INTO console_user (
        id, login_name, display_name, subject_type, password_hash, status, mfa_status,
        mfa_secret_ciphertext, mfa_secret_iv, mfa_secret_tag, mfa_encryption_key_id, mfa_enabled_at
      ) VALUES ($1, 'agent_operator', 'Agent operator', 'platform', $2, 'active', 'enabled', $3, $4, $5, $6, now())
    `, [
      platformUserId,
      await hashConsolePassword(password),
      mfaMaterial.ciphertext,
      mfaMaterial.initializationVector,
      mfaMaterial.authenticationTag,
      testMfaKeyId,
    ]);
    await pool.query(`
      INSERT INTO role (id, code, display_name, subject_type) VALUES
        ($1, 'platform.agent_operator', 'Agent operator', 'platform'),
        ($2, 'agent.owner', 'Agent owner', 'agent')
    `, [platformRoleId, agentOwnerRoleId]);
    await pool.query(`
      INSERT INTO permission (code, display_name) VALUES
        ('agent:read', 'Read platform agent directory'),
        ('agent:write', 'Onboard platform agents'),
        ('agent:subagent:read', 'Read subordinate agents'),
        ('agent:merchant:read', 'Read scoped merchants'),
        ('agent:order:read', 'Read scoped orders'),
        ('agent:statistics:read', 'Read scoped operational statistics')
    `);
    await pool.query(`
      INSERT INTO role_permission (role_id, permission_code) VALUES
        ($1, 'agent:read'),
        ($1, 'agent:write'),
        ($2, 'agent:subagent:read'),
        ($2, 'agent:merchant:read'),
        ($2, 'agent:order:read'),
        ($2, 'agent:statistics:read')
    `, [platformRoleId, agentOwnerRoleId]);
    await pool.query('INSERT INTO user_role (user_id, role_id) VALUES ($1, $2)', [platformUserId, platformRoleId]);
    process.env.APP_MODE = 'all';
    process.env.TEST_DATABASE_URL = consoleDatabaseUrl;
    configureTestConsoleMfa();
    app = await createApplication(false, 'all');
    await app.init();
  });

  afterEach(async () => {
    await app?.close();
    clearTestConsoleMfa();
    if (originalAppMode === undefined) delete process.env.APP_MODE;
    else process.env.APP_MODE = originalAppMode;
    if (originalTestDatabaseUrl === undefined) delete process.env.TEST_DATABASE_URL;
    else process.env.TEST_DATABASE_URL = originalTestDatabaseUrl;
  });

  afterAll(async () => {
    await pool.end();
  });

  it('creates a first-level agent administrator with only tree-scoped read permissions', async () => {
    const operatorLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/auth/login',
      payload: { loginName: 'agent_operator', password, subjectType: 'platform', mfaCode: testMfaCode() },
    });
    expect(operatorLogin.statusCode).toBe(201);
    const operatorToken = operatorLogin.json().accessToken as string;

    const emptyList = await app.inject({
      method: 'GET',
      url: '/api/v1/manage/agents',
      headers: { authorization: `Bearer ${operatorToken}` },
    });
    expect(emptyList.statusCode).toBe(200);
    expect(emptyList.json()).toEqual({ items: [], nextAfterAgentNo: null });

    const onboarding = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/agents',
      headers: { authorization: `Bearer ${operatorToken}` },
      payload: {
        displayName: 'First-level agent',
        loginName: 'first_level_agent',
        password: 'FirstLevelAgent9',
      },
    });
    expect(onboarding.statusCode).toBe(201);
    expect(onboarding.json()).toMatchObject({
      agent: {
        agentNo: expect.stringMatching(/^agt_[0-9a-f]{24}$/),
        displayName: 'First-level agent',
        primaryLoginName: 'first_level_agent',
        status: 'active',
      },
      primaryUser: { loginName: 'first_level_agent', mfaRequired: true },
    });
    expect(JSON.stringify(onboarding.json())).not.toContain('FirstLevelAgent9');

    const duplicateLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/agents',
      headers: { authorization: `Bearer ${operatorToken}` },
      payload: {
        displayName: 'Duplicate login agent',
        loginName: 'first_level_agent',
        password: 'DuplicateAgentPass9',
      },
    });
    expect(duplicateLogin.statusCode).toBe(409);
    expect(duplicateLogin.json().error.code).toBe('CONSOLE_LOGIN_NAME_ALREADY_EXISTS');

    const listed = await app.inject({
      method: 'GET',
      url: '/api/v1/manage/agents?limit=20',
      headers: { authorization: `Bearer ${operatorToken}` },
    });
    expect(listed.statusCode).toBe(200);
    expect(listed.json().items).toEqual(expect.arrayContaining([
      expect.objectContaining({ primaryLoginName: 'first_level_agent', status: 'active' }),
    ]));

    const agentLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/agent/auth/login',
      payload: { loginName: 'first_level_agent', password: 'FirstLevelAgent9' },
    });
    expect(agentLogin.statusCode).toBe(201);
    const agentToken = agentLogin.json().accessToken as string;
    expect(agentLogin.json().securityNotices).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'CONSOLE_MFA_ENROLLMENT_REQUIRED' }),
    ]));

    const ownTree = await app.inject({
      method: 'GET',
      url: '/api/v1/agent/subagents',
      headers: { authorization: `Bearer ${agentToken}` },
    });
    expect(ownTree.statusCode).toBe(428);
    expect(ownTree.json().error.code).toBe('CONSOLE_MFA_ENROLLMENT_REQUIRED');

    const enrollment = await app.inject({
      method: 'POST',
      url: '/api/v1/agent/auth/mfa/enroll',
      headers: { authorization: `Bearer ${agentToken}` },
      payload: { password: 'FirstLevelAgent9' },
    });
    expect(enrollment.statusCode).toBe(201);
    const enrolledSecret = enrollment.json().secret as string;
    expect(enrolledSecret).toMatch(/^[A-Z2-7]+$/);

    const confirmation = await app.inject({
      method: 'POST',
      url: '/api/v1/agent/auth/mfa/confirm',
      headers: { authorization: `Bearer ${agentToken}` },
      payload: { code: generateTotpCode(enrolledSecret) },
    });
    expect(confirmation.statusCode).toBe(201);

    const verifiedAgentLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/agent/auth/login',
      payload: {
        loginName: 'first_level_agent',
        password: 'FirstLevelAgent9',
        mfaCode: generateTotpCode(enrolledSecret),
      },
    });
    expect(verifiedAgentLogin.statusCode).toBe(201);
    const verifiedAgentToken = verifiedAgentLogin.json().accessToken as string;

    const readableOwnTree = await app.inject({
      method: 'GET',
      url: '/api/v1/agent/subagents',
      headers: { authorization: `Bearer ${verifiedAgentToken}` },
    });
    expect(readableOwnTree.statusCode).toBe(200);
    expect(readableOwnTree.json()).toEqual({ items: [], nextAfterAgentNo: null });

    const audit = await pool.query<{ action: string; after_summary: unknown }>(`
      SELECT action, after_summary
      FROM audit_event
      WHERE action = 'agent.onboarded'
      ORDER BY occurred_at DESC
      LIMIT 1
    `);
    expect(audit.rows[0]).toMatchObject({ action: 'agent.onboarded' });
    expect(JSON.stringify(audit.rows[0]?.after_summary)).not.toContain('FirstLevelAgent9');
  });
});
