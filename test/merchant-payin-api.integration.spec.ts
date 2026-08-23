import 'dotenv/config';

import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Pool } from 'pg';

import { createApplication } from '../src/app.factory';
import { merchantCredentialAssociatedData } from '../src/core/merchant-credential-envelope';
import { signMerchantMd5Fields, verifyMerchantMd5Signature } from '../src/core/merchant-md5-callback';
import { encryptSecret } from '../src/core/secret-envelope';
import { testCredentialKeyId, configureTestConsoleMfa } from './console-mfa.fixture';
import { migrateDatabase } from '../scripts/migrate';

const databaseUrl = process.env.TEST_DATABASE_URL;

if (!databaseUrl) throw new Error('TEST_DATABASE_URL is required for merchant payin API tests.');

const parsedDatabaseUrl = new URL(databaseUrl);
if (!['127.0.0.1', 'localhost', '::1'].includes(parsedDatabaseUrl.hostname) || !parsedDatabaseUrl.pathname.includes('_test')) {
  throw new Error('Merchant payin API tests require a local database whose name contains _test.');
}

describe('merchant payin API contract', () => {
  const pool = new Pool({ connectionString: databaseUrl });
  const signingKey = 'merchant-payin-test-signing-key';
  let app: Awaited<ReturnType<typeof createApplication>>;
  let merchantNo = '';

  function signedBody(fields: Record<string, string | number>) {
    return { ...fields, sign: signMerchantMd5Fields(fields, signingKey).sign };
  }

  async function clearIdentityRootsBeforeMigration(): Promise<void> {
    await pool.query(`
      TRUNCATE cold_data.order_event, cold_data.payment_order,
        console_user, merchant, agent RESTART IDENTITY CASCADE
    `);
  }

  beforeAll(async () => {
    configureTestConsoleMfa();
    process.env.NODE_ENV = 'test';
    process.env.APP_MODE = 'all';
    process.env.LOG_LEVEL = 'fatal';
    process.env.METRICS_TOKEN = 'merchant-payin-api-test-metrics-token-123456';
    process.env.MERCHANT_API_KEYS_JSON = JSON.stringify([{ merchantId: 'unused-for-signed-api', apiKey: 'merchant-payin-api-test-key-that-is-long-enough' }]);
    await clearIdentityRootsBeforeMigration();
    await migrateDatabase(databaseUrl);
    app = await createApplication(false);
    await app.init();
  });

  beforeEach(async () => {
    await pool.query(`
      TRUNCATE
        archive_manifest, outbox_event, merchant_notification_attempt_result, merchant_notification_attempt,
        merchant_notification_schedule, merchant_withdrawable_balance, merchant_position_entry,
        channel_callback_event, order_event, payment_order_registry, payment_order,
        merchant_product_pricing_version, merchant_product, product_channel_route_version, product,
        payment_channel_account_version, payment_channel_account, payment_channel, supplier_connection_version,
        supplier, console_session, audit_event, role_permission, user_role, permission, role,
        merchant_app_network_allowlist, merchant_app, console_user, merchant, agent
      RESTART IDENTITY CASCADE
    `);
    const merchantId = '10001';
    const applicationId = randomUUID();
    merchantNo = merchantId;
    const encryptionKey = Buffer.alloc(32, 47);
    const envelope = encryptSecret(signingKey, encryptionKey, merchantCredentialAssociatedData(applicationId, 'signing_key'));
    await pool.query(
      `INSERT INTO merchant (id, merchant_no, display_name, status)
       VALUES ($1, $2, 'Merchant payin API test', 'active')`,
      [merchantId, merchantNo],
    );
    await pool.query(
      `INSERT INTO merchant_app (
        id, merchant_id, app_id, display_name, api_key_hash,
        signing_key_ciphertext, signing_key_iv, signing_key_tag, signing_key_encryption_key_id,
        signing_key_version, status
      ) VALUES ($1, $2, 'merchant-payin-api-test-app', 'Merchant payin API test app', $3,
        $4, $5, $6, $7, 'md5-v1', 'active')`,
      [applicationId, merchantId, 'a'.repeat(64), envelope.ciphertext, envelope.initializationVector, envelope.authenticationTag, testCredentialKeyId],
    );
  });

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it('returns a signed, documented balance response without prepayment data', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/merchant/balance',
      payload: signedBody({ mchId: merchantNo, reqTime: 1_752_000_000_000 }),
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body).toMatchObject({
      code: 0,
      message: 'success',
      data: { mchId: merchantNo, balance: '0.00', bond: '0.00', zbond: '0.00' },
      sign: expect.stringMatching(/^[0-9a-f]{32}$/),
    });
    expect(verifyMerchantMd5Signature({ ...body.data, sign: body.sign }, signingKey)).toBe(true);
  });

  it('rejects a forged signature before revealing merchant data', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/merchant/balance',
      payload: { mchId: merchantNo, reqTime: 1_752_000_000_000, sign: '0'.repeat(32) },
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ code: 401, message: 'request rejected' });
  });

  it('validates a signed pay request but remains failure-closed before agent execution exists', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/merchant/pay',
      payload: signedBody({
        mchId: merchantNo,
        wayCode: '8000',
        subject: 'Merchant payin API test',
        outTradeNo: `ORDER${Date.now()}`,
        amount: 100,
        clientIp: '198.51.100.10',
        notifyUrl: 'https://merchant.example.test/notify',
        reqTime: 1_752_000_000_000,
      }),
    });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ code: 503, message: 'Payment execution is disabled until agent order dispatch and callback validation are configured.' });
  });
});
