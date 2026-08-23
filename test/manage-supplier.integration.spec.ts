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
  throw new Error('CONSOLE_TEST_DATABASE_URL is required. Supplier-configuration tests require real PostgreSQL persistence.');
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

function validIntegrationProfile() {
  return {
    version: 4 as const,
    order: {
      request: {
        fields: [
          { target: 'merchant_order_no', source: 'order.merchantOrderNo' },
          { target: 'amount_fen', source: 'order.amountFen' },
        ],
      },
      response: {
        fields: [
          { target: 'providerOrderNo', source: 'response.provider_order_no' },
          { target: 'paymentUrl', source: 'response.payment_url' },
        ],
      },
    },
    query: {
      request: { fields: [{ target: 'provider_order_no', source: 'query.providerOrderNo' }] },
      response: { fields: [{ target: 'paymentStatus', source: 'response.payment_status' }] },
    },
    callback: {
      fields: [
        { target: 'providerOrderNo', source: 'callback.provider_order_no' },
        { target: 'paymentStatus', source: 'callback.payment_status' },
      ],
      event: {
        orderIdField: 'callback.order_no',
        providerEventIdField: 'callback.event_id',
        providerTransactionIdField: 'callback.transaction_id',
        statusField: 'callback.status',
        paidValues: ['SUCCESS'],
        amountFenField: 'callback.amount_fen',
        currencyField: 'callback.currency',
        occurredAtField: 'callback.occurred_at',
        duplicateHandling: 'first_event_wins' as const,
      },
      acknowledgement: {
        httpStatus: 200,
        contentType: 'text/plain' as const,
        body: 'success',
      },
    },
  };
}

describe('operations supplier connection configuration', () => {
  const pool = new Pool({ connectionString: consoleDatabaseUrl, max: 4 });
  const password = 'supplier-configuration-integration-password';
  let app: Awaited<ReturnType<typeof createApplication>>;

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
      TRUNCATE supplier_connection_version, supplier, console_session, audit_event,
        role_permission, user_role, permission, role, console_user
      RESTART IDENTITY CASCADE
    `);

    const configuratorRoleId = randomUUID();
    const readerRoleId = randomUUID();
    const activatorRoleId = randomUUID();
    const configuratorUserId = 1;
    const readerUserId = 2;
    const activatorUserId = 3;
    const mfaMaterial = testMfaMaterial();

    await pool.query(
      `INSERT INTO console_user (
        id, login_name, subject_type, password_hash, status, mfa_status,
        mfa_secret_ciphertext, mfa_secret_iv, mfa_secret_tag, mfa_encryption_key_id, mfa_enabled_at
      )
       VALUES
         ($1, 'supplier_configurator', 'platform', $4, 'active', 'enabled', $5, $6, $7, $8, now()),
         ($2, 'supplier_reader', 'platform', $4, 'active', 'enabled', $5, $6, $7, $8, now()),
         ($3, 'supplier_activator', 'platform', $4, 'active', 'enabled', $5, $6, $7, $8, now())`,
      [
        configuratorUserId,
        readerUserId,
        activatorUserId,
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
         ($1, 'platform.supplier_configurator', 'Supplier configurator', 'platform'),
         ($2, 'platform.supplier_reader', 'Supplier reader', 'platform'),
         ($3, 'platform.super_admin', 'Super administrator', 'platform')`,
      [configuratorRoleId, readerRoleId, activatorRoleId],
    );
    await pool.query(
      `INSERT INTO permission (code, display_name) VALUES
         ('channel:configure', 'Configure suppliers and channels'),
         ('channel:activate', 'Enable agent channels'),
         ('channel:read', 'Read suppliers and channels')`,
    );
    await pool.query(
      `INSERT INTO user_role (user_id, role_id) VALUES
         ($1, $4), ($2, $5), ($3, $6)`,
      [configuratorUserId, readerUserId, activatorUserId, configuratorRoleId, readerRoleId, activatorRoleId],
    );
    await pool.query(
      `INSERT INTO role_permission (role_id, permission_code) VALUES
         ($1, 'channel:configure'), ($1, 'channel:read'),
         ($2, 'channel:read'),
         ($3, 'channel:activate'), ($3, 'channel:read')`,
      [configuratorRoleId, readerRoleId, activatorRoleId],
    );

    process.env.NODE_ENV = 'test';
    process.env.APP_MODE = 'manage';
    process.env.METRICS_TOKEN = 'supplier-configuration-test-metrics-token-that-is-long-enough';
    configureTestConsoleMfa();
    app = await createApplication(false, 'manage');
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    delete process.env.APP_MODE;
    clearTestConsoleMfa();
  });

  it('keeps new agent channels closed until a super administrator enables an exact-IP draft, and never exposes credentials', async () => {
    const configurator = await login('supplier_configurator');
    const reader = await login('supplier_reader');
    const activator = await login('supplier_activator');

    const deniedCreate = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/suppliers',
      headers: { authorization: `Bearer ${reader.accessToken}` },
      payload: { supplierCode: 'acme-pay', displayName: 'Acme Pay', reason: 'Create supplier for contract review' },
    });
    expect(deniedCreate.statusCode).toBe(403);
    expect(deniedCreate.json().error.code).toBe('CONSOLE_PERMISSION_DENIED');

    const supplierCreate = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/suppliers',
      headers: { authorization: `Bearer ${configurator.accessToken}` },
      payload: { supplierCode: 'acme-pay', displayName: 'Acme Pay', reason: 'Create supplier for contract review' },
    });
    expect(supplierCreate.statusCode).toBe(201);
    const supplierId = supplierCreate.json().id as string;
    expect(supplierCreate.json().status).toBe('suspended');

    const invalidPrivateEndpoint = await app.inject({
      method: 'POST',
      url: `/api/v1/manage/suppliers/${supplierId}/connection-versions`,
      headers: { authorization: `Bearer ${configurator.accessToken}` },
      payload: {
        credentialRef: 'vault://payments/acme-pay/account-credential',
        orderEndpoint: 'https://127.0.0.1/order',
        queryEndpoint: 'https://api.acme-pay.example/query',
        integrationProfile: validIntegrationProfile(),
        reason: 'Submit first supplier interface definition',
      },
    });
    expect(invalidPrivateEndpoint.statusCode).toBe(400);
    expect(invalidPrivateEndpoint.json().error.code).toBe('INVALID_SUPPLIER_CONNECTION_REQUEST');

    const missingCallbackIp = await app.inject({
      method: 'POST',
      url: `/api/v1/manage/suppliers/${supplierId}/connection-versions`,
      headers: { authorization: `Bearer ${configurator.accessToken}` },
      payload: {
        credentialRef: 'vault://payments/acme-pay/account-credential',
        orderEndpoint: 'https://api.acme-pay.example/order',
        queryEndpoint: 'https://api.acme-pay.example/query',
        integrationProfile: validIntegrationProfile(),
        reason: 'Reject a connection without fixed callback source IPs',
      },
    });
    expect(missingCallbackIp.statusCode).toBe(400);
    expect(missingCallbackIp.json().error.code).toBe('INVALID_SUPPLIER_CONNECTION_REQUEST');

    const drafted = await app.inject({
      method: 'POST',
      url: `/api/v1/manage/suppliers/${supplierId}/connection-versions`,
      headers: { authorization: `Bearer ${configurator.accessToken}` },
      payload: {
        credentialRef: 'vault://payments/acme-pay/account-credential',
        orderEndpoint: 'https://api.acme-pay.example/order',
        queryEndpoint: 'https://api.acme-pay.example/query',
        integrationProfile: validIntegrationProfile(),
        callbackSourceIps: ['172.18.0.10', '203.0.113.55'],
        reason: 'Submit first supplier interface definition',
      },
    });
    expect(drafted.statusCode, drafted.body).toBe(201);
    expect(drafted.json()).toMatchObject({ supplierId, version: 1, status: 'draft', callbackSourceIps: ['172.18.0.10', '203.0.113.55'] });
    expect(drafted.body).not.toContain('vault://');
    expect(drafted.body).not.toContain('integrationProfile');

    const configuratorActivationDenied = await app.inject({
      method: 'POST',
      url: `/api/v1/manage/suppliers/${supplierId}/connection-versions/1/activate`,
      headers: { authorization: `Bearer ${configurator.accessToken}` },
      payload: { reason: 'A configurator must not be allowed to enable a channel.' },
    });
    expect(configuratorActivationDenied.statusCode).toBe(403);

    await assertRecentMfa(activator.accessToken);
    const activated = await app.inject({
      method: 'POST',
      url: `/api/v1/manage/suppliers/${supplierId}/connection-versions/1/activate`,
      headers: { authorization: `Bearer ${activator.accessToken}` },
      payload: { reason: 'Enable the reviewed exact-IP agent connection.' },
    });
    expect(activated.statusCode, activated.body).toBe(201);
    expect(activated.json()).toMatchObject({ supplierId, version: 1, status: 'published' });

    const list = await app.inject({
      method: 'GET',
      url: `/api/v1/manage/suppliers/${supplierId}/connection-versions`,
      headers: { authorization: `Bearer ${reader.accessToken}` },
    });
    expect(list.statusCode).toBe(200);
    expect(list.body).not.toContain('vault://');
    expect(list.body).not.toContain('integrationProfile');
    expect(list.json()).toMatchObject({ items: [{ version: 1, status: 'published', callbackSourceIps: ['172.18.0.10', '203.0.113.55'] }] });

    const stored = await pool.query<{
      credential_ref: string;
      status: string;
      callback_source_ips: string[];
      created_by_user_id: number;
      published_by_user_id: number;
    }>(`
      SELECT credential_ref, status, callback_source_ips, created_by_user_id, published_by_user_id
      FROM supplier_connection_version
      WHERE supplier_id = $1 AND version = 1
    `, [supplierId]);
    expect(stored.rows).toHaveLength(1);
    expect(stored.rows[0]).toMatchObject({
      credential_ref: 'vault://payments/acme-pay/account-credential',
      status: 'published',
      callback_source_ips: ['172.18.0.10', '203.0.113.55'],
    });
    expect(stored.rows[0]?.created_by_user_id).not.toBe(stored.rows[0]?.published_by_user_id);

    await expect(pool.query(
      "UPDATE supplier_connection_version SET order_endpoint = 'https://tampered.example/order' WHERE supplier_id = $1 AND version = 1",
      [supplierId],
    )).rejects.toMatchObject({ message: expect.stringContaining('immutable') });

    const audit = await pool.query<{ action: string; summary: string }>(`
      SELECT action, COALESCE(after_summary::text, '') AS summary
      FROM audit_event
      WHERE resource_type IN ('supplier', 'supplier_connection_version')
      ORDER BY audit_sequence ASC
    `);
    expect(audit.rows.map((row) => row.action)).toEqual([
      'supplier.created',
      'supplier_connection.drafted',
      'supplier_connection.activated',
    ]);
    expect(audit.rows.map((row) => row.summary).join(' ')).not.toContain('vault://');
  });
});
