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
  throw new Error('CONSOLE_TEST_DATABASE_URL is required. Channel-route tests require real PostgreSQL persistence.');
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

describe('operations product channel route configuration', () => {
  const pool = new Pool({ connectionString: consoleDatabaseUrl, max: 4 });
  const password = 'channel-route-configuration-integration-password';
  let app: Awaited<ReturnType<typeof createApplication>>;
  let productId: string;
  let firstConnectionId: string;
  let secondConnectionId: string;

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

  beforeEach(async () => {
    await migrateDatabase(consoleDatabaseUrl);
    await pool.query(`
      TRUNCATE product_channel_route_version, supplier_connection_version, supplier, product,
        console_session, audit_event, role_permission, user_role, permission, role, console_user
      RESTART IDENTITY CASCADE
    `);

    const configuratorRoleId = randomUUID();
    const readerRoleId = randomUUID();
    const configuratorUserId = 1;
    const readerUserId = 2;
    productId = randomUUID();
    const firstSupplierId = randomUUID();
    const secondSupplierId = randomUUID();
    firstConnectionId = randomUUID();
    secondConnectionId = randomUUID();
    const mfaMaterial = testMfaMaterial();

    await pool.query(
      `INSERT INTO console_user (
        id, login_name, subject_type, password_hash, status, mfa_status,
        mfa_secret_ciphertext, mfa_secret_iv, mfa_secret_tag, mfa_encryption_key_id, mfa_enabled_at
      )
       VALUES
         ($1, 'route_configurator', 'platform', $3, 'active', 'enabled', $4, $5, $6, $7, now()),
         ($2, 'route_reader', 'platform', $3, 'active', 'enabled', $4, $5, $6, $7, now())`,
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
         ($1, 'platform.route_configurator', 'Route configurator', 'platform'),
         ($2, 'platform.route_reader', 'Route reader', 'platform')`,
      [configuratorRoleId, readerRoleId],
    );
    await pool.query(
      `INSERT INTO permission (code, display_name) VALUES
         ('channel:configure', 'Configure product channel routes'),
         ('channel:read', 'Read product channel routes')`,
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
      `INSERT INTO product (id, product_code, display_name, payment_method, status)
       VALUES ($1, 'alipay-scan', 'Alipay scan', 'scan', 'active')`,
      [productId],
    );
    await pool.query(
      `INSERT INTO supplier (id, supplier_code, display_name, status) VALUES
       ($1, 'supplier-a', 'Supplier A', 'active'),
       ($2, 'supplier-b', 'Supplier B', 'active')`,
      [firstSupplierId, secondSupplierId],
    );
    await pool.query(
      `INSERT INTO supplier_connection_version (
        id, supplier_id, version, credential_ref, order_endpoint, query_endpoint,
        integration_profile, profile_checksum, status, created_by_user_id, published_by_user_id, published_at
      ) VALUES
       ($1, $3, 1, 'vault://payments/supplier-a/credential', 'https://api.supplier-a.example/order', 'https://api.supplier-a.example/query',
        '{"version":1}'::jsonb, repeat('a', 64), 'published', $5, $5, now()),
       ($2, $4, 1, 'vault://payments/supplier-b/credential', 'https://api.supplier-b.example/order', 'https://api.supplier-b.example/query',
        '{"version":1}'::jsonb, repeat('b', 64), 'published', $5, $5, now())`,
      [firstConnectionId, secondConnectionId, firstSupplierId, secondSupplierId, configuratorUserId],
    );

    process.env.NODE_ENV = 'test';
    process.env.APP_MODE = 'manage';
    process.env.METRICS_TOKEN = 'channel-route-configuration-test-metrics-token-that-is-long-enough';
    configureTestConsoleMfa();
    app = await createApplication(false, 'manage');
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    delete process.env.APP_MODE;
    clearTestConsoleMfa();
  });

  it('publishes multiple supplier routes directly for one product without starting routing', async () => {
    const configurator = await login('route_configurator');
    const reader = await login('route_reader');

    const denied = await app.inject({
      method: 'POST',
      url: `/api/v1/manage/products/${productId}/channel-routes`,
      headers: { authorization: `Bearer ${reader.accessToken}` },
      payload: {
        supplierConnectionVersionId: firstConnectionId,
        priority: 100,
        weight: 80,
        reason: 'Add first approved product route',
      },
    });
    expect(denied.statusCode).toBe(403);
    expect(denied.json().error.code).toBe('CONSOLE_PERMISSION_DENIED');

    const firstPublished = await app.inject({
      method: 'POST',
      url: `/api/v1/manage/products/${productId}/channel-routes`,
      headers: { authorization: `Bearer ${configurator.accessToken}` },
      payload: {
        supplierConnectionVersionId: firstConnectionId,
        priority: 100,
        weight: 80,
        reason: 'Publish first product route',
      },
    });
    expect(firstPublished.statusCode).toBe(201);
    expect(firstPublished.json()).toMatchObject({ productId, version: 1, status: 'published', weight: 80 });
    const firstRouteId = firstPublished.json().id as string;

    const removedApprovalPath = await app.inject({
      method: 'POST',
      url: `/api/v1/manage/products/${productId}/channel-routes/${firstRouteId}/publish`,
      headers: { authorization: `Bearer ${configurator.accessToken}` },
      payload: { reason: 'This endpoint must not provide a second approval path' },
    });
    expect(removedApprovalPath.statusCode).toBe(404);

    const secondPublished = await app.inject({
      method: 'POST',
      url: `/api/v1/manage/products/${productId}/channel-routes`,
      headers: { authorization: `Bearer ${configurator.accessToken}` },
      payload: {
        supplierConnectionVersionId: secondConnectionId,
        priority: 100,
        weight: 20,
        reason: 'Publish a second product route',
      },
    });
    expect(secondPublished.statusCode).toBe(201);
    expect(secondPublished.json()).toMatchObject({ productId, version: 1, status: 'published', weight: 20 });
    const secondRouteId = secondPublished.json().id as string;

    const routes = await app.inject({
      method: 'GET',
      url: `/api/v1/manage/products/${productId}/channel-routes`,
      headers: { authorization: `Bearer ${reader.accessToken}` },
    });
    expect(routes.statusCode).toBe(200);
    expect(routes.json().items).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: firstRouteId, supplierConnectionVersionId: firstConnectionId, status: 'published', priority: 100, weight: 80,
      }),
      expect.objectContaining({
        id: secondRouteId, supplierConnectionVersionId: secondConnectionId, status: 'published', priority: 100, weight: 20,
      }),
    ]));
    expect(routes.body).not.toContain('vault://');

    const stored = await pool.query<{ route_count: string; published_count: string }>(`
      SELECT count(*)::text AS route_count,
        count(*) FILTER (WHERE status = 'published')::text AS published_count
      FROM product_channel_route_version
      WHERE product_id = $1
    `, [productId]);
    expect(stored.rows).toEqual([{ route_count: '2', published_count: '2' }]);
    const audit = await pool.query<{ action: string }>(`
      SELECT action FROM audit_event
      WHERE resource_type = 'product_channel_route_version'
      ORDER BY audit_sequence ASC
    `);
    expect(audit.rows.map((row) => row.action)).toEqual([
      'product_channel_route.published',
      'product_channel_route.published',
    ]);
  });

  it('accepts one published channel-account version as a route source and rejects ambiguous source input', async () => {
    const configurator = await login('route_configurator');
    const channelId = randomUUID();
    const accountId = randomUUID();
    const accountVersionId = randomUUID();
    const creator = await pool.query<{ id: number }>("SELECT id FROM console_user WHERE login_name = 'route_configurator'");

    await pool.query(
      `INSERT INTO payment_channel (id, supplier_id, channel_code, display_name, external_channel_code, status)
       SELECT $1, supplier_id, 'route-account-channel', 'Route account channel', 'route-account', 'active'
       FROM supplier_connection_version WHERE id = $2`,
      [channelId, firstConnectionId],
    );
    await pool.query(
      `INSERT INTO payment_channel_account (id, channel_id, account_code, display_name, status)
       VALUES ($1, $2, 'route-account', 'Route account', 'active')`,
      [accountId, channelId],
    );
    await pool.query(
      `INSERT INTO payment_channel_account_version (
        id, channel_account_id, supplier_connection_version_id, version, credential_ref,
        amount_rule_type, fixed_amounts_fen, min_amount_fen, max_amount_fen,
        cost_rate_bps, cost_fixed_fee_fen, status, created_by_user_id, published_by_user_id, published_at
      ) VALUES (
        $1, $2, $3, 1, 'vault://payments/route-account/credential',
        'range', ARRAY[]::bigint[], 100, 5000, 150, 3, 'published', $4, $5, now()
      )`,
      [accountVersionId, accountId, firstConnectionId, creator.rows[0]?.id, creator.rows[0]?.id],
    );

    await assertRecentMfa(configurator.accessToken);
    const ambiguous = await app.inject({
      method: 'POST',
      url: `/api/v1/manage/products/${productId}/channel-routes`,
      headers: { authorization: `Bearer ${configurator.accessToken}` },
      payload: {
        supplierConnectionVersionId: firstConnectionId,
        channelAccountVersionId: accountVersionId,
        priority: 10,
        weight: 100,
        reason: 'This ambiguous source configuration must be rejected',
      },
    });
    expect(ambiguous.statusCode).toBe(400);
    expect(ambiguous.json().error.code).toBe('INVALID_PRODUCT_CHANNEL_ROUTE_REQUEST');

    const published = await app.inject({
      method: 'POST',
      url: `/api/v1/manage/products/${productId}/channel-routes`,
      headers: { authorization: `Bearer ${configurator.accessToken}` },
      payload: {
        channelAccountVersionId: accountVersionId,
        priority: 10,
        weight: 100,
        reason: 'Publish the account version route for this product',
      },
    });
    expect(published.statusCode).toBe(201);
    expect(published.json()).toMatchObject({
      productId,
      supplierConnectionVersionId: null,
      channelAccountVersionId: accountVersionId,
      status: 'published',
    });
    const routeId = published.json().id as string;

    await expect(pool.query(
      'UPDATE product_channel_route_version SET weight = 99 WHERE id = $1',
      [routeId],
    )).rejects.toMatchObject({ code: 'P0001' });
  });
});
