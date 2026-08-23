import 'dotenv/config';

import { BadRequestException, ConflictException, ForbiddenException, ServiceUnavailableException, UnauthorizedException, UnprocessableEntityException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Pool } from 'pg';

import { createApplication } from '../src/app.factory';
import { ApplicationConfigService } from '../src/config/application-config';
import { MerchantAccessService } from '../src/access/merchant-access.service';
import { MerchantCredentialRepository } from '../src/access/merchant-credential.repository';
import { MerchantProductPricingRepository } from '../src/payments/merchant-product-pricing.repository';
import { AgentSettlementService } from '../src/agent/agent-settlement.service';
import { PaymentCallbackSettlementService } from '../src/payments/payment-callback-settlement.service';
import { AgentCallbackIngressService } from '../src/payments/agent-callback-ingress.service';
import { PaymentOrderRepository } from '../src/payments/payment-order.repository';
import { PaymentRegistrationService } from '../src/payments/payment-registration.service';
import { PaymentRouteSelectionRepository } from '../src/payments/payment-route-selection.repository';
import { MerchantTestOrderAdapter } from '../src/merchant/merchant-test-order.adapter';
import { PostgresService } from '../src/persistence/postgres.service';
import { migrateDatabase } from '../scripts/migrate';

function readOrderTestDatabaseUrl(): string {
  const databaseUrl = process.env.ORDER_TEST_DATABASE_URL;

  if (!databaseUrl) {
    throw new Error('ORDER_TEST_DATABASE_URL is required. Payment order tests never use an in-memory store.');
  }

  const parsed = new URL(databaseUrl);
  if (!['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname) || !parsed.pathname.endsWith('_test')) {
    throw new Error('ORDER_TEST_DATABASE_URL must target a local database whose name ends in _test.');
  }

  return databaseUrl;
}

const originalEnvironment = {
  nodeEnv: process.env.NODE_ENV,
  appMode: process.env.APP_MODE,
  logLevel: process.env.LOG_LEVEL,
  metricsToken: process.env.METRICS_TOKEN,
  merchantApiKeys: process.env.MERCHANT_API_KEYS_JSON,
  testDatabaseUrl: process.env.TEST_DATABASE_URL,
};

function restoreEnvironment(): void {
  const values = {
    NODE_ENV: originalEnvironment.nodeEnv,
    APP_MODE: originalEnvironment.appMode,
    LOG_LEVEL: originalEnvironment.logLevel,
    METRICS_TOKEN: originalEnvironment.metricsToken,
    MERCHANT_API_KEYS_JSON: originalEnvironment.merchantApiKeys,
    TEST_DATABASE_URL: originalEnvironment.testDatabaseUrl,
  };

  for (const [name, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
}

describe('payment-order registration transaction', () => {
  const databaseUrl = readOrderTestDatabaseUrl();
  const pool = new Pool({ connectionString: databaseUrl, max: 4 });
  const postgres = new PostgresService({ value: { databaseUrl } } as ApplicationConfigService);
  const registration = new PaymentRegistrationService(
    new PaymentOrderRepository(postgres, new MerchantProductPricingRepository(), new PaymentRouteSelectionRepository()),
  );
  const callbackSettlement = new PaymentCallbackSettlementService(postgres);
  const agentCallbackIngress = new AgentCallbackIngressService(postgres, callbackSettlement);
  const agentSettlement = new AgentSettlementService(postgres);
  let app: Awaited<ReturnType<typeof createApplication>>;
  let merchantId: string;
  let appId: string;
  let merchantProductId: string;
  let productId: string;
  let pricingCreatorUserId: string;
  let pricingPublisherUserId: string;
  let routeVersionId: string;
  let supplierConnectionVersionId: string;

  const request = {
    merchantOrderNo: 'merchant-order-001',
    amountFen: 1_050,
    currency: 'CNY' as const,
    productCode: 'alipay-web',
    notifyUrl: 'https://merchant.example.test/payment-notify',
  };

  async function registerAwaitingPaymentOrder() {
    const registered = await registration.register({ merchantId, appId }, request);
    await pool.query("UPDATE payment_order SET order_status = 'awaiting_payment' WHERE id = $1", [registered.platformOrderId]);
    return registered;
  }

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.APP_MODE = 'all';
    process.env.LOG_LEVEL = 'fatal';
    process.env.METRICS_TOKEN = 'payment-order-agent-callback-test-metrics-token';
    process.env.MERCHANT_API_KEYS_JSON = JSON.stringify([{ merchantId: 'unused-agent-callback-test', apiKey: 'payment-order-agent-callback-test-key-that-is-long-enough' }]);
    process.env.TEST_DATABASE_URL = databaseUrl;
    await migrateDatabase(databaseUrl);
    app = await createApplication(false);
    await app.init();
  });

  beforeEach(async () => {
    await pool.query(`
      TRUNCATE archive_manifest, outbox_event, merchant_finance_entry, partner_finance_entry,
        merchant_withdrawable_balance, partner_withdrawable_balance, order_event, payment_order_registry,
        payment_order, merchant_product_pricing_version, merchant_product, product,
        product_channel_route_version, supplier_connection_version, supplier,
        console_session, audit_event, user_role, role_permission, permission, role,
        merchant_app, console_user, merchant, agent, channel_partner RESTART IDENTITY CASCADE
    `);
    await pool.query(`
      INSERT INTO agent_settlement_policy (singleton, minimum_settlement_fen)
      VALUES (true, 100)
      ON CONFLICT (singleton) DO UPDATE SET minimum_settlement_fen = EXCLUDED.minimum_settlement_fen
    `);
    // Core identities are integers since migration 053. Immutable payment
    // resources (applications, products, routes and orders) remain UUIDs.
    merchantId = '10001';
    appId = randomUUID();
    pricingCreatorUserId = '1';
    pricingPublisherUserId = '2';
    await pool.query(
      `INSERT INTO console_user (id, login_name, subject_type, password_hash, status)
       VALUES
         ($1, 'pricing_creator', 'platform', 'test-only-hash', 'active'),
         ($2, 'pricing_publisher', 'platform', 'test-only-hash', 'active')`,
      [pricingCreatorUserId, pricingPublisherUserId],
    );
    await pool.query(
      `INSERT INTO merchant (id, merchant_no, display_name, status)
       VALUES ($1, $2, $3, 'active')`,
      [merchantId, merchantId, 'Payment order test merchant'],
    );
    await pool.query(
      `INSERT INTO merchant_app (id, merchant_id, app_id, display_name, api_key_hash, signing_key_version, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'active')`,
      [appId, merchantId, `app_${randomUUID()}`, 'Payment order test app', 'a'.repeat(64), 'v1'],
    );
    productId = randomUUID();
    merchantProductId = randomUUID();
    await pool.query(
      `INSERT INTO product (id, product_code, display_name, payment_method, status)
       VALUES ($1, $2, $3, $4, 'active')`,
      [productId, request.productCode, 'Alipay Web', 'scan',],
    );
    await pool.query(
      `INSERT INTO merchant_product (id, merchant_id, product_id, min_amount_fen, max_amount_fen, status)
       VALUES ($1, $2, $3, $4, $5, 'active')`,
      [merchantProductId, merchantId, productId, 100, 1_000_000],
    );
    await pool.query(
      `INSERT INTO merchant_product_pricing_version (
        id, merchant_product_id, version, merchant_rate_bps, merchant_fixed_fee_fen,
        rounding_mode, effective_from, status, created_by_user_id, published_by_user_id, published_at
      ) VALUES ($1, $2, 1, 250, 1, 'half_up', '2020-01-01T00:00:00.000Z', 'published', $3, $4, now())`,
      [randomUUID(), merchantProductId, pricingCreatorUserId, pricingPublisherUserId],
    );
    const supplierId = randomUUID();
    supplierConnectionVersionId = randomUUID();
    routeVersionId = randomUUID();
    await pool.query(
      `INSERT INTO supplier (id, supplier_code, display_name, status)
       VALUES ($1, $2, 'Payment order route supplier', 'active')`,
      [supplierId, `supplier_${randomUUID()}`],
    );
    await pool.query(
      `INSERT INTO supplier_connection_version (
        id, supplier_id, version, credential_ref, order_endpoint, query_endpoint,
        integration_profile, callback_source_ips, profile_checksum, status, created_by_user_id, published_by_user_id, published_at
      ) VALUES (
        $1, $2, 1, 'vault://payment-order-test/credential', 'https://supplier.example.test/order',
        'https://supplier.example.test/query',
        '{"version":4,"callback":{"event":{"orderIdField":"callback.order_id","providerEventIdField":"callback.event_id","providerTransactionIdField":"callback.transaction_id","statusField":"callback.status","paidValues":["SUCCESS"],"amountFenField":"callback.amount_fen","currencyField":"callback.currency","occurredAtField":"callback.occurred_at"},"acknowledgement":{"httpStatus":200,"contentType":"text/plain","body":"SUCCESS"}}}'::jsonb,
        ARRAY['172.18.0.10'::inet], repeat('a', 64),
        'published', $3, $4, now()
      )`,
      [supplierConnectionVersionId, supplierId, pricingCreatorUserId, pricingPublisherUserId],
    );
    await pool.query(
      `INSERT INTO product_channel_route_version (
        id, product_id, supplier_connection_version_id, version, priority, weight,
        status, created_by_user_id, published_by_user_id, published_at
      ) VALUES ($1, $2, $3, 1, 100, 100, 'published', $4, $5, now())`,
      [routeVersionId, productId, supplierConnectionVersionId, pricingCreatorUserId, pricingPublisherUserId],
    );
  });

  afterAll(async () => {
    try {
      await app.close();
      await postgres.onApplicationShutdown();
      await pool.end();
    } finally {
      restoreEnvironment();
    }
  });

  it('writes registry, order, immutable event and outbox together', async () => {
    const result = await registration.register({ merchantId, appId }, request);
    const orderRows = await pool.query<{
      id: string;
      amount_fen: string;
      currency: string;
      order_status: string;
      notification_status: string;
      merchant_rate_bps: number;
      merchant_fixed_fee_fen: string;
      merchant_rounding_mode: string;
      merchant_fee_fen: string;
      merchant_settlement_fen: string;
      selected_route_version_id: string;
      selected_supplier_connection_version_id: string;
      selected_channel_account_version_id: string | null;
      routing_snapshot: {
        selectorVersion: number;
        routeVersionId: string;
        supplierConnectionVersionId: string;
        channelAccountVersionId: string | null;
      };
    }>(`
      SELECT id, amount_fen, currency, order_status, notification_status,
             merchant_rate_bps, merchant_fixed_fee_fen, merchant_rounding_mode,
             merchant_fee_fen, merchant_settlement_fen, selected_route_version_id,
             selected_supplier_connection_version_id, selected_channel_account_version_id, routing_snapshot
      FROM payment_order
    `);
    const eventRows = await pool.query<{ event_type: string; to_status: string }>(
      'SELECT event_type, to_status FROM order_event',
    );
    const outboxRows = await pool.query<{ event_type: string; state: string }>(
      'SELECT event_type, state FROM outbox_event',
    );

    expect(result).toMatchObject({
      platformOrderId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
      merchantOrderNo: request.merchantOrderNo,
      paymentStatus: 'created',
      idempotentReplay: false,
    });
    expect(orderRows.rows).toEqual([{
      id: result.platformOrderId,
      amount_fen: '1050',
      currency: 'CNY',
      order_status: 'created',
      notification_status: 'not_queued',
      merchant_rate_bps: 250,
      merchant_fixed_fee_fen: '1',
      merchant_rounding_mode: 'half_up',
      merchant_fee_fen: '27',
      merchant_settlement_fen: '1023',
      selected_route_version_id: routeVersionId,
      selected_supplier_connection_version_id: supplierConnectionVersionId,
      selected_channel_account_version_id: null,
      routing_snapshot: expect.objectContaining({
        selectorVersion: 2,
        routeVersionId,
        supplierConnectionVersionId,
        channelAccountVersionId: null,
      }),
    }]);
    expect(eventRows.rows).toEqual([{ event_type: 'registered', to_status: 'created' }]);
    expect(outboxRows.rows).toEqual([{ event_type: 'payment.order.registered', state: 'pending' }]);
  });

  it('registers a portal test order through the first active merchant application without executing payment', async () => {
    const adapter = new MerchantTestOrderAdapter(postgres, registration);
    const result = await adapter.register(
      { merchantId },
      {
        amountFen: 1_050,
        merchantOrderNo: 'merchant-portal-test-001',
        notifyUrl: 'https://merchant.example.test/payment-notify',
        productCode: request.productCode,
      },
    );
    const rows = await pool.query<{ app_id: string; order_source: string; order_status: string; source: string }>(`
      SELECT payment_order.app_id::text AS app_id, payment_order.order_source,
             payment_order.order_status, order_event.source
      FROM payment_order
      INNER JOIN order_event ON order_event.order_id = payment_order.id
      WHERE payment_order.id = $1 AND order_event.event_type = 'registered'
    `, [result.platformOrderId]);

    expect(result).toMatchObject({
      merchantOrderNo: 'merchant-portal-test-001',
      paymentStatus: 'created',
      idempotentReplay: false,
    });
    expect(rows.rows).toEqual([{
      app_id: appId,
      order_source: 'manual_test',
      order_status: 'created',
      source: 'merchant_portal_test',
    }]);
  });

  it('trusts only the configured exact Docker callback IP and keeps callback evidence idempotent', async () => {
    const registered = await registerAwaitingPaymentOrder();
    const callback = {
      order_id: registered.platformOrderId,
      event_id: 'agent-event-001',
      transaction_id: 'agent-transaction-001',
      status: 'SUCCESS',
      amount_fen: '1050',
      currency: 'CNY',
      occurred_at: '2026-07-26T12:00:00.000Z',
    };

    await expect(agentCallbackIngress.accept(
      supplierConnectionVersionId,
      '172.18.0.11',
      callback,
    )).rejects.toBeInstanceOf(UnauthorizedException);

    const accepted = await agentCallbackIngress.accept(
      supplierConnectionVersionId,
      '172.18.0.10',
      callback,
    );
    expect(accepted).toMatchObject({
      acknowledgement: { httpStatus: 200, contentType: 'text/plain', body: 'SUCCESS' },
      result: { orderId: registered.platformOrderId, idempotentReplay: false },
    });

    const replay = await agentCallbackIngress.accept(
      supplierConnectionVersionId,
      '172.18.0.10',
      callback,
    );
    expect(replay.result).toMatchObject({ orderId: registered.platformOrderId, idempotentReplay: true });

    const callbackRows = await pool.query<{ count: string }>('SELECT count(*)::text AS count FROM channel_callback_event');
    const paidOrders = await pool.query<{ order_status: string }>('SELECT order_status FROM payment_order WHERE id = $1', [registered.platformOrderId]);
    expect(callbackRows.rows).toEqual([{ count: '1' }]);
    expect(paidOrders.rows).toEqual([{ order_status: 'paid' }]);
  });

  it('enforces the exact callback IP at the public agent callback endpoint before settlement', async () => {
    const registered = await registerAwaitingPaymentOrder();
    const callback = {
      order_id: registered.platformOrderId,
      event_id: 'agent-event-http-001',
      transaction_id: 'agent-transaction-http-001',
      status: 'SUCCESS',
      amount_fen: '1050',
      currency: 'CNY',
      occurred_at: '2026-07-26T12:00:00.000Z',
    };
    const url = `/api/v1/channel-callbacks/${supplierConnectionVersionId}`;

    const malformedConnection = await app.inject({
      method: 'POST',
      url: '/api/v1/channel-callbacks/not-a-uuid',
      payload: callback,
      remoteAddress: '172.18.0.10',
    });
    expect(malformedConnection.statusCode).toBe(401);
    expect(malformedConnection.json()).toMatchObject({
      error: { code: 'CHANNEL_CALLBACK_REJECTED' },
    });

    const denied = await app.inject({ method: 'POST', url, payload: callback, remoteAddress: '172.18.0.11' });
    expect(denied.statusCode).toBe(401);
    expect((await pool.query('SELECT id FROM channel_callback_event')).rowCount).toBe(0);

    const accepted = await app.inject({ method: 'POST', url, payload: callback, remoteAddress: '172.18.0.10' });
    expect(accepted.statusCode).toBe(200);
    expect(accepted.headers['content-type']).toContain('text/plain');
    expect(accepted.body).toBe('SUCCESS');

    const replay = await app.inject({ method: 'POST', url, payload: callback, remoteAddress: '172.18.0.10' });
    expect(replay.statusCode).toBe(200);
    expect(replay.body).toBe('SUCCESS');
    const stored = await pool.query<{ source_ip: string }>('SELECT source_ip::text AS source_ip FROM channel_callback_event');
    expect(stored.rows).toEqual([{ source_ip: '172.18.0.10/32' }]);
  });

  it('enforces the application callback hostname and port allowlist before any payment order write', async () => {
    await pool.query(
      `INSERT INTO merchant_app_network_allowlist (
        id, app_id, entry_kind, source_ip, hostname, port, created_by_user_id
      ) VALUES ($1, $2, 'callback_host_port', NULL, 'callbacks.merchant.example', 443, $3)`,
      [randomUUID(), appId, pricingCreatorUserId],
    );
    const restrictedRegistration = new PaymentRegistrationService(
      new PaymentOrderRepository(postgres, new MerchantProductPricingRepository(), new PaymentRouteSelectionRepository()),
      new MerchantAccessService(
        { value: { merchantCredentials: [] } } as unknown as ApplicationConfigService,
        new MerchantCredentialRepository(postgres),
      ),
    );

    await expect(restrictedRegistration.register(
      { merchantId, appId },
      { ...request, notifyUrl: 'https://unapproved.merchant.example/payment-notify' },
    )).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'MERCHANT_CALLBACK_TARGET_NOT_ALLOWED' }),
    });
    const rejectedCounts = await pool.query<{ registry_count: string; order_count: string }>(`
      SELECT
        (SELECT count(*) FROM payment_order_registry) AS registry_count,
        (SELECT count(*) FROM payment_order) AS order_count
    `);
    expect(rejectedCounts.rows).toEqual([{ registry_count: '0', order_count: '0' }]);

    const accepted = await restrictedRegistration.register(
      { merchantId, appId },
      {
        ...request,
        merchantOrderNo: 'merchant-order-allowlisted-callback',
        notifyUrl: 'https://callbacks.merchant.example/payment-notify',
      },
    );
    expect(accepted.idempotentReplay).toBe(false);
  });

  it('collapses concurrent identical registrations to one durable order', async () => {
    const results = await Promise.all(Array.from({ length: 20 }, () => registration.register({ merchantId, appId }, request)));
    const ids = new Set(results.map((result) => result.platformOrderId));
    const registryCount = await pool.query<{ count: string }>('SELECT count(*) FROM payment_order_registry');
    const orderCount = await pool.query<{ count: string }>('SELECT count(*) FROM payment_order');
    const eventCount = await pool.query<{ count: string }>('SELECT count(*) FROM order_event');
    const outboxCount = await pool.query<{ count: string }>('SELECT count(*) FROM outbox_event');

    expect(ids.size).toBe(1);
    expect(results.filter((result) => !result.idempotentReplay)).toHaveLength(1);
    expect(registryCount.rows[0]?.count).toBe('1');
    expect(orderCount.rows[0]?.count).toBe('1');
    expect(eventCount.rows[0]?.count).toBe('1');
    expect(outboxCount.rows[0]?.count).toBe('1');
  });

  it('uses a valid merchant-scoped published route instead of platform-default routes for later orders', async () => {
    const scopedSupplierId = randomUUID();
    const scopedConnectionId = randomUUID();
    const scopedRouteId = randomUUID();
    await pool.query(
      `INSERT INTO supplier (id, supplier_code, display_name, status)
       VALUES ($1, $2, 'Merchant-scoped route supplier', 'active')`,
      [scopedSupplierId, `supplier_${randomUUID()}`],
    );
    await pool.query(
      `INSERT INTO supplier_connection_version (
        id, supplier_id, version, credential_ref, order_endpoint, query_endpoint,
        integration_profile, profile_checksum, status, created_by_user_id, published_by_user_id, published_at
      ) VALUES (
        $1, $2, 1, 'vault://payment-order-test/scoped-credential', 'https://scoped.example.test/order',
        'https://scoped.example.test/query', '{"version":1}'::jsonb, repeat('b', 64),
        'published', $3, $4, now()
      )`,
      [scopedConnectionId, scopedSupplierId, pricingCreatorUserId, pricingPublisherUserId],
    );
    await pool.query(
      `INSERT INTO product_channel_route_version (
        id, product_id, merchant_id, supplier_connection_version_id, version, priority, weight,
        status, created_by_user_id, published_by_user_id, published_at
      ) VALUES ($1, $2, $3, $4, 1, 900, 1, 'published', $5, $6, now())`,
      [scopedRouteId, productId, merchantId, scopedConnectionId, pricingCreatorUserId, pricingPublisherUserId],
    );

    const result = await registration.register(
      { merchantId, appId },
      { ...request, merchantOrderNo: 'merchant-order-scoped-route' },
    );
    const selected = await pool.query<{
      selected_route_version_id: string;
      selected_supplier_connection_version_id: string;
    }>('SELECT selected_route_version_id, selected_supplier_connection_version_id FROM payment_order WHERE id = $1', [result.platformOrderId]);
    expect(selected.rows).toEqual([{
      selected_route_version_id: scopedRouteId,
      selected_supplier_connection_version_id: scopedConnectionId,
    }]);
  });

  it('uses an amount-eligible published channel-account route and snapshots its immutable cost parameters', async () => {
    const agentId = '1';
    const channelPartnerId = '1';
    const channelId = randomUUID();
    const channelCode = 'channel-account-test';
    const fixedAccountId = randomUUID();
    const rangeAccountId = randomUUID();
    const fixedAccountVersionId = randomUUID();
    const rangeAccountVersionId = randomUUID();
    const fixedRouteId = randomUUID();
    const rangeRouteId = randomUUID();

    await pool.query(
      `INSERT INTO agent (id, agent_no, display_name, status)
       VALUES ($1, 'channel-account-agent', 'Channel account agent', 'active')`,
      [agentId],
    );
    await pool.query('UPDATE merchant SET agent_id = $2 WHERE id = $1', [merchantId, agentId]);
    await pool.query(
      `INSERT INTO channel_partner (id, channel_partner_no, display_name, status)
       VALUES ($1, 'channel-partner-test', 'Channel partner test', 'active')`,
      [channelPartnerId],
    );

    await pool.query(
      `INSERT INTO payment_channel (
        id, supplier_id, channel_partner_id, channel_code, display_name, external_channel_code, status
      )
       SELECT $1, supplier_id, $2, $3, 'Internal account test channel', 'internal-account-test', 'active'
       FROM supplier_connection_version WHERE id = $4`,
      [channelId, channelPartnerId, channelCode, supplierConnectionVersionId],
    );
    await pool.query(
      `INSERT INTO payment_channel_account (id, channel_id, account_code, display_name, status)
       VALUES
         ($1, $3, 'fixed-account', 'Fixed amount account', 'active'),
         ($2, $3, 'range-account', 'Range amount account', 'active')`,
      [fixedAccountId, rangeAccountId, channelId],
    );
    await pool.query(
      `INSERT INTO payment_channel_account_version (
        id, channel_account_id, supplier_connection_version_id, version, credential_ref,
        amount_rule_type, fixed_amounts_fen, min_amount_fen, max_amount_fen,
        cost_rate_bps, cost_fixed_fee_fen, merchant_operating_rate_bps, merchant_operating_fixed_fee_fen,
        agent_operating_rate_bps, agent_operating_fixed_fee_fen,
        status, created_by_user_id, published_by_user_id, published_at
      ) VALUES
        ($1, $3, $5, 1, 'vault://payment-order-test/fixed-account', 'fixed', ARRAY[3000]::bigint[], NULL, NULL,
         100, 2, 300, 0, 50, 0, 'published', $6, $7, now()),
        ($2, $4, $5, 1, 'vault://payment-order-test/range-account', 'range', ARRAY[]::bigint[], 100, 2000,
         150, 3, 300, 0, 50, 0, 'published', $6, $7, now())`,
      [
        fixedAccountVersionId,
        rangeAccountVersionId,
        fixedAccountId,
        rangeAccountId,
        supplierConnectionVersionId,
        pricingCreatorUserId,
        pricingPublisherUserId,
      ],
    );
    await pool.query(
      `INSERT INTO product_channel_route_version (
        id, product_id, supplier_connection_version_id, channel_account_version_id,
        version, priority, weight, status, created_by_user_id, published_by_user_id, published_at
      ) VALUES
        ($1, $3, NULL, $5, 1, 10, 100, 'published', $6, $7, now()),
        ($2, $3, NULL, $4, 1, 20, 100, 'published', $6, $7, now())`,
      [
        fixedRouteId,
        rangeRouteId,
        productId,
        rangeAccountVersionId,
        fixedAccountVersionId,
        pricingCreatorUserId,
        pricingPublisherUserId,
      ],
    );

    const result = await registration.register(
      { merchantId, appId },
      { ...request, merchantOrderNo: 'merchant-order-account-route' },
    );
    const selected = await pool.query<{
      selected_route_version_id: string;
      selected_supplier_connection_version_id: string;
      selected_channel_account_version_id: string;
      channel_code: string | null;
      channel_name: string | null;
      channel_partner_id: string | null;
      order_source: string;
      agent_id: string;
      supplier_cost_fee_fen: string;
      agent_operating_fee_fen: string;
      channel_total_cost_fen: string;
      platform_profit_fen: string;
      merchant_rate_bps: number;
      merchant_fee_fen: string;
      merchant_settlement_fen: string;
      routing_snapshot: {
        selectorVersion: number;
        channelAccountVersionId: string;
        channelAmountRuleType: string;
        channelCostRateBps: number;
        channelCostFixedFeeFen: number;
        merchantOperatingRateBps: number;
        merchantOperatingFixedFeeFen: number;
        agentOperatingRateBps: number;
        agentOperatingFixedFeeFen: number;
      };
    }>(`
      SELECT selected_route_version_id, selected_supplier_connection_version_id,
        selected_channel_account_version_id, channel_code, channel_name, channel_partner_id, order_source, agent_id, supplier_cost_fee_fen,
        agent_operating_fee_fen, channel_total_cost_fen, platform_profit_fen,
        merchant_rate_bps, merchant_fee_fen, merchant_settlement_fen, routing_snapshot
      FROM payment_order WHERE id = $1
    `, [result.platformOrderId]);

    expect(selected.rows).toEqual([{
      selected_route_version_id: rangeRouteId,
      selected_supplier_connection_version_id: supplierConnectionVersionId,
      selected_channel_account_version_id: rangeAccountVersionId,
      channel_code: channelCode,
      channel_name: 'Internal account test channel',
      channel_partner_id: Number(channelPartnerId),
      order_source: 'api',
      agent_id: Number(agentId),
      supplier_cost_fee_fen: '19',
      agent_operating_fee_fen: '5',
      channel_total_cost_fen: '24',
      platform_profit_fen: '8',
      merchant_rate_bps: 300,
      merchant_fee_fen: '32',
      merchant_settlement_fen: '1018',
      routing_snapshot: expect.objectContaining({
        selectorVersion: 2,
        channelCode,
        channelName: 'Internal account test channel',
        channelPartnerId,
        channelAccountVersionId: rangeAccountVersionId,
        channelAmountRuleType: 'range',
        channelCostRateBps: 150,
        channelCostFixedFeeFen: 3,
        merchantOperatingRateBps: 300,
        merchantOperatingFixedFeeFen: 0,
        agentOperatingRateBps: 50,
        agentOperatingFixedFeeFen: 0,
      }),
    }]);
    expect(selected.rows[0]?.routing_snapshot).not.toHaveProperty('channelInternalRateBps');
    await pool.query("UPDATE payment_order SET order_status = 'awaiting_payment' WHERE id = $1", [result.platformOrderId]);
    await callbackSettlement.recordVerifiedPaidCallback({
      orderId: result.platformOrderId,
      supplierConnectionVersionId,
      providerEventId: 'provider-event-agent-fee',
      providerTransactionId: 'provider-transaction-agent-fee',
      amountFen: request.amountFen,
      currency: 'CNY',
      providerOccurredAt: new Date('2026-07-24T16:00:00.000Z'),
      payloadSha256: 'e'.repeat(64),
    });
    const earningEntries = await pool.query<{ agent_id: string; amount_fen: string; source_order_id: string }>(`
      SELECT agent_id, amount_fen, source_order_id
      FROM agent_earning_entry
      WHERE source_order_id = $1
    `, [result.platformOrderId]);
    expect(earningEntries.rows).toEqual([{
      agent_id: Number(agentId),
      amount_fen: '5',
      source_order_id: result.platformOrderId,
    }]);
    const partnerBalances = await pool.query<{
      owner_type: string; agent_id: string | null; channel_partner_id: string | null; available_amount_fen: string;
    }>(`
      SELECT owner_type, agent_id, channel_partner_id, available_amount_fen
      FROM partner_withdrawable_balance
      ORDER BY owner_type ASC
    `);
    const partnerEntries = await pool.query<{
      owner_type: string; entry_type: string; signed_amount_fen: string; balance_before_fen: string; balance_after_fen: string;
      reference_id: string; source_event_id: string;
    }>(`
      SELECT owner_type, entry_type, signed_amount_fen, balance_before_fen, balance_after_fen, reference_id, source_event_id
      FROM partner_finance_entry
      ORDER BY owner_type ASC
    `);
    expect(partnerBalances.rows).toEqual([
      { owner_type: 'agent', agent_id: Number(agentId), channel_partner_id: null, available_amount_fen: '5' },
      { owner_type: 'channel_partner', agent_id: null, channel_partner_id: Number(channelPartnerId), available_amount_fen: '19' },
    ]);
    expect(partnerEntries.rows).toEqual([
      expect.objectContaining({
        owner_type: 'agent', entry_type: 'collection_credit', signed_amount_fen: '5',
        balance_before_fen: '0', balance_after_fen: '5', reference_id: result.platformOrderId,
        source_event_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      }),
      expect.objectContaining({
        owner_type: 'channel_partner', entry_type: 'collection_credit', signed_amount_fen: '19',
        balance_before_fen: '0', balance_after_fen: '19', reference_id: result.platformOrderId,
        source_event_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      }),
    ]);
    await expect(pool.query(`
      UPDATE partner_finance_entry SET signed_amount_fen = 1 WHERE reference_id = $1
    `, [result.platformOrderId])).rejects.toMatchObject({ code: 'P0001' });
    const settlementNow = new Date(Date.now() + 2 * 86_400_000);
    const belowMinimumRun = await agentSettlement.generateDueSettlements(settlementNow);
    expect(belowMinimumRun.createdCount).toBe(0);
    await pool.query('UPDATE agent_settlement_policy SET minimum_settlement_fen = 1 WHERE singleton = true');
    const firstDailyRun = await agentSettlement.generateDueSettlements(settlementNow);
    const secondDailyRun = await agentSettlement.generateDueSettlements(settlementNow);
    expect(firstDailyRun.createdCount).toBe(1);
    expect(secondDailyRun.createdCount).toBe(0);
    const agentSettlements = await pool.query<{
      agent_id: string; amount_fen: string; earning_entry_count: number; state: string;
    }>('SELECT agent_id, amount_fen, earning_entry_count, state FROM agent_daily_settlement');
    expect(agentSettlements.rows).toEqual([{
      agent_id: Number(agentId),
      amount_fen: '5',
      earning_entry_count: 1,
      state: 'pending_confirmation',
    }]);
  });

  it('rejects an account route whose merchant fee is equal to its channel and agent costs', async () => {
    const agentId = '1';
    const channelId = randomUUID();
    const accountId = randomUUID();
    const accountVersionId = randomUUID();
    const routeId = randomUUID();
    await pool.query(
      `INSERT INTO agent (id, agent_no, display_name, status)
       VALUES ($1, 'unprofitable-agent', 'Unprofitable agent', 'active')`,
      [agentId],
    );
    await pool.query('UPDATE merchant SET agent_id = $2 WHERE id = $1', [merchantId, agentId]);
    await pool.query(
      `INSERT INTO payment_channel (id, supplier_id, channel_code, display_name, external_channel_code, status)
       SELECT $1, supplier_id, 'equal-cost-channel', 'Equal cost channel', 'equal-cost-channel', 'active'
       FROM supplier_connection_version WHERE id = $2`,
      [channelId, supplierConnectionVersionId],
    );
    await pool.query(
      `INSERT INTO payment_channel_account (id, channel_id, account_code, display_name, status)
       VALUES ($1, $2, 'equal-cost-account', 'Equal cost account', 'active')`,
      [accountId, channelId],
    );
    await pool.query(
      `INSERT INTO payment_channel_account_version (
        id, channel_account_id, supplier_connection_version_id, version, credential_ref,
        amount_rule_type, fixed_amounts_fen, min_amount_fen, max_amount_fen,
        cost_rate_bps, cost_fixed_fee_fen, agent_operating_rate_bps, agent_operating_fixed_fee_fen,
        status, created_by_user_id, published_by_user_id, published_at
      ) VALUES (
        $1, $2, $3, 1, 'vault://payment-order-test/equal-cost', 'range', ARRAY[]::bigint[], 100, 2000,
        200, 1, 50, 0, 'published', $4, $5, now()
      )`,
      [accountVersionId, accountId, supplierConnectionVersionId, pricingCreatorUserId, pricingPublisherUserId],
    );
    await pool.query(
      `INSERT INTO product_channel_route_version (
        id, product_id, supplier_connection_version_id, channel_account_version_id,
        version, priority, weight, status, created_by_user_id, published_by_user_id, published_at
      ) VALUES ($1, $2, NULL, $3, 1, 10, 100, 'published', $4, $5, now())`,
      [routeId, productId, accountVersionId, pricingCreatorUserId, pricingPublisherUserId],
    );

    await expect(registration.register({ merchantId, appId }, request)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'PAYMENT_ROUTE_UNPROFITABLE' }),
    });
    const count = await pool.query<{ count: string }>('SELECT count(*) FROM payment_order_registry');
    expect(count.rows).toEqual([{ count: '0' }]);
  });

  it('rolls back a new registration when no valid published route remains', async () => {
    await pool.query('UPDATE supplier SET status = \'suspended\' WHERE id = (SELECT supplier_id FROM supplier_connection_version WHERE id = $1)', [supplierConnectionVersionId]);

    try {
      await registration.register({ merchantId, appId }, request);
      throw new Error('Expected unavailable route rejection.');
    } catch (error) {
      expect(error).toBeInstanceOf(ServiceUnavailableException);
      expect((error as ServiceUnavailableException).getResponse()).toMatchObject({ code: 'PAYMENT_ROUTE_UNAVAILABLE' });
    }

    const counts = await pool.query<{ registry_count: string; order_count: string }>(`
      SELECT
        (SELECT count(*) FROM payment_order_registry) AS registry_count,
        (SELECT count(*) FROM payment_order) AS order_count
    `);
    expect(counts.rows).toEqual([{ registry_count: '0', order_count: '0' }]);
  });

  it('rejects a reused merchant order number when its immutable request differs', async () => {
    await registration.register({ merchantId, appId }, request);

    try {
      await registration.register({ merchantId, appId }, { ...request, amountFen: 1_051 });
      throw new Error('Expected idempotency conflict.');
    } catch (error) {
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    }
  });

  it('uses a new published price only for later orders and never rewrites an earlier order snapshot', async () => {
    const first = await registration.register({ merchantId, appId }, request);
    const secondPriceId = randomUUID();
    await pool.query(
      `INSERT INTO merchant_product_pricing_version (
        id, merchant_product_id, version, merchant_rate_bps, merchant_fixed_fee_fen,
        rounding_mode, effective_from, status, created_by_user_id, published_by_user_id, published_at
      ) VALUES ($1, $2, 2, 500, 2, 'ceiling', now() - interval '1 second', 'published', $3, $4, now())`,
      [secondPriceId, merchantProductId, pricingCreatorUserId, pricingPublisherUserId],
    );
    const second = await registration.register(
      { merchantId, appId },
      { ...request, merchantOrderNo: 'merchant-order-002' },
    );
    const snapshots = await pool.query<{
      id: string;
      merchant_pricing_version_id: string;
      merchant_fee_fen: string;
      merchant_settlement_fen: string;
    }>(`
      SELECT id, merchant_pricing_version_id, merchant_fee_fen, merchant_settlement_fen
      FROM payment_order
      ORDER BY created_at ASC, id ASC
    `);

    expect(snapshots.rows).toEqual([
      {
        id: first.platformOrderId,
        merchant_pricing_version_id: expect.any(String),
        merchant_fee_fen: '27',
        merchant_settlement_fen: '1023',
      },
      {
        id: second.platformOrderId,
        merchant_pricing_version_id: secondPriceId,
        merchant_fee_fen: '55',
        merchant_settlement_fen: '995',
      },
    ]);
  });

  it('rejects a product that is not enabled for the authenticated merchant and leaves no registry row', async () => {
    try {
      await registration.register(
        { merchantId, appId },
        { ...request, productCode: 'not-enabled-for-this-merchant' },
      );
      throw new Error('Expected product authorization rejection.');
    } catch (error) {
      expect(error).toBeInstanceOf(ForbiddenException);
      expect((error as { getResponse?: () => unknown }).getResponse?.()).toMatchObject({
        code: 'PAYMENT_PRODUCT_NOT_ENABLED',
      });
    }

    const count = await pool.query<{ count: string }>('SELECT count(*) FROM payment_order_registry');
    expect(count.rows[0]?.count).toBe('0');
  });

  it('does not permit a published price version to be edited in place', async () => {
    await expect(pool.query(`
      UPDATE merchant_product_pricing_version
      SET merchant_rate_bps = 300
      WHERE merchant_product_id = $1
        AND version = 1
    `, [merchantProductId])).rejects.toMatchObject({ code: 'P0001' });
  });

  it('rejects an amount outside the merchant product range before any order artifact is retained', async () => {
    try {
      await registration.register({ merchantId, appId }, { ...request, amountFen: 99 });
      throw new Error('Expected amount-range rejection.');
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'PAYMENT_AMOUNT_OUT_OF_RANGE',
      });
    }

    const count = await pool.query<{ count: string }>('SELECT count(*) FROM payment_order_registry');
    expect(count.rows[0]?.count).toBe('0');
  });

  it('rolls back a new registration when a published fee would exceed its order amount', async () => {
    await pool.query(
      `INSERT INTO merchant_product_pricing_version (
        id, merchant_product_id, version, merchant_rate_bps, merchant_fixed_fee_fen,
        rounding_mode, effective_from, status, created_by_user_id, published_by_user_id, published_at
      ) VALUES ($1, $2, 2, 10000, 1, 'ceiling', now() - interval '1 second', 'published', $3, $4, now())`,
      [randomUUID(), merchantProductId, pricingCreatorUserId, pricingPublisherUserId],
    );

    try {
      await registration.register({ merchantId, appId }, request);
      throw new Error('Expected fee-exceeds-amount rejection.');
    } catch (error) {
      expect(error).toBeInstanceOf(UnprocessableEntityException);
      expect((error as UnprocessableEntityException).getResponse()).toMatchObject({
        code: 'PAYMENT_FEE_EXCEEDS_AMOUNT',
      });
    }

    const count = await pool.query<{ count: string }>('SELECT count(*) FROM payment_order_registry');
    expect(count.rows[0]?.count).toBe('0');
  });

  it('rolls back the registry and all order artifacts when the outbox write fails', async () => {
    await pool.query(`
      CREATE OR REPLACE FUNCTION test_fail_payment_order_outbox()
      RETURNS TRIGGER
      LANGUAGE plpgsql
      AS $$
      BEGIN
        RAISE EXCEPTION 'forced payment outbox failure';
      END;
      $$
    `);
    await pool.query(`
      CREATE TRIGGER test_fail_payment_order_outbox_trigger
      BEFORE INSERT ON outbox_event
      FOR EACH ROW EXECUTE FUNCTION test_fail_payment_order_outbox()
    `);

    try {
      await expect(registration.register({ merchantId, appId }, request)).rejects.toThrow('forced payment outbox failure');
    } finally {
      await pool.query('DROP TRIGGER IF EXISTS test_fail_payment_order_outbox_trigger ON outbox_event');
      await pool.query('DROP FUNCTION IF EXISTS test_fail_payment_order_outbox()');
    }

    const counts = await pool.query<{ registry_count: string; order_count: string; event_count: string; outbox_count: string }>(`
      SELECT
        (SELECT count(*) FROM payment_order_registry) AS registry_count,
        (SELECT count(*) FROM payment_order) AS order_count,
        (SELECT count(*) FROM order_event) AS event_count,
        (SELECT count(*) FROM outbox_event) AS outbox_count
    `);

    expect(counts.rows).toEqual([{
      registry_count: '0',
      order_count: '0',
      event_count: '0',
      outbox_count: '0',
    }]);
  });

  it('atomically records a verified paid callback, real-time merchant settlement and notification work', async () => {
    const registered = await registerAwaitingPaymentOrder();
    const callback = {
      orderId: registered.platformOrderId,
      supplierConnectionVersionId,
      providerEventId: 'provider-event-001',
      providerTransactionId: 'provider-transaction-001',
      amountFen: request.amountFen,
      currency: 'CNY' as const,
      providerOccurredAt: new Date('2026-07-23T10:00:00.000Z'),
      payloadSha256: 'a'.repeat(64),
    };

    const results = await Promise.all([
      callbackSettlement.recordVerifiedPaidCallback(callback),
      callbackSettlement.recordVerifiedPaidCallback(callback),
    ]);

    expect(results).toEqual(expect.arrayContaining([
      expect.objectContaining({
        orderId: registered.platformOrderId,
        merchantSettlementFen: '1023',
        idempotentReplay: false,
      }),
      expect.objectContaining({
        orderId: registered.platformOrderId,
        merchantSettlementFen: '1023',
        idempotentReplay: true,
      }),
    ]));
    expect(results[0]?.callbackEventId).toBe(results[1]?.callbackEventId);

    const orderRows = await pool.query<{ order_status: string; notification_status: string; paid_at: Date | null }>(`
      SELECT order_status, notification_status, paid_at FROM payment_order WHERE id = $1
    `, [registered.platformOrderId]);
    const callbackRows = await pool.query<{
      order_id: string;
      provider_event_id: string;
      provider_transaction_id: string;
      amount_fen: string;
    }>(`
      SELECT order_id, provider_event_id, provider_transaction_id, amount_fen
      FROM channel_callback_event
      WHERE order_id = $1
    `, [registered.platformOrderId]);
    const settlementRows = await pool.query<{
      position_side: string;
      entry_type: string;
      signed_amount_fen: string;
    }>(`
      SELECT position_side, entry_type, signed_amount_fen
      FROM merchant_position_entry
      WHERE source_order_id = $1
    `, [registered.platformOrderId]);
    const balanceRows = await pool.query<{ available_amount_fen: string }>(`
      SELECT available_amount_fen
      FROM merchant_withdrawable_balance
      WHERE merchant_id = $1
    `, [merchantId]);
    const financeRows = await pool.query<{
      entry_type: string;
      signed_amount_fen: string;
      balance_before_fen: string;
      balance_after_fen: string;
      reference_type: string;
      reference_id: string;
      reference_no: string;
      source_event_id: string;
    }>(`
      SELECT entry_type, signed_amount_fen, balance_before_fen, balance_after_fen,
             reference_type, reference_id, reference_no, source_event_id
      FROM merchant_finance_entry
      WHERE reference_id = $1
    `, [registered.platformOrderId]);
    const outboxRows = await pool.query<{ event_type: string; state: string }>(`
      SELECT event_type, state FROM outbox_event WHERE aggregate_id = $1 ORDER BY event_type ASC
    `, [registered.platformOrderId]);
    const notificationScheduleRows = await pool.query<{
      automatic_attempt_count: number;
      state: string;
      next_attempt_at: Date | null;
    }>(`
      SELECT state, automatic_attempt_count, next_attempt_at
      FROM merchant_notification_schedule
      WHERE order_id = $1
    `, [registered.platformOrderId]);

    expect(orderRows.rows).toEqual([{
      order_status: 'paid',
      notification_status: 'pending',
      paid_at: expect.any(Date),
    }]);
    expect(callbackRows.rows).toEqual([{
      order_id: registered.platformOrderId,
      provider_event_id: callback.providerEventId,
      provider_transaction_id: callback.providerTransactionId,
      amount_fen: '1050',
    }]);
    expect(settlementRows.rows).toEqual([{
      position_side: 'platform_owes_merchant',
      entry_type: 'collection_settlement',
      signed_amount_fen: '1023',
    }]);
    expect(balanceRows.rows).toEqual([{ available_amount_fen: '1023' }]);
    expect(financeRows.rows).toEqual([{
      entry_type: 'collection_credit',
      signed_amount_fen: '1023',
      balance_before_fen: '0',
      balance_after_fen: '1023',
      reference_type: 'payment_order',
      reference_id: registered.platformOrderId,
      reference_no: request.merchantOrderNo,
      source_event_id: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
    }]);
    expect(outboxRows.rows).toEqual([
      { event_type: 'payment.merchant_notification_requested', state: 'delivered' },
      { event_type: 'payment.order.registered', state: 'pending' },
    ]);
    expect(notificationScheduleRows.rows).toEqual([{
      state: 'pending',
      automatic_attempt_count: 0,
      next_attempt_at: expect.any(Date),
    }]);
    await expect(pool.query(`
      UPDATE merchant_position_entry SET signed_amount_fen = 1 WHERE source_order_id = $1
    `, [registered.platformOrderId])).rejects.toMatchObject({ code: 'P0001' });
    await expect(pool.query(`
      UPDATE merchant_finance_entry SET signed_amount_fen = 1 WHERE reference_id = $1
    `, [registered.platformOrderId])).rejects.toMatchObject({ code: 'P0001' });
  });

  it('does not create a financial fact when the verified callback conflicts with the order snapshot', async () => {
    const registered = await registerAwaitingPaymentOrder();

    await expect(callbackSettlement.recordVerifiedPaidCallback({
      orderId: registered.platformOrderId,
      supplierConnectionVersionId,
      providerEventId: 'provider-event-wrong-amount',
      providerTransactionId: 'provider-transaction-wrong-amount',
      amountFen: request.amountFen - 1,
      currency: 'CNY',
      providerOccurredAt: new Date('2026-07-23T10:00:00.000Z'),
      payloadSha256: 'b'.repeat(64),
    })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'CHANNEL_CALLBACK_AMOUNT_MISMATCH' }),
    });

    const counts = await pool.query<{ callbacks: string; positions: string; finance_entries: string; paid_orders: string }>(`
      SELECT
        (SELECT count(*) FROM channel_callback_event) AS callbacks,
        (SELECT count(*) FROM merchant_position_entry) AS positions,
        (SELECT count(*) FROM merchant_finance_entry) AS finance_entries,
        (SELECT count(*) FROM payment_order WHERE order_status = 'paid') AS paid_orders
    `);
    expect(counts.rows).toEqual([{ callbacks: '0', positions: '0', finance_entries: '0', paid_orders: '0' }]);
  });

  it('rejects a reused provider event identifier with a different provider transaction', async () => {
    const registered = await registerAwaitingPaymentOrder();
    const callback = {
      orderId: registered.platformOrderId,
      supplierConnectionVersionId,
      providerEventId: 'provider-event-immutable',
      providerTransactionId: 'provider-transaction-original',
      amountFen: request.amountFen,
      currency: 'CNY' as const,
      providerOccurredAt: new Date('2026-07-23T10:00:00.000Z'),
      payloadSha256: 'd'.repeat(64),
    };
    await callbackSettlement.recordVerifiedPaidCallback(callback);

    await expect(callbackSettlement.recordVerifiedPaidCallback({
      ...callback,
      providerTransactionId: 'provider-transaction-swapped',
    })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'CHANNEL_CALLBACK_IDEMPOTENCY_CONFLICT' }),
    });

    const counts = await pool.query<{ callbacks: string; positions: string; finance_entries: string }>(`
      SELECT
        (SELECT count(*) FROM channel_callback_event) AS callbacks,
        (SELECT count(*) FROM merchant_position_entry) AS positions,
        (SELECT count(*) FROM merchant_finance_entry) AS finance_entries
    `);
    expect(counts.rows).toEqual([{ callbacks: '1', positions: '1', finance_entries: '1' }]);
  });

  it('rolls back callback evidence and settlement when notification work cannot be recorded', async () => {
    const registered = await registerAwaitingPaymentOrder();
    await pool.query(`
      CREATE OR REPLACE FUNCTION test_fail_callback_notification_outbox()
      RETURNS TRIGGER
      LANGUAGE plpgsql
      AS $$
      BEGIN
        IF NEW.event_type = 'payment.merchant_notification_requested' THEN
          RAISE EXCEPTION 'forced callback notification outbox failure';
        END IF;
        RETURN NEW;
      END;
      $$
    `);
    await pool.query(`
      CREATE TRIGGER test_fail_callback_notification_outbox_trigger
      BEFORE INSERT ON outbox_event
      FOR EACH ROW EXECUTE FUNCTION test_fail_callback_notification_outbox()
    `);

    try {
      await expect(callbackSettlement.recordVerifiedPaidCallback({
        orderId: registered.platformOrderId,
        supplierConnectionVersionId,
        providerEventId: 'provider-event-outbox-failure',
        providerTransactionId: 'provider-transaction-outbox-failure',
        amountFen: request.amountFen,
        currency: 'CNY',
        providerOccurredAt: new Date('2026-07-23T10:00:00.000Z'),
        payloadSha256: 'c'.repeat(64),
      })).rejects.toThrow('forced callback notification outbox failure');
    } finally {
      await pool.query('DROP TRIGGER IF EXISTS test_fail_callback_notification_outbox_trigger ON outbox_event');
      await pool.query('DROP FUNCTION IF EXISTS test_fail_callback_notification_outbox()');
    }

    const state = await pool.query<{
      order_status: string;
      callbacks: string;
      positions: string;
      callback_events: string;
    }>(`
      SELECT
        (SELECT order_status FROM payment_order WHERE id = $1) AS order_status,
        (SELECT count(*) FROM channel_callback_event) AS callbacks,
        (SELECT count(*) FROM merchant_position_entry) AS positions,
        (SELECT count(*) FROM order_event WHERE event_type = 'channel_callback_paid') AS callback_events
    `, [registered.platformOrderId]);
    expect(state.rows).toEqual([{
      order_status: 'awaiting_payment',
      callbacks: '0',
      positions: '0',
      callback_events: '0',
    }]);
  });
});
