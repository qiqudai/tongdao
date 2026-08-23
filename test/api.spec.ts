import 'dotenv/config';

import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';

import { createApplication } from '../src/app.factory';
import { digestApiKey } from '../src/access/merchant-credential.repository';
import { ApplicationConfigService } from '../src/config/application-config';
import { migrateDatabase } from '../scripts/migrate';

const apiKey = 'test-merchant-api-key-that-is-long-enough-for-validation';
const metricsToken = 'test-metrics-token-that-is-long-enough-for-validation';
const testDatabaseUrl = process.env.TEST_DATABASE_URL;

if (!testDatabaseUrl) {
  throw new Error('TEST_DATABASE_URL is required for API integration tests.');
}

describe('multi-merchant API foundation', () => {
  let app: Awaited<ReturnType<typeof createApplication>>;
  const pool = new Pool({ connectionString: testDatabaseUrl, max: 2 });

  async function clearIdentityRootsBeforeMigration(): Promise<void> {
    await pool.query(`
      TRUNCATE cold_data.order_event, cold_data.payment_order,
        console_user, merchant, agent RESTART IDENTITY CASCADE
    `);
  }

  beforeEach(async () => {
    await clearIdentityRootsBeforeMigration();
    await migrateDatabase(testDatabaseUrl);
    await clearIdentityRootsBeforeMigration();
    await pool.query(
      `INSERT INTO merchant (id, merchant_no, display_name, status)
       VALUES ($1, $2, $3, 'active')`,
      ['10001', '10001', 'API integration merchant'],
    );
    await pool.query(
      `INSERT INTO merchant_app (id, merchant_id, app_id, display_name, api_key_hash, signing_key_version, status)
       SELECT $1, id, $2, $3, $4, $5, 'active'
       FROM merchant
       WHERE merchant_no = '10001'`,
      [randomUUID(), 'app_test', 'API integration app', digestApiKey(apiKey), 'v1'],
    );

    process.env.NODE_ENV = 'test';
    process.env.APP_MODE = 'all';
    delete process.env.PORT;
    process.env.METRICS_TOKEN = metricsToken;
    process.env.MERCHANT_API_KEYS_JSON = JSON.stringify([{ merchantId: '10001', apiKey }]);
    app = await createApplication(false);
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    delete process.env.APP_MODE;
    delete process.env.PORT;
  });

  afterEach(async () => {
    await clearIdentityRootsBeforeMigration();
  });

  it('serves liveness without tenant credentials', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/v1/health/live' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
    expect(response.headers['x-request-id']).toBeTypeOf('string');
  });

  it('rejects a missing merchant API key', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/v1/access/context' });

    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe('MERCHANT_API_KEY_REQUIRED');
  });

  it('rejects client-supplied merchant selection', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/access/context',
      headers: { 'x-api-key': apiKey, 'x-merchant-id': '10099' },
    });

    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('CLIENT_TENANT_SELECTION_FORBIDDEN');
    expect(response.json().error.message).toBe('请求未被接受，请检查输入后重试。');
  });

  it('protects low-cardinality Prometheus metrics with a separate token', async () => {
    const rejected = await app.inject({ method: 'GET', url: '/api/v1/metrics' });
    const accepted = await app.inject({
      method: 'GET',
      url: '/api/v1/metrics',
      headers: { 'x-metrics-token': metricsToken },
    });

    expect(rejected.statusCode).toBe(401);
    expect(rejected.json().error.code).toBe('METRICS_TOKEN_INVALID');
    expect(accepted.statusCode).toBe(200);
    expect(accepted.headers['content-type']).toContain('text/plain');
    expect(accepted.body).toContain('payment_orchestration_http_requests_total');
  });

  it('runs the manage process without exposing gateway payment routes', async () => {
    process.env.APP_MODE = 'manage';
    delete process.env.MERCHANT_API_KEYS_JSON;
    const manageApp = await createApplication(false, 'manage');
    await manageApp.init();

    try {
      const status = await manageApp.inject({ method: 'GET', url: '/api/v1/manage/status' });
      const gatewayRoute = await manageApp.inject({ method: 'POST', url: '/api/v1/payments' });

      expect(manageApp.get(ApplicationConfigService).value).toMatchObject({ mode: 'manage', port: 12309 });
      expect(status.statusCode).toBe(200);
      expect(status.json()).toEqual({ status: 'ok' });
      expect(gatewayRoute.statusCode).toBe(404);
    } finally {
      await manageApp.close();
    }
  });

  it('runs the channel process without exposing the gateway or another portal boundary', async () => {
    process.env.APP_MODE = 'channel';
    delete process.env.MERCHANT_API_KEYS_JSON;
    const channelApp = await createApplication(false, 'channel');
    await channelApp.init();

    try {
      const ownPortalRoute = await channelApp.inject({ method: 'GET', url: '/api/v1/channel/auth/me' });
      const merchantPortalRoute = await channelApp.inject({ method: 'GET', url: '/api/v1/merchant/auth/me' });
      const gatewayRoute = await channelApp.inject({ method: 'POST', url: '/api/v1/payments' });

      expect(channelApp.get(ApplicationConfigService).value).toMatchObject({ mode: 'channel', port: 12307 });
      expect(ownPortalRoute.statusCode).toBe(401);
      expect(merchantPortalRoute.statusCode).toBe(404);
      expect(gatewayRoute.statusCode).toBe(404);
    } finally {
      await channelApp.close();
    }
  });

  it('keeps the task runtime alive for health and metrics but disables scheduled money work', async () => {
    process.env.APP_MODE = 'task';
    const taskApp = await createApplication(false, 'task');
    await taskApp.init();

    try {
      const status = await taskApp.inject({ method: 'GET', url: '/api/v1/task/status' });

      expect(taskApp.get(ApplicationConfigService).value).toMatchObject({ mode: 'task', port: 12311 });
      expect(status.statusCode).toBe(200);
      expect(status.json()).toMatchObject({
        merchantNotification: { automaticAttemptLimit: 53, enabled: false },
        coldArchive: { enabled: false },
      });
    } finally {
      await taskApp.close();
    }
  });

  it('rejects a programmatic runtime mode that disagrees with APP_MODE', async () => {
    await expect(createApplication(false, 'gateway')).rejects.toThrow(
      'Runtime module mode gateway does not match APP_MODE all.',
    );
  });

  it('validates payment input but refuses payment execution without persistence', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/payments',
      headers: { 'x-api-key': apiKey },
      payload: {
        merchantOrderNo: 'merchant-order-001',
        amountFen: 1_050,
        currency: 'cny',
        productCode: 'alipay-web',
        notifyUrl: 'https://merchant.example.test/payment-notify',
      },
    });

    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe('PERSISTENCE_NOT_READY');
  });

  it('rejects non-fen amounts and private callback targets before the execution gate', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/payments',
      headers: { 'x-api-key': apiKey },
      payload: {
        merchantOrderNo: 'merchant-order-invalid-001',
        amountFen: 10.5,
        currency: 'USD',
        productCode: 'alipay-web',
        notifyUrl: 'http://127.0.0.1:8080/payment-notify',
      },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('INVALID_PAYMENT_REQUEST');
  });
});
