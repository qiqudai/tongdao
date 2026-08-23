import 'dotenv/config';

import { createHash, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Pool } from 'pg';

import { createApplication } from '../src/app.factory';
import { hashConsolePassword } from '../src/console-access/console-password';
import { migrateDatabase } from '../scripts/migrate';
import { clearTestConsoleMfa, configureTestConsoleMfa, testMfaCode, testMfaKeyId, testMfaMaterial } from './console-mfa.fixture';

const consoleDatabaseUrl = process.env.CONSOLE_TEST_DATABASE_URL;
if (!consoleDatabaseUrl) {
  throw new Error('CONSOLE_TEST_DATABASE_URL is required. Channel-account tests require real PostgreSQL persistence.');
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

describe('operations business-channel and rate-version configuration', () => {
  const pool = new Pool({ connectionString: consoleDatabaseUrl, max: 4 });
  const password = 'channel-account-configuration-integration-password';
  let app: Awaited<ReturnType<typeof createApplication>>;
  let supplierId: string;
  let supplierConnectionVersionId: string;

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

  beforeEach(async () => {
    await pool.query(`
      TRUNCATE cold_data.order_event, cold_data.payment_order,
        console_user, merchant, agent RESTART IDENTITY CASCADE
    `);
    await migrateDatabase(consoleDatabaseUrl);
    await pool.query(`
      TRUNCATE payment_channel_account_version, payment_channel_account, payment_channel,
        product_channel_route_version, supplier_connection_version, supplier,
        console_session, audit_event, role_permission, user_role, permission, role, console_user
      RESTART IDENTITY CASCADE
    `);

    const configuratorRoleId = randomUUID();
    const readerRoleId = randomUUID();
    const configuratorUserId = 1;
    const readerUserId = 2;
    supplierId = randomUUID();
    supplierConnectionVersionId = randomUUID();
    const mfaMaterial = testMfaMaterial();

    await pool.query(
      `INSERT INTO console_user (
        id, login_name, subject_type, password_hash, status, mfa_status,
        mfa_secret_ciphertext, mfa_secret_iv, mfa_secret_tag, mfa_encryption_key_id, mfa_enabled_at
      )
       VALUES
         ($1, 'channel_configurator', 'platform', $3, 'active', 'enabled', $4, $5, $6, $7, now()),
         ($2, 'channel_reader', 'platform', $3, 'active', 'enabled', $4, $5, $6, $7, now())`,
      [
        configuratorUserId,
        readerUserId,
        await hashConsolePassword(password),
        mfaMaterial.ciphertext,
        mfaMaterial.initializationVector,
        mfaMaterial.authenticationTag,
        testMfaKeyId,
      ],
    );
    await pool.query(
      `INSERT INTO role (id, code, display_name, subject_type)
       VALUES
         ($1, 'platform.channel_configurator', 'Channel configurator', 'platform'),
         ($2, 'platform.channel_reader', 'Channel reader', 'platform')`,
      [configuratorRoleId, readerRoleId],
    );
    await pool.query(
      `INSERT INTO permission (code, display_name) VALUES
         ('channel:configure', 'Configure channels'),
         ('channel:read', 'Read channels')`,
    );
    await pool.query(
      `INSERT INTO user_role (user_id, role_id) VALUES
         ($1, $3), ($2, $4)`,
      [configuratorUserId, readerUserId, configuratorRoleId, readerRoleId],
    );
    await pool.query(
      `INSERT INTO role_permission (role_id, permission_code) VALUES
         ($1, 'channel:configure'), ($1, 'channel:read'),
         ($2, 'channel:read')`,
      [configuratorRoleId, readerRoleId],
    );
    await pool.query(
      `INSERT INTO supplier (id, supplier_code, display_name, status)
       VALUES ($1, 'channel-test-supplier', 'Channel test supplier', 'active')`,
      [supplierId],
    );
    await pool.query(
      `INSERT INTO supplier_connection_version (
        id, supplier_id, version, credential_ref, order_endpoint, query_endpoint,
        integration_profile, profile_checksum, status, created_by_user_id, published_by_user_id, published_at
      ) VALUES (
        $1, $2, 1, 'vault://channel-test/supplier-credential', 'https://supplier.example.test/order',
        'https://supplier.example.test/query', '{"version":1}'::jsonb, repeat('a', 64),
        'published', $3, $3, now()
      )`,
      [supplierConnectionVersionId, supplierId, configuratorUserId],
    );

    process.env.NODE_ENV = 'test';
    process.env.APP_MODE = 'manage';
    process.env.METRICS_TOKEN = 'channel-account-configuration-test-metrics-token-that-is-long-enough';
    configureTestConsoleMfa();
    app = await createApplication(false, 'manage');
    await app.init();
  });

  afterEach(async () => {
    await app?.close();
    delete process.env.APP_MODE;
    clearTestConsoleMfa();
  });

  it('requires current MFA and atomically creates a safe immutable business-channel rate version', async () => {
    const removedColumn = await pool.query<{ column_exists: boolean }>(`
      SELECT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'payment_channel_account_version'
          AND column_name = 'internal_rate_bps'
      ) AS column_exists
    `);
    expect(removedColumn.rows).toEqual([{ column_exists: false }]);

    const configurator = await login('channel_configurator');
    const reader = await login('channel_reader');

    const deniedPartner = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/channels/partners',
      headers: { authorization: `Bearer ${reader.accessToken}` },
      payload: { displayName: 'Denied channel partner', reason: 'Reader must not create channel partners' },
    });
    expect(deniedPartner.statusCode).toBe(403);

    const channelPartner = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/channels/partners',
      headers: { authorization: `Bearer ${configurator.accessToken}` },
      payload: { displayName: 'Alipay channel partner', reason: 'Create the channel owner before channel configuration' },
    });
    expect(channelPartner.statusCode).toBe(201);
    const channelPartnerId = channelPartner.json().id as string;

    const deniedChannel = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/channels',
      headers: { authorization: `Bearer ${reader.accessToken}` },
      payload: {
        supplierId,
        channelPartnerId,
        channelCode: 'alipay-scan',
        displayName: 'Alipay Scan',
        externalChannelCode: 'alipay_scan',
        supplierConnectionVersionId,
        credentialRef: 'vault://channel-test/primary-001',
        amountRuleType: 'range',
        minAmountFen: 100,
        maxAmountFen: 1_000_000,
        costRateBps: 150,
        costFixedFeeFen: 2,
        merchantOperatingRateBps: 300,
        merchantOperatingFixedFeeFen: 0,
        agentOperatingRateBps: 50,
        agentOperatingFixedFeeFen: 0,
        reason: 'Create the collection channel identity',
      },
    });
    expect(deniedChannel.statusCode).toBe(403);
    expect(deniedChannel.json().error.code).toBe('CONSOLE_PERMISSION_DENIED');

    const channel = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/channels',
      headers: { authorization: `Bearer ${configurator.accessToken}` },
      payload: {
        supplierId,
        channelPartnerId,
        channelCode: 'alipay-scan',
        displayName: 'Alipay Scan',
        externalChannelCode: 'alipay_scan',
        supplierConnectionVersionId,
        credentialRef: 'vault://channel-test/primary-001',
        amountRuleType: 'range',
        minAmountFen: 100,
        maxAmountFen: 1_000_000,
        costRateBps: 150,
        costFixedFeeFen: 2,
        merchantOperatingRateBps: 300,
        merchantOperatingFixedFeeFen: 0,
        agentOperatingRateBps: 50,
        agentOperatingFixedFeeFen: 0,
        reason: 'Create the collection channel identity',
      },
    });
    expect(channel.statusCode).toBe(201);
    const channelId = channel.json().id as string;

    const internalAccounts = await pool.query<{ account_count: string }>(`
      SELECT COUNT(*)::text AS account_count
      FROM payment_channel_account
      WHERE channel_id = $1
    `, [channelId]);
    expect(internalAccounts.rows).toEqual([{ account_count: '1' }]);

    const invalidFixedRule = await app.inject({
      method: 'POST',
      url: `/api/v1/manage/channels/${channelId}/rate-versions`,
      headers: { authorization: `Bearer ${configurator.accessToken}` },
      payload: {
        supplierConnectionVersionId,
        credentialRef: 'vault://channel-test/primary-001',
        amountRuleType: 'fixed',
        fixedAmountsFen: [3_000, 3_000],
        costRateBps: 150,
        costFixedFeeFen: 2,
        merchantOperatingRateBps: 300,
        merchantOperatingFixedFeeFen: 0,
        reason: 'Submit duplicate fixed amount configuration',
      },
    });
    expect(invalidFixedRule.statusCode).toBe(400);
    expect(invalidFixedRule.json().error.code).toBe('INVALID_CHANNEL_ACCOUNT_VERSION_REQUEST');

    const retiredInternalRate = await app.inject({
      method: 'POST',
      url: `/api/v1/manage/channels/${channelId}/rate-versions`,
      headers: { authorization: `Bearer ${configurator.accessToken}` },
      payload: {
        supplierConnectionVersionId,
        credentialRef: 'vault://channel-test/primary-001',
        amountRuleType: 'range',
        minAmountFen: 100,
        maxAmountFen: 1_000_000,
        costRateBps: 150,
        costFixedFeeFen: 2,
        merchantOperatingRateBps: 300,
        merchantOperatingFixedFeeFen: 0,
        internalRateBps: 80,
        reason: 'Reject retired internal rate configuration',
      },
    });
    expect(retiredInternalRate.statusCode).toBe(400);
    expect(retiredInternalRate.json().error.code).toBe('INVALID_CHANNEL_ACCOUNT_VERSION_REQUEST');

    const unprofitableRate = await app.inject({
      method: 'POST',
      url: `/api/v1/manage/channels/${channelId}/rate-versions`,
      headers: { authorization: `Bearer ${configurator.accessToken}` },
      payload: {
        supplierConnectionVersionId,
        credentialRef: 'vault://channel-test/primary-001',
        amountRuleType: 'range',
        minAmountFen: 100,
        maxAmountFen: 1_000_000,
        costRateBps: 150,
        costFixedFeeFen: 2,
        merchantOperatingRateBps: 150,
        merchantOperatingFixedFeeFen: 0,
        agentOperatingRateBps: 0,
        agentOperatingFixedFeeFen: 0,
        reason: 'Reject merchant operating rate without a positive margin',
      },
    });
    expect(unprofitableRate.statusCode).toBe(409);
    expect(unprofitableRate.json().error.code).toBe('CHANNEL_MERCHANT_RATE_MARGIN_INVALID');

    const published = await app.inject({
      method: 'POST',
      url: `/api/v1/manage/channels/${channelId}/rate-versions`,
      headers: { authorization: `Bearer ${configurator.accessToken}` },
      payload: {
        supplierConnectionVersionId,
        credentialRef: 'vault://channel-test/primary-001',
        amountRuleType: 'range',
        minAmountFen: 100,
        maxAmountFen: 1_000_000,
        costRateBps: 150,
        costFixedFeeFen: 2,
        merchantOperatingRateBps: 300,
        merchantOperatingFixedFeeFen: 0,
        agentOperatingRateBps: 50,
        agentOperatingFixedFeeFen: 0,
        reason: 'Publish initial collection account cost and amount rules',
      },
    });
    expect(published.statusCode).toBe(201);
    expect(published.body).not.toContain('vault://');
    expect(published.json()).toMatchObject({
      version: 2,
      amountRuleType: 'range',
      status: 'published',
      costRateBps: 150,
      costFixedFeeFen: 2,
      merchantOperatingRateBps: 300,
      merchantOperatingFixedFeeFen: 0,
    });
    expect(published.json()).not.toHaveProperty('internalRateBps');

    const removedPublishEndpoint = await app.inject({
      method: 'POST',
      url: `/api/v1/manage/channels/${channelId}/rate-versions/1/publish`,
      headers: { authorization: `Bearer ${configurator.accessToken}` },
      payload: { reason: 'This endpoint must not provide a second approval path' },
    });
    expect(removedPublishEndpoint.statusCode).toBe(404);

    const listed = await app.inject({
      method: 'GET',
      url: `/api/v1/manage/channels/${channelId}/rate-versions`,
      headers: { authorization: `Bearer ${reader.accessToken}` },
    });
    expect(listed.statusCode).toBe(200);
    expect(listed.body).not.toContain('vault://');
    expect(listed.json()).toMatchObject({
      items: [
        { version: 2, status: 'published', amountRuleType: 'range' },
        { version: 1, status: 'published', amountRuleType: 'range' },
      ],
    });

    const hiddenInternalAccountEndpoint = await app.inject({
      method: 'GET',
      url: `/api/v1/manage/channels/${channelId}/accounts`,
      headers: { authorization: `Bearer ${configurator.accessToken}` },
    });
    expect(hiddenInternalAccountEndpoint.statusCode).toBe(404);

    const stored = await pool.query<{
      credential_ref: string;
      created_by_user_id: number;
      published_by_user_id: number;
    }>(`
      SELECT credential_ref, created_by_user_id, published_by_user_id
      FROM payment_channel_account_version AS version
      INNER JOIN payment_channel_account AS account ON account.id = version.channel_account_id
      WHERE account.channel_id = $1 AND version.version = 2
    `, [channelId]);
    expect(stored.rows).toEqual([{
      credential_ref: 'vault://channel-test/primary-001',
      created_by_user_id: expect.any(Number),
      published_by_user_id: expect.any(Number),
    }]);
    expect(stored.rows[0]?.created_by_user_id).toBe(stored.rows[0]?.published_by_user_id);

    await expect(pool.query(
      `UPDATE payment_channel_account_version AS version
       SET cost_rate_bps = 200
       FROM payment_channel_account AS account
       WHERE version.channel_account_id = account.id AND account.channel_id = $1 AND version.version = 2`,
      [channelId],
    )).rejects.toMatchObject({ message: expect.stringContaining('immutable') });

    const audit = await pool.query<{ action: string; summary: string }>(`
      SELECT action, COALESCE(after_summary::text, '') AS summary
      FROM audit_event
      WHERE resource_type IN ('channel_partner', 'payment_channel', 'payment_channel_rate_version')
      ORDER BY audit_sequence ASC
    `);
    expect(audit.rows.map((row) => row.action)).toEqual([
      'channel_partner.created',
      'payment_channel_rate_version.published',
      'payment_channel.created',
      'payment_channel_rate_version.published',
    ]);
    expect(audit.rows.map((row) => row.summary).join(' ')).not.toContain('vault://');
  });
});
