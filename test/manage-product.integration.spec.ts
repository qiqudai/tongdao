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
  throw new Error('CONSOLE_TEST_DATABASE_URL is required. Product-configuration tests require real PostgreSQL persistence.');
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

describe('operations product configuration with direct activation', () => {
  const pool = new Pool({ connectionString: consoleDatabaseUrl, max: 4 });
  const password = 'product-configuration-integration-password';
  let app: Awaited<ReturnType<typeof createApplication>>;
  let merchantId: number;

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
    await migrateDatabase(consoleDatabaseUrl);
    await pool.query(`
      TRUNCATE archive_manifest, outbox_event, order_event, payment_order_registry,
        payment_order, merchant_product_pricing_version, merchant_product, product,
        console_session, audit_event, role_permission, user_role, permission, role,
        merchant_app, console_user, merchant, agent RESTART IDENTITY CASCADE
    `);

    const configuratorRoleId = randomUUID();
    const readerRoleId = randomUUID();
    const configuratorUserId = 1;
    const readerUserId = 2;
    merchantId = 10003;
    const mfaMaterial = testMfaMaterial();

    await pool.query(
      `INSERT INTO merchant (id, merchant_no, display_name, status)
       VALUES ($1, $2, 'Product configuration test merchant', 'active')`,
      [merchantId, merchantId.toString()],
    );
    await pool.query(
      `INSERT INTO console_user (
        id, login_name, subject_type, password_hash, status, mfa_status,
        mfa_secret_ciphertext, mfa_secret_iv, mfa_secret_tag, mfa_encryption_key_id, mfa_enabled_at
      )
       VALUES
         ($1, 'product_configurator', 'platform', $3, 'active', 'enabled', $4, $5, $6, $7, now()),
         ($2, 'product_reader', 'platform', $3, 'active', 'enabled', $4, $5, $6, $7, now())`,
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
         ($1, 'platform.product_configurator', 'Product configurator', 'platform'),
         ($2, 'platform.product_reader', 'Product reader', 'platform')`,
      [configuratorRoleId, readerRoleId],
    );
    await pool.query(
      `INSERT INTO permission (code, display_name) VALUES
         ('product:configure', 'Configure products'),
         ('product:read', 'Read products')`,
    );
    await pool.query(
      `INSERT INTO user_role (user_id, role_id) VALUES
         ($1, $3), ($2, $4)`,
      [configuratorUserId, readerUserId, configuratorRoleId, readerRoleId],
    );
    await pool.query(
      `INSERT INTO role_permission (role_id, permission_code) VALUES
         ($1, 'product:configure'), ($1, 'product:read'),
         ($2, 'product:read')`,
      [configuratorRoleId, readerRoleId],
    );

    process.env.NODE_ENV = 'test';
    process.env.APP_MODE = 'manage';
    process.env.METRICS_TOKEN = 'product-configuration-test-metrics-token-that-is-long-enough';
    configureTestConsoleMfa();
    app = await createApplication(false, 'manage');
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    delete process.env.APP_MODE;
    clearTestConsoleMfa();
  });

  it('requires permission and recent MFA, then publishes immutable merchant prices immediately without an approval path', async () => {
    const configurator = await login('product_configurator');
    const reader = await login('product_reader');

    const deniedCreate = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/products',
      headers: { authorization: `Bearer ${reader.accessToken}` },
      payload: {
        productCode: 'alipay-web',
        displayName: 'Alipay Web',
        paymentMethod: 'scan',
        reason: 'Initial product configuration',
      },
    });
    expect(deniedCreate.statusCode).toBe(403);
    expect(deniedCreate.json().error.code).toBe('CONSOLE_PERMISSION_DENIED');

    const productCreate = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/products',
      headers: { authorization: `Bearer ${configurator.accessToken}` },
      payload: {
        productCode: 'alipay-web',
        displayName: 'Alipay Web',
        paymentMethod: 'scan',
        reason: 'Initial product configuration',
      },
    });
    expect(productCreate.statusCode).toBe(201);
    expect(productCreate.json()).toMatchObject({ productCode: 'alipay-web', status: 'active' });

    const productList = await app.inject({
      method: 'GET',
      url: '/api/v1/manage/products?status=active',
      headers: { authorization: `Bearer ${reader.accessToken}` },
    });
    expect(productList.statusCode).toBe(200);
    expect(productList.json()).toMatchObject({ items: [{ productCode: 'alipay-web' }] });

    const merchantProductCreate = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/merchant-products',
      headers: { authorization: `Bearer ${configurator.accessToken}` },
      payload: {
        merchantId,
        productCode: 'alipay-web',
        minAmountFen: 100,
        maxAmountFen: 1_000_000,
        reason: 'Enable this product for the merchant',
      },
    });
    expect(merchantProductCreate.statusCode).toBe(201);
    const merchantProductId = merchantProductCreate.json().id as string;

    const firstPricing = await app.inject({
      method: 'POST',
      url: `/api/v1/manage/merchant-products/${merchantProductId}/pricing-versions`,
      headers: { authorization: `Bearer ${configurator.accessToken}` },
      payload: {
        merchantRateBps: 250,
        merchantFixedFeeFen: 1,
        roundingMode: 'half_up',
        reason: 'Set the merchant collection fee',
      },
    });
    expect(firstPricing.statusCode).toBe(201);
    expect(firstPricing.json()).toMatchObject({ version: 1, status: 'published' });

    const removedApprovalPath = await app.inject({
      method: 'POST',
      url: `/api/v1/manage/merchant-products/${merchantProductId}/pricing-versions/1/publish`,
      headers: { authorization: `Bearer ${configurator.accessToken}` },
      payload: { reason: 'This approval path must not exist.' },
    });
    expect(removedApprovalPath.statusCode).toBe(404);

    const pricing = await pool.query<{
      status: string;
      created_by_user_id: number;
      published_by_user_id: number;
      published_at: Date;
    }>(`
      SELECT status, created_by_user_id, published_by_user_id, published_at
      FROM merchant_product_pricing_version
      WHERE merchant_product_id = $1 AND version = 1
    `, [merchantProductId]);
    expect(pricing.rows).toEqual([{
      status: 'published',
      created_by_user_id: expect.any(Number),
      published_by_user_id: expect.any(Number),
      published_at: expect.any(Date),
    }]);
    expect(pricing.rows[0]?.created_by_user_id).toBe(pricing.rows[0]?.published_by_user_id);

    const secondPricing = await app.inject({
      method: 'POST',
      url: `/api/v1/manage/merchant-products/${merchantProductId}/pricing-versions`,
      headers: { authorization: `Bearer ${configurator.accessToken}` },
      payload: {
        merchantRateBps: 300,
        merchantFixedFeeFen: 2,
        roundingMode: 'ceiling',
        reason: 'Apply a revised merchant collection fee',
      },
    });
    expect(secondPricing.statusCode).toBe(201);
    expect(secondPricing.json()).toMatchObject({ version: 2, status: 'published' });

    const auditActions = await pool.query<{ action: string }>(`
      SELECT action FROM audit_event
      WHERE merchant_id = $1
      ORDER BY audit_sequence ASC
    `, [merchantId]);
    expect(auditActions.rows.map((row) => row.action)).toEqual([
      'merchant_product.enabled',
      'merchant_product_pricing.published',
      'merchant_product_pricing.published',
    ]);
  });
});
