import 'dotenv/config';

import { randomUUID } from 'node:crypto';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Pool } from 'pg';

import { createApplication } from '../src/app.factory.js';
import { ApplicationMode } from '../src/core/application-mode.js';
import { digestApiKey } from '../src/access/merchant-credential.repository.js';
import { hashConsolePassword } from '../src/console-access/console-password.js';
import { generateTotpCode } from '../src/console-access/console-totp.js';
import { migrateDatabase } from '../scripts/migrate';

const databaseUrl = process.env.TEST_DATABASE_URL;

if (!databaseUrl) {
  throw new Error('TEST_DATABASE_URL is required for runtime socket E2E tests');
}

const parsedDatabaseUrl = new URL(databaseUrl);

if (
  !['127.0.0.1', 'localhost', '::1'].includes(parsedDatabaseUrl.hostname) ||
  !parsedDatabaseUrl.pathname.includes('_test')
) {
  throw new Error('Runtime socket E2E tests require a local database whose name contains _test');
}

const pool = new Pool({ connectionString: databaseUrl });
const socketPassword = 'Socket-e2e-password-2026';
const socketApiKey = 'socket-e2e-api-key-that-is-long-enough-for-validation';
const mfaKey = Buffer.alloc(32, 9).toString('base64url');

let merchantId = '';
let merchantAppId = '';
let productId = '';
let settlementOrderId = '';
let activeApps: Awaited<ReturnType<typeof createApplication>>[] = [];

function configureRuntime(mode: ApplicationMode) {
  process.env.NODE_ENV = 'test';
  process.env.APP_MODE = mode;
  process.env.LOG_LEVEL = 'fatal';
  process.env.METRICS_TOKEN = 'socket-e2e-metrics-token-with-at-least-32-characters';
  process.env.MERCHANT_API_KEYS_JSON = JSON.stringify([
    { merchantId: 'socket-config-merchant', apiKey: 'socket-config-api-key-that-is-long-enough' },
  ]);
  process.env.CONSOLE_MFA_ENCRYPTION_KEYS_JSON = JSON.stringify({ socket: mfaKey });
  process.env.CONSOLE_MFA_ACTIVE_KEY_ID = 'socket';
  delete process.env.PORT;
}

async function truncateDatabase() {
  await pool.query(`
    TRUNCATE
      archive_manifest,
      outbox_event,
      external_payout_record,
      settlement_application,
      merchant_payout_destination,
      collection_refund_record,
      merchant_withdrawable_balance,
      merchant_position_entry,
      channel_callback_event,
      order_event,
      payment_order_registry,
      payment_order,
      merchant_product_pricing_version,
      merchant_product,
      product_channel_route_version,
      product,
      payment_channel_account_version,
      payment_channel_account,
      payment_channel,
      supplier_connection_version,
      supplier,
      console_session,
      audit_event,
      role_permission,
      user_role,
      permission,
      role,
      merchant_app,
      console_user,
      merchant,
      agent,
      channel_partner
    RESTART IDENTITY CASCADE
  `);
}

async function seedSocketRuntimeData() {
  const rootAgentId = '1';
  merchantId = '10001';
  merchantAppId = randomUUID();
  productId = randomUUID();
  const platformUserId = '1';
  const merchantUserId = '2';
  const agentUserId = '3';
  const configuratorUserId = '4';
  const approverUserId = '5';
  const transferRecorderUserId = '6';
  const initialMerchantProductId = randomUUID();
  const pricingVersionId = randomUUID();
  settlementOrderId = randomUUID();
  const orderEventId = randomUUID();
  const now = new Date();
  const passwordHash = await hashConsolePassword(socketPassword);

  await pool.query(
    `INSERT INTO agent (id, agent_no, display_name, status)
     VALUES ($1, 'socket-root', 'Socket Root Agent', 'active')`,
    [rootAgentId],
  );
  await pool.query(
    `INSERT INTO merchant (id, merchant_no, display_name, agent_id, payout_enabled, status)
     VALUES ($1, '10001', 'Socket Merchant', $2, true, 'active')`,
    [merchantId, rootAgentId],
  );
  await pool.query(
    `INSERT INTO merchant_app (id, merchant_id, app_id, display_name, api_key_hash, signing_key_version, status)
     VALUES ($1, $2, 'socket-e2e-app', 'Socket E2E application', $3, 'socket-v1', 'active')`,
    [merchantAppId, merchantId, digestApiKey(socketApiKey)],
  );
  await pool.query(
    `INSERT INTO product (id, product_code, display_name, payment_method, status)
     VALUES ($1, 'socket-product', 'Socket Product', 'scan', 'active')`,
    [productId],
  );
  await pool.query(
    `INSERT INTO merchant_product (id, merchant_id, product_id, min_amount_fen, max_amount_fen, status)
     VALUES ($1, $2, $3, 100, 1000000, 'active')`,
    [initialMerchantProductId, merchantId, productId],
  );

  await pool.query(
    `INSERT INTO console_user (id, login_name, password_hash, subject_type, merchant_id, agent_id, status)
     VALUES
       ($1, 'socket-platform', $7, 'platform', NULL, NULL, 'active'),
       ($2, 'socket-merchant-user', $7, 'merchant', $8, NULL, 'active'),
       ($3, 'socket-agent-user', $7, 'agent', NULL, $9, 'active'),
       ($4, 'socket-configurator', $7, 'platform', NULL, NULL, 'active'),
       ($5, 'socket-approver', $7, 'platform', NULL, NULL, 'active'),
       ($6, 'socket-transfer-recorder', $7, 'platform', NULL, NULL, 'active')`,
    [platformUserId, merchantUserId, agentUserId, configuratorUserId, approverUserId, transferRecorderUserId, passwordHash, merchantId, rootAgentId],
  );

  const rolePermissions = {
    platform: ['product:read', 'supplier:read', 'channel:read'],
    merchant: [
      'merchant:application:read',
      'merchant:product:read',
      'merchant:order:read',
      'merchant:payout:read',
      'merchant:payout:withdraw',
    ],
    agent: ['agent:subagent:read', 'agent:merchant:read', 'agent:order:read', 'agent:statistics:read'],
    configurator: [
      'product:read',
      'product:configure',
      'channel:read',
      'channel:configure',
      'channel:activate',
      'settlement:destination:configure',
    ],
    approver: [
      'settlement:read',
      'settlement:application:approve',
      'settlement:application:cancel',
      'settlement:transfer:confirm',
      'settlement:refund:write',
    ],
    transferRecorder: ['settlement:transfer:record'],
  };
  const users = {
    platform: platformUserId,
    merchant: merchantUserId,
    agent: agentUserId,
    configurator: configuratorUserId,
    approver: approverUserId,
    transferRecorder: transferRecorderUserId,
  } as const;
  const subjectTypes = {
    platform: 'platform',
    merchant: 'merchant',
    agent: 'agent',
    configurator: 'platform',
    approver: 'platform',
    transferRecorder: 'platform',
  } as const;

  for (const subject of Object.keys(rolePermissions) as Array<keyof typeof rolePermissions>) {
    const permissions = rolePermissions[subject];
    const roleId = randomUUID();
    await pool.query(
      `INSERT INTO role (id, code, display_name, subject_type)
       VALUES ($1, $2, $3, $4)`,
      [roleId, subject === 'configurator' ? 'platform.operations' : `socket-${subject}`, `Socket ${subject}`, subjectTypes[subject]],
    );
    await pool.query('INSERT INTO user_role (user_id, role_id) VALUES ($1, $2)', [users[subject], roleId]);
    for (const permissionCode of permissions) {
      await pool.query(
        `INSERT INTO permission (code, display_name) VALUES ($1, $2) ON CONFLICT (code) DO NOTHING`,
        [permissionCode, permissionCode],
      );
      await pool.query('INSERT INTO role_permission (role_id, permission_code) VALUES ($1, $2)', [roleId, permissionCode]);
    }
  }

  await pool.query(
    `INSERT INTO merchant_product_pricing_version (
      id, merchant_product_id, version, merchant_rate_bps, merchant_fixed_fee_fen,
      rounding_mode, effective_from, status, created_by_user_id, published_by_user_id, published_at
    ) VALUES ($1, $2, 1, 1500, 0, 'half_up', $3, 'published', $4, $5, $3)`,
    [pricingVersionId, initialMerchantProductId, now, configuratorUserId, configuratorUserId],
  );
  await pool.query(
    `INSERT INTO payment_order_registry (order_id, merchant_id, app_id, merchant_order_no, request_fingerprint)
     VALUES ($1, $2, $3, 'socket-settlement-order', repeat('a', 64))`,
    [settlementOrderId, merchantId, merchantAppId],
  );
  await pool.query(
    `INSERT INTO payment_order (
      id, created_at, merchant_id, app_id, merchant_order_no, product_code, amount_fen, currency,
      notify_url, order_status, notification_status, reconciliation_status, repair_status, updated_at,
      product_id, merchant_pricing_version_id, merchant_rate_bps, merchant_fixed_fee_fen,
      merchant_rounding_mode, merchant_fee_fen, merchant_settlement_fen
    ) VALUES (
      $1, $2, $3, $4, 'socket-settlement-order', 'socket-product', 10000, 'CNY',
      'https://merchant.example.test/socket-notify', 'paid', 'pending', 'not_started', 'none', $2,
      $5, $6, 1500, 0, 'half_up', 1500, 8500
    )`,
    [settlementOrderId, now, merchantId, merchantAppId, productId, pricingVersionId],
  );
  await pool.query(
    `INSERT INTO order_event (id, order_id, merchant_id, event_type, from_status, to_status, source, payload, occurred_at)
     VALUES ($1, $2, $3, 'channel_callback_paid', 'awaiting_payment', 'paid', 'socket_fixture', '{}'::jsonb, $4)`,
    [orderEventId, settlementOrderId, merchantId, now],
  );
  await pool.query(
    `INSERT INTO merchant_position_entry (
      id, merchant_id, source_order_type, source_order_id, position_side,
      entry_type, signed_amount_fen, source_event_id, occurred_at, created_at
    ) VALUES ($1, $2, 'collection', $3, 'platform_owes_merchant', 'collection_settlement', 8500, $4, $5, $5)`,
    [randomUUID(), merchantId, settlementOrderId, orderEventId, now],
  );
  await pool.query(
    `INSERT INTO merchant_withdrawable_balance (merchant_id, available_amount_fen, updated_at)
     VALUES ($1, 8500, $2)`,
    [merchantId, now],
  );
}

async function startRuntime(mode: ApplicationMode) {
  configureRuntime(mode);
  const app = await createApplication(false, mode);
  activeApps.push(app);
  await app.listen({ host: '127.0.0.1', port: 0 });
  return { app, baseUrl: await app.getUrl() };
}

async function requestJson(
  baseUrl: string,
  path: string,
  options: { body?: unknown; method?: string; token?: string; headers?: Record<string, string> } = {},
) {
  const headers = new Headers(options.headers);
  if (options.token) {
    headers.set('authorization', `Bearer ${options.token}`);
  }
  if (options.body !== undefined) {
    headers.set('content-type', 'application/json');
  }
  const response = await fetch(new URL(path, baseUrl), {
    method: options.method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  return {
    status: response.status,
    headers: response.headers,
    body: (await response.json()) as Record<string, unknown>,
  };
}

function errorCode(body: Record<string, unknown>) {
  return (body.error as Record<string, unknown> | undefined)?.code;
}

function validIntegrationProfile() {
  return {
    version: 4,
    order: {
      request: { fields: [{ target: 'merchant_order_no', source: 'order.merchantOrderNo' }] },
      response: { fields: [{ target: 'payment_url', source: 'response.payment_url' }] },
    },
    query: {
      request: { fields: [{ target: 'provider_order_no', source: 'query.providerOrderNo' }] },
      response: { fields: [{ target: 'payment_status', source: 'response.payment_status' }] },
    },
    callback: {
      fields: [{ target: 'paymentStatus', source: 'callback.payment_status' }],
      event: {
        orderIdField: 'callback.order_no',
        providerEventIdField: 'callback.event_id',
        providerTransactionIdField: 'callback.transaction_id',
        statusField: 'callback.status',
        paidValues: ['SUCCESS'],
        amountFenField: 'callback.amount_fen',
        currencyField: 'callback.currency',
        occurredAtField: 'callback.occurred_at',
        duplicateHandling: 'first_event_wins',
      },
      acknowledgement: { httpStatus: 200, contentType: 'text/plain', body: 'success' },
    },
  };
}

async function login(
  baseUrl: string,
  prefix: '/manage' | '/merchant' | '/agent',
  loginName: string,
  subjectType?: 'platform',
) {
  const response = await requestJson(baseUrl, `/api/v1${prefix}/auth/login`, {
    method: 'POST',
    body: {
      loginName,
      password: socketPassword,
      ...(subjectType ? { subjectType } : {}),
    },
  });
  expect(response.status).toBe(201);
  expect(typeof response.body.accessToken).toBe('string');
  return response.body.accessToken as string;
}

async function enableMfa(
  baseUrl: string,
  prefix: '/manage' | '/merchant' | '/agent',
  token: string,
) {
  const enrolled = await requestJson(baseUrl, `/api/v1${prefix}/auth/mfa/enroll`, {
    method: 'POST',
    token,
    body: { password: socketPassword },
  });
  expect(enrolled.status).toBe(201);
  expect(typeof enrolled.body.secret).toBe('string');
  const code = generateTotpCode(enrolled.body.secret as string);
  const confirmed = await requestJson(baseUrl, `/api/v1${prefix}/auth/mfa/confirm`, {
    method: 'POST',
    token,
    body: { code },
  });
  expect(confirmed.status).toBe(201);
  const verified = await requestJson(baseUrl, `/api/v1${prefix}/auth/mfa/verify`, {
    method: 'POST',
    token,
    body: { code },
  });
  expect(verified.status).toBe(201);
}

async function verifyMfaLifecycle(
  baseUrl: string,
  prefix: '/manage' | '/merchant' | '/agent',
  token: string,
) {
  const loggedOut = await requestJson(baseUrl, `/api/v1${prefix}/auth/logout`, {
    method: 'POST',
    token,
  });
  expect(loggedOut.status).toBe(201);
  const session = await requestJson(baseUrl, `/api/v1${prefix}/auth/me`, { token });
  expect(session.status).toBe(401);
}

describe('runtime socket E2E', () => {
  beforeAll(async () => {
    await pool.query(`
      TRUNCATE cold_data.order_event, cold_data.payment_order,
        console_user, merchant, agent RESTART IDENTITY CASCADE
    `);
    await migrateDatabase(databaseUrl);
  });

  beforeEach(async () => {
    await truncateDatabase();
    await seedSocketRuntimeData();
  });

  afterEach(async () => {
    await Promise.all(activeApps.splice(0).map((app) => app.close()));
  });

  afterAll(async () => {
    await pool.end();
  });

  it('exposes every all-mode controller over a real TCP listener with authenticated subject flows', async () => {
    const { baseUrl } = await startRuntime('all');

    const live = await requestJson(baseUrl, '/api/v1/health/live');
    expect(live.status).toBe(200);
    expect(live.body.status).toBe('ok');
    expect(live.headers.get('x-request-id')).toBeTruthy();

    const ready = await requestJson(baseUrl, '/api/v1/health/ready');
    expect(ready.status).toBe(200);
    expect(ready.body.status).toBe('ok');

    const noMetricsToken = await fetch(new URL('/api/v1/metrics', baseUrl));
    expect(noMetricsToken.status).toBe(401);
    const metrics = await fetch(new URL('/api/v1/metrics', baseUrl), {
      headers: { 'x-metrics-token': 'socket-e2e-metrics-token-with-at-least-32-characters' },
    });
    expect(metrics.status).toBe(200);
    expect(await metrics.text()).toContain('payment_orchestration_http_requests_total');

    const anonymousContext = await requestJson(baseUrl, '/api/v1/access/context');
    expect(anonymousContext.status).toBe(401);
    expect(errorCode(anonymousContext.body)).toBe('MERCHANT_API_KEY_REQUIRED');
    const accessContext = await requestJson(baseUrl, '/api/v1/access/context', {
      headers: { 'x-api-key': socketApiKey },
    });
    expect(accessContext.status).toBe(200);
    expect(accessContext.body).toEqual({ merchantId: Number(merchantId), appId: merchantAppId });

    const rejectedPayment = await requestJson(baseUrl, '/api/v1/payments', {
      method: 'POST',
      headers: { 'x-api-key': socketApiKey },
      body: {
        merchantOrderNo: 'socket-no-persistence',
        amountFen: 10_000,
        currency: 'CNY',
        productCode: 'socket-product',
        notifyUrl: 'https://merchant.example.test/socket-callback',
      },
    });
    expect(rejectedPayment.status).toBe(503);
    expect(errorCode(rejectedPayment.body)).toBe('PERSISTENCE_NOT_READY');
    const rejectedOrderCount = await pool.query<{ count: string }>(
      "SELECT count(*) FROM payment_order WHERE merchant_order_no = 'socket-no-persistence'",
    );
    expect(rejectedOrderCount.rows[0]?.count).toBe('0');

    const platformToken = await login(baseUrl, '/manage', 'socket-platform', 'platform');
    const merchantToken = await login(baseUrl, '/merchant', 'socket-merchant-user');
    const agentToken = await login(baseUrl, '/agent', 'socket-agent-user');

    await Promise.all([
      expect(requestJson(baseUrl, '/api/v1/manage/auth/me', { token: platformToken })).resolves.toMatchObject({ status: 200 }),
      expect(requestJson(baseUrl, '/api/v1/merchant/auth/me', { token: merchantToken })).resolves.toMatchObject({ status: 200 }),
      expect(requestJson(baseUrl, '/api/v1/agent/auth/me', { token: agentToken })).resolves.toMatchObject({ status: 200 }),
    ]);
    // 首次登录签发的会话只用于完成 MFA 绑定；三端必须先走真实 TOTP
    // 绑定和断言，再进入任何业务读取接口。
    await Promise.all([
      enableMfa(baseUrl, '/manage', platformToken),
      enableMfa(baseUrl, '/merchant', merchantToken),
      enableMfa(baseUrl, '/agent', agentToken),
    ]);

    const platformReads = await Promise.all([
      requestJson(baseUrl, '/api/v1/manage/products', { token: platformToken }),
      requestJson(baseUrl, '/api/v1/manage/suppliers', { token: platformToken }),
      requestJson(baseUrl, '/api/v1/manage/channels', { token: platformToken }),
      requestJson(baseUrl, `/api/v1/manage/channels/${randomUUID()}/rate-versions`, { token: platformToken }),
      requestJson(baseUrl, `/api/v1/manage/products/${productId}/channel-routes`, { token: platformToken }),
    ]);
    for (const response of platformReads) {
      expect(response.status).toBe(200);
    }

    const removedMerchantApplicationPortal = await requestJson(baseUrl, '/api/v1/merchant/apps', { token: merchantToken });
    expect(removedMerchantApplicationPortal.status).toBe(404);
    const merchantReads = await Promise.all([
      requestJson(baseUrl, '/api/v1/merchant/products', { token: merchantToken }),
      requestJson(baseUrl, '/api/v1/merchant/orders', { token: merchantToken }),
      requestJson(baseUrl, '/api/v1/merchant/withdrawals/available-balance', { token: merchantToken }),
      requestJson(baseUrl, '/api/v1/merchant/withdrawals/payout-destinations', { token: merchantToken }),
    ]);
    for (const response of merchantReads) {
      expect(response.status).toBe(200);
    }
    const missingMerchantOrder = await requestJson(baseUrl, `/api/v1/merchant/orders/${randomUUID()}`, {
      token: merchantToken,
    });
    expect(missingMerchantOrder.status).toBe(404);

    const agentReads = await Promise.all([
      requestJson(baseUrl, '/api/v1/agent/subagents', { token: agentToken }),
      requestJson(baseUrl, '/api/v1/agent/merchants', { token: agentToken }),
      requestJson(baseUrl, '/api/v1/agent/orders', { token: agentToken }),
      requestJson(baseUrl, '/api/v1/agent/collection-statistics', { token: agentToken }),
    ]);
    for (const response of agentReads) {
      expect(response.status).toBe(200);
    }
    const missingAgentOrder = await requestJson(baseUrl, `/api/v1/agent/orders/${randomUUID()}`, {
      token: agentToken,
    });
    expect(missingAgentOrder.status).toBe(404);

    const modeStatuses = await Promise.all([
      requestJson(baseUrl, '/api/v1/manage/status'),
      requestJson(baseUrl, '/api/v1/merchant/status'),
      requestJson(baseUrl, '/api/v1/agent/status'),
      requestJson(baseUrl, '/api/v1/task/status'),
    ]);
    expect(modeStatuses.map((response) => response.status)).toEqual([200, 200, 200, 200]);
    expect(modeStatuses.slice(0, 3).map((response) => response.body)).toEqual([
      { status: 'ok' },
      { status: 'ok' },
      { status: 'ok' },
    ]);
    expect(modeStatuses[3].body).toMatchObject({
      merchantNotification: { automaticAttemptLimit: 53, enabled: false },
      coldArchive: { enabled: false },
    });

    await verifyMfaLifecycle(baseUrl, '/manage', platformToken);
    await verifyMfaLifecycle(baseUrl, '/merchant', merchantToken);
    await verifyMfaLifecycle(baseUrl, '/agent', agentToken);
  });

  it('persists every management and settlement write workflow through the real TCP boundary', async () => {
    const { baseUrl } = await startRuntime('all');
    const configuratorToken = await login(baseUrl, '/manage', 'socket-configurator', 'platform');
    const approverToken = await login(baseUrl, '/manage', 'socket-approver', 'platform');
    const recorderToken = await login(baseUrl, '/manage', 'socket-transfer-recorder', 'platform');
    const merchantToken = await login(baseUrl, '/merchant', 'socket-merchant-user');
    await enableMfa(baseUrl, '/manage', configuratorToken);
    await enableMfa(baseUrl, '/manage', approverToken);
    await enableMfa(baseUrl, '/manage', recorderToken);
    await enableMfa(baseUrl, '/merchant', merchantToken);

    const createdProduct = await requestJson(baseUrl, '/api/v1/manage/products', {
      method: 'POST',
      token: configuratorToken,
      body: {
        productCode: 'socket-workflow-product',
        displayName: 'Socket workflow product',
        paymentMethod: 'scan',
        reason: 'Create product through the TCP E2E workflow',
      },
    });
    expect(createdProduct.status).toBe(201);
    const workflowProductId = createdProduct.body.id as string;
    const enabledProduct = await requestJson(baseUrl, '/api/v1/manage/merchant-products', {
      method: 'POST',
      token: configuratorToken,
      body: {
        merchantId,
        productCode: 'socket-workflow-product',
        minAmountFen: 100,
        maxAmountFen: 1_000_000,
        reason: 'Enable socket workflow product for the merchant',
      },
    });
    expect(enabledProduct.status).toBe(201);
    const workflowMerchantProductId = enabledProduct.body.id as string;
    const publishedPricing = await requestJson(
      baseUrl,
      `/api/v1/manage/merchant-products/${workflowMerchantProductId}/pricing-versions`,
      {
        method: 'POST',
        token: configuratorToken,
        body: {
          merchantRateBps: 1500,
          merchantFixedFeeFen: 0,
          roundingMode: 'half_up',
          reason: 'Publish configurable merchant operating fee version',
        },
      },
    );
    expect(publishedPricing.status).toBe(201);
    expect(publishedPricing.body).toMatchObject({ status: 'published' });
    const removedProductApprovalEndpoint = await requestJson(
      baseUrl,
      `/api/v1/manage/merchant-products/${workflowMerchantProductId}/pricing-versions/1/publish`,
      { method: 'POST', token: approverToken, body: { reason: 'No non-settlement approval endpoint may remain' } },
    );
    expect(removedProductApprovalEndpoint.status).toBe(404);

    const supplier = await requestJson(baseUrl, '/api/v1/manage/suppliers', {
      method: 'POST',
      token: configuratorToken,
      body: {
        supplierCode: 'socket-supplier',
        displayName: 'Socket supplier',
        reason: 'Create supplier through the TCP E2E workflow',
      },
    });
    expect(supplier.status).toBe(201);
    const supplierId = supplier.body.id as string;
    const draftedConnection = await requestJson(baseUrl, `/api/v1/manage/suppliers/${supplierId}/connection-versions`, {
      method: 'POST',
      token: configuratorToken,
      body: {
        credentialRef: 'vault://socket/supplier/credential',
        orderEndpoint: 'https://supplier.socket-e2e.example/order',
        queryEndpoint: 'https://supplier.socket-e2e.example/query',
        integrationProfile: validIntegrationProfile(),
        callbackSourceIps: ['172.18.0.10'],
        reason: 'Save an exact-IP supplier integration draft',
      },
    });
    expect(draftedConnection.status).toBe(201);
    expect(draftedConnection.body).toMatchObject({ status: 'draft', callbackSourceIps: ['172.18.0.10'] });
    const activatedConnection = await requestJson(baseUrl, `/api/v1/manage/suppliers/${supplierId}/connection-versions/1/activate`, {
      method: 'POST',
      token: configuratorToken,
      body: { reason: 'Enable the fixed-IP supplier connection through TCP E2E' },
    });
    expect(activatedConnection.status).toBe(201);
    expect(activatedConnection.body).toMatchObject({ status: 'published' });
    const connection = await pool.query<{ id: string }>(
      'SELECT id FROM supplier_connection_version WHERE supplier_id = $1 AND version = 1',
      [supplierId],
    );
    const supplierConnectionVersionId = connection.rows[0]?.id;
    expect(supplierConnectionVersionId).toEqual(expect.any(String));
    const channelPartner = await requestJson(baseUrl, '/api/v1/manage/channels/partners', {
      method: 'POST',
      token: configuratorToken,
      body: {
        displayName: 'Socket channel partner',
        reason: 'Create the channel owner through the TCP E2E workflow',
      },
    });
    expect(channelPartner.status).toBe(201);
    const channelPartnerId = channelPartner.body.id as string;
    const channel = await requestJson(baseUrl, '/api/v1/manage/channels', {
      method: 'POST',
      token: configuratorToken,
      body: {
        supplierId,
        channelPartnerId,
        channelCode: 'socket-channel',
        displayName: 'Socket channel',
        externalChannelCode: 'socket_channel',
        supplierConnectionVersionId,
        credentialRef: 'vault://socket/channel/account',
        amountRuleType: 'range',
        minAmountFen: 100,
        maxAmountFen: 1_000_000,
        costRateBps: 1000,
        costFixedFeeFen: 0,
        merchantOperatingRateBps: 1500,
        merchantOperatingFixedFeeFen: 0,
        agentOperatingRateBps: 0,
        agentOperatingFixedFeeFen: 0,
        reason: 'Create configured supplier channel through TCP E2E',
      },
    });
    expect(channel.status).toBe(201);
    const channelId = channel.body.id as string;
    const configuredRateVersions = await requestJson(baseUrl, `/api/v1/manage/channels/${channelId}/rate-versions`, {
      token: configuratorToken,
    });
    expect(configuredRateVersions.status).toBe(200);
    const channelRatePayload = configuredRateVersions.body as { items?: Array<{ id?: unknown }> };
    const channelAccountVersionId = typeof channelRatePayload.items?.[0]?.id === 'string'
      ? channelRatePayload.items[0].id
      : undefined;
    expect(channelAccountVersionId).toEqual(expect.any(String));
    const publishedRoute = await requestJson(baseUrl, `/api/v1/manage/products/${productId}/channel-routes`, {
      method: 'POST',
      token: configuratorToken,
      body: {
        channelAccountVersionId,
        priority: 100,
        weight: 100,
        reason: 'Publish the account route through TCP E2E',
      },
    });
    expect(publishedRoute.status).toBe(201);
    expect(publishedRoute.body).toMatchObject({ status: 'published' });

    const payoutDestination = await requestJson(baseUrl, `/api/v1/manage/merchants/${merchantId}/payout-destinations`, {
      method: 'POST',
      token: configuratorToken,
      body: {
        destinationRef: 'vault://socket/merchant/payout-destination',
        destinationFingerprint: 'b'.repeat(64),
        displayName: 'Socket payout destination',
        reason: 'Configure payout destination through TCP E2E',
      },
    });
    expect(payoutDestination.status).toBe(201);
    expect(payoutDestination.body).toMatchObject({ status: 'published' });
    const payoutDestinationId = payoutDestination.body.id as string;
    const withdrawal = await requestJson(baseUrl, '/api/v1/merchant/withdrawals', {
      method: 'POST',
      token: merchantToken,
      body: {
        withdrawalNo: 'socket-e2e-withdrawal',
        payoutDestinationId,
        amountFen: 3000,
        reason: 'Request immediate withdrawal through TCP E2E',
      },
    });
    expect(withdrawal.status).toBe(201);
    const withdrawalId = withdrawal.body.id as string;
    const approvedSettlement = await requestJson(baseUrl, `/api/v1/manage/settlements/${withdrawalId}/approve`, {
      method: 'POST',
      token: approverToken,
    });
    expect(approvedSettlement.status).toBe(201);
    const confirmedTransfer = await requestJson(baseUrl, `/api/v1/manage/settlements/${withdrawalId}/confirm-transfer`, {
      method: 'POST',
      token: approverToken,
    });
    expect(confirmedTransfer.status).toBe(201);
    const refund = await requestJson(baseUrl, `/api/v1/manage/orders/${settlementOrderId}/refunds`, {
      method: 'POST',
      token: approverToken,
      body: {
        refundReference: 'socket-e2e-refund',
        refundAmountFen: 10000,
        merchantDebitFen: 8500,
        reason: 'Record manual refund through TCP E2E',
      },
    });
    expect(refund.status).toBe(201);

    const persisted = await pool.query<{ products: string; routes: string; withdrawals: string; refunds: string }>(`
      SELECT
        (SELECT count(*)::text FROM product WHERE product_code = 'socket-workflow-product') AS products,
        (SELECT count(*)::text FROM product_channel_route_version WHERE product_id = $1 AND status = 'published') AS routes,
        (SELECT count(*)::text FROM settlement_application WHERE id = $2 AND state = 'manual_transfer_confirmed') AS withdrawals,
        (SELECT count(*)::text FROM collection_refund_record WHERE order_id = $3) AS refunds
    `, [productId, withdrawalId, settlementOrderId]);
    expect(persisted.rows).toEqual([{ products: '1', routes: '1', withdrawals: '1', refunds: '1' }]);
    expect(workflowProductId).toEqual(expect.any(String));
  });

  it('starts each deployable mode on a separate TCP listener and isolates unavailable modules', async () => {
    const cases: Array<{
      mode: ApplicationMode;
      exposedPath: string;
      expectedCode?: string;
      expectedStatus: number;
      hiddenPath: string;
    }> = [
      {
        mode: 'gateway',
        exposedPath: '/api/v1/payments',
        expectedCode: 'MERCHANT_API_KEY_REQUIRED',
        expectedStatus: 401,
        hiddenPath: '/api/v1/manage/status',
      },
      {
        mode: 'manage',
        exposedPath: '/api/v1/manage/status',
        expectedStatus: 200,
        hiddenPath: '/api/v1/payments',
      },
      {
        mode: 'merchant',
        exposedPath: '/api/v1/merchant/status',
        expectedStatus: 200,
        hiddenPath: '/api/v1/manage/status',
      },
      {
        mode: 'agent',
        exposedPath: '/api/v1/agent/status',
        expectedStatus: 200,
        hiddenPath: '/api/v1/merchant/status',
      },
      {
        mode: 'task',
        exposedPath: '/api/v1/task/status',
        expectedStatus: 200,
        hiddenPath: '/api/v1/agent/status',
      },
    ];

    for (const runtime of cases) {
      const { app, baseUrl } = await startRuntime(runtime.mode);
      const exposed = await requestJson(baseUrl, runtime.exposedPath, {
        method: runtime.mode === 'gateway' ? 'POST' : undefined,
      });
      expect(exposed.status).toBe(runtime.expectedStatus);
      if (runtime.expectedCode) {
        expect(errorCode(exposed.body)).toBe(runtime.expectedCode);
      } else if (runtime.mode === 'task') {
        expect(exposed.body).toMatchObject({ merchantNotification: { automaticAttemptLimit: 53 } });
      } else {
        expect(exposed.body).toEqual({ status: 'ok' });
      }
      const hidden = await requestJson(baseUrl, runtime.hiddenPath);
      expect(hidden.status).toBe(404);
      await app.close();
      activeApps = activeApps.filter((candidate) => candidate !== app);
    }
  });
});
