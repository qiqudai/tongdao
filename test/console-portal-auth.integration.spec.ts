import 'dotenv/config';

import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Pool } from 'pg';

import { createApplication } from '../src/app.factory';
import { digestApiKey } from '../src/access/merchant-credential.repository';
import { hashConsolePassword } from '../src/console-access/console-password';
import { MerchantExportService } from '../src/merchant-export/merchant-export.service';
import { migrateDatabase } from '../scripts/migrate';
import { clearTestConsoleMfa, configureTestConsoleMfa, testMfaCode, testMfaKeyId, testMfaMaterial } from './console-mfa.fixture';

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) {
  throw new Error('TEST_DATABASE_URL is required. Portal-authentication tests require real PostgreSQL persistence.');
}

function expectLocalTestDatabase(value: string): void {
  const parsed = new URL(value);
  if (!['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname) || !parsed.pathname.endsWith('_test')) {
    throw new Error('TEST_DATABASE_URL must target a local database whose name ends in _test.');
  }
}

expectLocalTestDatabase(databaseUrl);

describe('merchant and agent portal authentication boundaries', () => {
  const pool = new Pool({ connectionString: databaseUrl, max: 3 });
  const password = 'portal-authentication-integration-password';
  const durableMerchantApiKey = 'portal-durable-merchant-api-key-that-is-long-enough';
  let app: Awaited<ReturnType<typeof createApplication>>;
  let merchantId: string;
  let merchantUserId: string;
  let orderReaderUserId: string;
  let agentId: string;
  let channelPartnerId: string;
  let rootAgentNo: string;
  let merchantNo: string;
  let descendantMerchantNo: string;
  let otherMerchantNo: string;
  let newestOwnOrderId: string;
  let olderOwnOrderId: string;
  let otherMerchantOrderId: string;
  let ownMerchantAppId: string;
  let ownPricingVersionId: string;
  let ownProductId: string;
  let ownFinanceEntryId: string;

  beforeEach(async () => {
    await migrateDatabase(databaseUrl);
    await pool.query(`
      TRUNCATE cold_data.order_event, cold_data.payment_order,
        console_user, merchant, agent RESTART IDENTITY CASCADE
    `);
    await pool.query(`
      TRUNCATE merchant_app_network_allowlist, archive_manifest, outbox_event, merchant_finance_entry, partner_finance_entry,
        merchant_withdrawable_balance, partner_withdrawable_balance, order_event, payment_order_registry,
        payment_order, merchant_product_pricing_version, merchant_product, product,
        console_session, audit_event, role_permission, user_role, permission, role,
        merchant_app, console_user, merchant, agent, channel_partner RESTART IDENTITY CASCADE
    `);
    await pool.query(`
      INSERT INTO merchant_integration_endpoint_config (singleton)
      VALUES (true)
      ON CONFLICT (singleton) DO UPDATE
      SET public_base_url = NULL, updated_by_user_id = NULL, updated_at = now()
    `);
    await pool.query(`
      INSERT INTO merchant_success_rate_threshold_config (singleton)
      VALUES (true)
      ON CONFLICT (singleton) DO UPDATE
      SET critical_threshold_bps = 2000,
          low_threshold_bps = 4000,
          good_threshold_bps = 6000,
          high_threshold_bps = 8000,
          updated_by_user_id = NULL,
          updated_at = now()
    `);
    // Core identities are integers since migration 053. Immutable business
    // facts below remain UUIDs; these fixture identities deliberately follow
    // the production constraints.
    merchantId = '10001';
    merchantUserId = '1';
    orderReaderUserId = '5';
    const agentUserId = '2';
    const pricingCreatorUserId = '3';
    const pricingPublisherUserId = '4';
    const merchantProductReadRoleId = randomUUID();
    const agentScopeReadRoleId = randomUUID();
    const orderReadRoleId = randomUUID();
    const channelPortalReadRoleId = randomUUID();
    agentId = '1';
    channelPartnerId = '1';
    const outsideAgentId = '2';
    rootAgentNo = 'agent_root';
    await pool.query(
      `INSERT INTO agent (id, agent_no, display_name, parent_agent_id, status)
       VALUES
         ($1, $2, 'Root agent', NULL, 'active'),
         ($3, 'agent_outside', 'Outside agent', NULL, 'active')`,
      [agentId, rootAgentNo, outsideAgentId],
    );
    merchantNo = merchantId;
    await pool.query(
      `INSERT INTO merchant (id, merchant_no, display_name, status, agent_id)
       VALUES ($1, $2, 'Portal authentication merchant', 'active', $3)`,
      [merchantId, merchantNo, agentId],
    );
    await pool.query(
      `INSERT INTO channel_partner (id, channel_partner_no, display_name, status)
       VALUES ($1, 'channel_partner_portal', 'Portal channel partner', 'active')`,
      [channelPartnerId],
    );
    const passwordHash = await hashConsolePassword(password);
    const mfaMaterial = testMfaMaterial();
    await pool.query(
      `INSERT INTO console_user (
        id, login_name, subject_type, merchant_id, agent_id, password_hash, status, mfa_status,
        mfa_secret_ciphertext, mfa_secret_iv, mfa_secret_tag, mfa_encryption_key_id, mfa_enabled_at
      )
       VALUES
         ($1, 'merchant_admin', 'merchant', $3, NULL, $5, 'active', 'enabled', $9, $10, $11, $12, now()),
         ($2, 'agent_admin', 'agent', NULL, $4, $5, 'active', 'enabled', $9, $10, $11, $12, now()),
         ($6, 'pricing_creator', 'platform', NULL, NULL, $5, 'active', 'enabled', $9, $10, $11, $12, now()),
         ($7, 'pricing_publisher', 'platform', NULL, NULL, $5, 'active', 'enabled', $9, $10, $11, $12, now()),
         ($8, 'order_reader', 'platform', NULL, NULL, $5, 'active', 'enabled', $9, $10, $11, $12, now())`,
      [
        merchantUserId,
        agentUserId,
        merchantId,
        agentId,
        passwordHash,
        pricingCreatorUserId,
        pricingPublisherUserId,
        orderReaderUserId,
        mfaMaterial.ciphertext,
        mfaMaterial.initializationVector,
        mfaMaterial.authenticationTag,
        testMfaKeyId,
      ],
    );
    await pool.query(
      `INSERT INTO console_user (
        id, login_name, subject_type, merchant_id, agent_id, channel_partner_id, password_hash, status, mfa_status,
        mfa_secret_ciphertext, mfa_secret_iv, mfa_secret_tag, mfa_encryption_key_id, mfa_enabled_at
      ) VALUES ($1, 'channel_admin', 'channel', NULL, NULL, $2, $3, 'active', 'enabled', $4, $5, $6, $7, now())`,
      [
        '90',
        channelPartnerId,
        passwordHash,
        mfaMaterial.ciphertext,
        mfaMaterial.initializationVector,
        mfaMaterial.authenticationTag,
        testMfaKeyId,
      ],
    );
    await pool.query(
      `INSERT INTO role (id, code, display_name, subject_type)
       VALUES
         ($1, 'merchant.product_reader', 'Merchant product reader', 'merchant'),
         ($2, 'agent.scope_reader', 'Agent scope reader', 'agent'),
         ($3, 'platform.order_reader', 'Platform order reader', 'platform'),
         ($4, 'channel.portal_reader', 'Channel portal reader', 'channel')`,
      [merchantProductReadRoleId, agentScopeReadRoleId, orderReadRoleId, channelPortalReadRoleId],
    );
    await pool.query(`INSERT INTO permission (code, display_name) VALUES
      ('merchant:product:read', 'Read own merchant products'),
      ('merchant:application:read', 'Read own merchant applications'),
      ('merchant:application:network:read', 'Read own application network allowlist'),
      ('merchant:application:network:write', 'Write own application network allowlist'),
      ('merchant:order:read', 'Read own merchant orders'),
      ('merchant:order:test', 'Create merchant portal test orders'),
      ('merchant:finance:read', 'Read own immutable merchant finance entries'),
      ('merchant:export:manage', 'Create and download own merchant exports'),
      ('merchant:statistics:read', 'Read own merchant operational statistics'),
      ('agent:subagent:read', 'Read subordinate agents'),
      ('agent:merchant:read', 'Read scoped merchants'),
      ('agent:product:read', 'Read direct merchant product visibility'),
      ('agent:order:read', 'Read scoped orders'),
      ('agent:statistics:read', 'Read scoped operational statistics'),
      ('agent:finance:read', 'Read own agent finance entries'),
      ('agent:rate:read', 'Read own agent rates'),
      ('channel:order:read', 'Read own channel orders'),
      ('channel:statistics:read', 'Read own channel statistics'),
      ('channel:finance:read', 'Read own channel finance entries'),
      ('channel:rate:read', 'Read own channel rates'),
      ('audit:read', 'Read immutable audit events'),
      ('order:read', 'Read platform payment orders'),
      ('order:financial:read', 'Read platform financial overview'),
      ('merchant:read', 'Read platform merchant directory'),
      ('merchant:write', 'Configure merchant public integration endpoints')`);
    await pool.query(
      'INSERT INTO user_role (user_id, role_id) VALUES ($1, $2), ($3, $4), ($5, $6), ($7, $8)',
      [merchantUserId, merchantProductReadRoleId, agentUserId, agentScopeReadRoleId, orderReaderUserId, orderReadRoleId, '90', channelPortalReadRoleId],
    );
    await pool.query(`INSERT INTO role_permission (role_id, permission_code) VALUES
      ($1, 'merchant:product:read'),
      ($1, 'merchant:application:read'),
      ($1, 'merchant:application:network:read'),
      ($1, 'merchant:application:network:write'),
      ($1, 'merchant:order:read'),
      ($1, 'merchant:order:test'),
      ($1, 'merchant:finance:read'),
      ($1, 'merchant:export:manage'),
      ($1, 'merchant:statistics:read'),
      ($2, 'agent:subagent:read'),
      ($2, 'agent:merchant:read'),
      ($2, 'agent:product:read'),
      ($2, 'agent:order:read'),
      ($2, 'agent:statistics:read'),
      ($2, 'agent:finance:read'),
      ($2, 'agent:rate:read'),
      ($3, 'order:read'),
      ($3, 'order:financial:read'),
      ($3, 'audit:read'),
      ($3, 'merchant:read'),
      ($3, 'merchant:write'),
      ($4, 'channel:order:read'),
      ($4, 'channel:statistics:read'),
      ($4, 'channel:finance:read'),
      ($4, 'channel:rate:read')`, [merchantProductReadRoleId, agentScopeReadRoleId, orderReadRoleId, channelPortalReadRoleId]);

    const otherMerchantId = '10002';
    const descendantMerchantId = '10003';
    ownProductId = randomUUID();
    const otherProductId = randomUUID();
    const ownMerchantProductId = randomUUID();
    const otherMerchantProductId = randomUUID();
    ownMerchantAppId = randomUUID();
    const otherMerchantAppId = randomUUID();
    otherMerchantNo = otherMerchantId;
    descendantMerchantNo = descendantMerchantId;
    await pool.query(
      `INSERT INTO merchant (id, merchant_no, display_name, status, agent_id)
       VALUES
         ($1, $2, 'Other merchant', 'active', $3),
         ($4, $5, 'Descendant merchant', 'suspended', $6)`,
      [otherMerchantId, otherMerchantNo, outsideAgentId, descendantMerchantId, descendantMerchantNo, agentId],
    );
    await pool.query(
      `INSERT INTO merchant_app (id, merchant_id, app_id, display_name, api_key_hash, signing_key_version, status)
       VALUES
         ($1, $2, 'app_own', 'Own merchant application', $4, 'v2', 'active'),
         ($3, $5, 'app_other', 'Other merchant application', $6, 'v7', 'active')`,
      [ownMerchantAppId, merchantId, otherMerchantAppId, digestApiKey(durableMerchantApiKey), otherMerchantId, 'b'.repeat(64)],
    );
    ownPricingVersionId = randomUUID();
    const otherPricingVersionId = randomUUID();
    await pool.query(
      `INSERT INTO product (id, product_code, display_name, payment_method, status)
       VALUES
         ($1, 'alipay-web', 'Alipay Web', 'scan', 'active'),
         ($2, 'other-merchant-product', 'Other merchant product', 'scan', 'active')`,
      [ownProductId, otherProductId],
    );
    await pool.query(
      `INSERT INTO merchant_product (id, merchant_id, product_id, min_amount_fen, max_amount_fen, status)
       VALUES
         ($1, $2, $3, 100, 1000000, 'active'),
         ($4, $5, $6, 200, 2000000, 'active')`,
      [ownMerchantProductId, merchantId, ownProductId, otherMerchantProductId, otherMerchantId, otherProductId],
    );
    await pool.query(
      `INSERT INTO merchant_product_pricing_version (
        id, merchant_product_id, version, merchant_rate_bps, merchant_fixed_fee_fen,
        rounding_mode, effective_from, status, created_by_user_id, published_by_user_id, published_at
      ) VALUES
        ($1, $2, 1, 250, 1, 'half_up', now() - interval '1 second', 'published', $4, $5, now()),
        ($3, $6, 1, 500, 2, 'ceiling', now() - interval '1 second', 'published', $4, $5, now())`,
      [ownPricingVersionId, ownMerchantProductId, otherPricingVersionId, pricingCreatorUserId, pricingPublisherUserId, otherMerchantProductId],
    );
    const configuredSupplierId = randomUUID();
    const configuredSupplierCode = `portal-rate-${randomUUID().replaceAll('-', '').slice(0, 16)}`;
    const configuredConnectionVersionId = randomUUID();
    const configuredChannelId = randomUUID();
    const configuredAccountId = randomUUID();
    const configuredAccountVersionId = randomUUID();
    await pool.query(
      `INSERT INTO supplier (id, supplier_code, display_name, status)
       VALUES ($1, $2, 'Portal rate supplier', 'active')`,
      [configuredSupplierId, configuredSupplierCode],
    );
    await pool.query(
      `INSERT INTO supplier_connection_version (
        id, supplier_id, version, credential_ref, order_endpoint, query_endpoint,
        integration_profile, profile_checksum, status, created_by_user_id, published_by_user_id, published_at
      ) VALUES (
        $1, $2, 1, 'vault://portal-rate/supplier', 'https://portal-rate.example.test/order',
        'https://portal-rate.example.test/query', '{"version":1}'::jsonb, repeat('a', 64),
        'published', $3, $3, now()
      )`,
      [configuredConnectionVersionId, configuredSupplierId, pricingCreatorUserId],
    );
    await pool.query(
      `INSERT INTO payment_channel (
        id, supplier_id, channel_partner_id, channel_code, display_name, external_channel_code, status
      ) VALUES ($1, $2, $3, 'merchant-channel', 'Merchant channel', 'merchant_channel', 'active')`,
      [configuredChannelId, configuredSupplierId, channelPartnerId],
    );
    await pool.query(
      `INSERT INTO payment_channel_account (id, channel_id, account_code, display_name, status)
       VALUES ($1, $2, 'internal-route', 'Internal route', 'active')`,
      [configuredAccountId, configuredChannelId],
    );
    await pool.query(
      `INSERT INTO payment_channel_account_version (
        id, channel_account_id, supplier_connection_version_id, version, credential_ref,
        amount_rule_type, fixed_amounts_fen, min_amount_fen, max_amount_fen,
        cost_rate_bps, cost_fixed_fee_fen, merchant_operating_rate_bps, merchant_operating_fixed_fee_fen,
        agent_operating_rate_bps, agent_operating_fixed_fee_fen,
        status, created_by_user_id, published_by_user_id, published_at
      ) VALUES (
        $1, $2, $3, 1, 'vault://portal-rate/channel',
        'range', '{}', 100, 1000000,
        1300, 0, 1800, 0, 100, 0,
        'published', $4, $4, now()
      )`,
      [configuredAccountVersionId, configuredAccountId, configuredConnectionVersionId, pricingCreatorUserId],
    );
    await pool.query(
      `INSERT INTO product_channel_route_version (
        id, product_id, merchant_id, supplier_connection_version_id, channel_account_version_id,
        version, priority, weight, status, created_by_user_id, published_by_user_id, published_at
      ) VALUES ($1, $2, NULL, NULL, $3, 1, 100, 100, 'published', $4, $4, now())`,
      [randomUUID(), ownProductId, configuredAccountVersionId, pricingCreatorUserId],
    );
    newestOwnOrderId = randomUUID();
    olderOwnOrderId = randomUUID();
    otherMerchantOrderId = randomUUID();
    await pool.query(
      `INSERT INTO payment_order_registry (
        order_id, merchant_id, app_id, merchant_order_no, request_fingerprint, storage_tier, created_at
      ) VALUES
        ($1, $2, $3, 'own-order-newest', $7, 'live', now() - interval '2 seconds'),
        ($4, $2, $3, 'own-order-older', $7, 'live', now() - interval '3 seconds'),
        ($5, $6, $8, 'other-order', $9, 'live', now() - interval '2 seconds')`,
      [newestOwnOrderId, merchantId, ownMerchantAppId, olderOwnOrderId, otherMerchantOrderId, otherMerchantId, 'c'.repeat(64), otherMerchantAppId, 'd'.repeat(64)],
    );
    await pool.query(
      `INSERT INTO payment_order (
        id, created_at, merchant_id, app_id, merchant_order_no, product_code, amount_fen, currency,
        notify_url, order_status, notification_status, reconciliation_status, repair_status,
        product_id, merchant_pricing_version_id, merchant_rate_bps, merchant_fixed_fee_fen,
        merchant_rounding_mode, merchant_fee_fen, merchant_settlement_fen, paid_at, notification_delivered_at,
        agent_id, channel_partner_id, channel_supplier_cost_rate_bps, supplier_cost_fee_fen,
        agent_operating_rate_bps, agent_operating_fee_fen,
        order_source, channel_code, channel_name, updated_at
      ) VALUES
        ($1, now() - interval '2 seconds', $2, $3, 'own-order-newest', 'alipay-web', 1000, 'CNY',
          'https://merchant.example.test/notify', 'paid', 'delivered', 'matched', 'none', $4, $5, 250, 1, 'half_up', 26, 974, now() - interval '1 second', now(), $12, $13, 1300, 130, 100, 10, 'api', 'merchant-channel', 'Merchant channel', now()),
        ($6, now() - interval '3 seconds', $2, $3, 'own-order-older', 'alipay-web', 2000, 'CNY',
          'https://merchant.example.test/notify', 'awaiting_payment', 'pending', 'pending', 'none', $4, $5, 250, 1, 'half_up', 51, 1949, NULL, NULL, $12, $13, 1300, 0, 100, 0, 'api', 'merchant-channel', 'Merchant channel', now() - interval '3 seconds'),
        ($7, now() - interval '2 seconds', $8, $9, 'other-order', 'other-merchant-product', 3000, 'CNY',
          'https://other.example.test/notify', 'paid', 'delivered', 'matched', 'none', $10, $11, 500, 2, 'ceiling', 152, 2848, now() - interval '1 second', now(), $14, NULL, 1200, 120, 100, 10, 'api', 'other-channel', 'Other channel', now())`,
      [newestOwnOrderId, merchantId, ownMerchantAppId, ownProductId, ownPricingVersionId, olderOwnOrderId, otherMerchantOrderId, otherMerchantId, otherMerchantAppId, otherProductId, otherPricingVersionId, agentId, channelPartnerId, outsideAgentId],
    );
    ownFinanceEntryId = randomUUID();
    await pool.query(
      `INSERT INTO merchant_finance_entry (
        id, merchant_id, entry_type, signed_amount_fen, balance_before_fen, balance_after_fen,
        reference_type, reference_id, reference_no, source_event_id, idempotency_key,
        description, occurred_at, created_at
      ) VALUES
        ($1, $2, 'collection_credit', 974, 0, 974,
         'payment_order', $3, 'own-order-newest', $4, 'portal-finance-own-entry',
         'Fixture collection settlement for own merchant.', now() - interval '4 minutes', now() - interval '4 minutes'),
        ($5, $6, 'manual_credit', 500, 0, 500,
         'merchant_manual_adjustment', $7, 'other-adjustment', NULL, 'portal-finance-other-entry',
         'Fixture adjustment for another merchant.', now() - interval '3 minutes', now() - interval '3 minutes')`,
      [ownFinanceEntryId, merchantId, newestOwnOrderId, randomUUID(), randomUUID(), otherMerchantId, randomUUID()],
    );
    const ownPaymentEventId = randomUUID();
    await pool.query(
      `INSERT INTO order_event (id, order_id, merchant_id, event_type, from_status, to_status, source, payload, occurred_at)
       VALUES ($1, $2, $3, 'payment_confirmed', 'awaiting_payment', 'paid', 'test_fixture', '{}'::jsonb, now() - interval '4 minutes')`,
      [ownPaymentEventId, newestOwnOrderId, merchantId],
    );
    await pool.query(`
      INSERT INTO partner_withdrawable_balance (owner_type, agent_id, channel_partner_id, available_amount_fen, updated_at)
      VALUES ('agent', $1, NULL, 10, now()), ('channel_partner', NULL, $2, 130, now())
    `, [agentId, channelPartnerId]);
    await pool.query(`
      INSERT INTO partner_finance_entry (
        id, owner_type, agent_id, channel_partner_id, entry_type, signed_amount_fen,
        balance_before_fen, balance_after_fen, reference_type, reference_id, reference_no,
        source_event_id, idempotency_key, description, occurred_at, created_at
      ) VALUES
        ($1, 'agent', $2, NULL, 'collection_credit', 10, 0, 10, 'payment_order', $3::uuid, ($3::uuid)::text, $4,
         'fixture-agent-credit', 'Fixture agent collection credit.', now() - interval '4 minutes', now() - interval '4 minutes'),
        ($5, 'channel_partner', NULL, $6, 'collection_credit', 130, 0, 130, 'payment_order', $3::uuid, ($3::uuid)::text, $4,
         'fixture-channel-credit', 'Fixture channel collection credit.', now() - interval '4 minutes', now() - interval '4 minutes')
    `, [randomUUID(), agentId, newestOwnOrderId, ownPaymentEventId, randomUUID(), channelPartnerId]);
    const ownNotificationAttemptId = randomUUID();
    const otherNotificationAttemptId = randomUUID();
    await pool.query(
      `INSERT INTO merchant_notification_schedule (
        order_id, merchant_id, app_id, state, automatic_attempt_count, delivered_at, created_at, updated_at
      ) VALUES
        ($1, $2, $3, 'delivered', 1, now() - interval '4 minutes', now() - interval '4 minutes', now() - interval '4 minutes'),
        ($4, $5, $6, 'delivered', 1, now() - interval '3 minutes', now() - interval '3 minutes', now() - interval '3 minutes')`,
      [newestOwnOrderId, merchantId, ownMerchantAppId, otherMerchantOrderId, otherMerchantId, otherMerchantAppId],
    );
    await pool.query(
      `INSERT INTO merchant_notification_attempt (
        id, order_id, merchant_id, app_id, trigger_type, automatic_attempt_no, target_url,
        payload_sha256, started_at
      ) VALUES
        ($1, $2, $3, $4, 'automatic', 1, 'https://merchant.example.test/notify', repeat('e', 64), now() - interval '4 minutes'),
        ($5, $6, $7, $8, 'automatic', 1, 'https://other.example.test/notify', repeat('f', 64), now() - interval '3 minutes')`,
      [ownNotificationAttemptId, newestOwnOrderId, merchantId, ownMerchantAppId, otherNotificationAttemptId, otherMerchantOrderId, otherMerchantId, otherMerchantAppId],
    );
    await pool.query(
      `INSERT INTO merchant_notification_attempt_result (
        id, attempt_id, outcome, response_status, completed_at
      ) VALUES
        ($1, $2, 'delivered', 200, now() - interval '4 minutes'),
        ($3, $4, 'delivered', 204, now() - interval '3 minutes')`,
      [randomUUID(), ownNotificationAttemptId, randomUUID(), otherNotificationAttemptId],
    );

    process.env.NODE_ENV = 'test';
    process.env.APP_MODE = 'all';
    process.env.METRICS_TOKEN = 'portal-authentication-test-metrics-token-that-is-long-enough';
    configureTestConsoleMfa();
    process.env.MERCHANT_API_KEYS_JSON = JSON.stringify([{
      merchantId: 'portal_test_merchant',
      apiKey: 'portal-authentication-api-key-that-is-long-enough',
    }]);
    app = await createApplication(false, 'all');
    await app.init();
  });

  afterEach(async () => {
    await app?.close();
    delete process.env.APP_MODE;
    delete process.env.MERCHANT_API_KEYS_JSON;
    clearTestConsoleMfa();
  });

  afterAll(async () => {
    await pool.end();
  });

  it('issues subject-bound sessions and exposes only merchant or agent scoped records', async () => {
    const channelLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/channel/auth/login',
      payload: { loginName: 'channel_admin', password, mfaCode: testMfaCode() },
    });
    expect(channelLogin.statusCode).toBe(201);
    const channelToken = channelLogin.json().accessToken as string;
    expect(channelLogin.json()).toMatchObject({
      principal: { subjectType: 'channel', channelPartnerId },
    });
    const channelMe = await app.inject({
      method: 'GET',
      url: '/api/v1/channel/auth/me',
      headers: { authorization: `Bearer ${channelToken}` },
    });
    expect(channelMe.statusCode).toBe(200);
    expect(channelMe.json()).toMatchObject({ subjectType: 'channel', channelPartnerId, mfaStatus: 'enabled' });
    const channelAtMerchantEndpoint = await app.inject({
      method: 'GET',
      url: '/api/v1/merchant/auth/me',
      headers: { authorization: `Bearer ${channelToken}` },
    });
    expect(channelAtMerchantEndpoint.statusCode).toBe(403);
    expect(channelAtMerchantEndpoint.json().error.code).toBe('CONSOLE_SUBJECT_FORBIDDEN');
    const portalCreatedFrom = new Date(Date.now() - 60 * 60 * 1_000).toISOString();
    const portalCreatedTo = new Date(Date.now() + 60 * 1_000).toISOString();
    const portalRange = `createdFrom=${encodeURIComponent(portalCreatedFrom)}&createdTo=${encodeURIComponent(portalCreatedTo)}`;
    const channelDashboard = await app.inject({
      method: 'GET', url: '/api/v1/channel/dashboard', headers: { authorization: `Bearer ${channelToken}` },
    });
    expect(channelDashboard.statusCode).toBe(200);
    expect(channelDashboard.json()).toMatchObject({
      dataScope: 'live',
      today: { orderCount: 2, paidOrderCount: 1, incomeFen: '130', successRate: 0.5 },
      availableBalance: { amountFen: '130', updatedAt: expect.any(String) },
    });
    const channelOrders = await app.inject({
      method: 'GET', url: `/api/v1/channel/orders?${portalRange}&page=1&pageSize=20`,
      headers: { authorization: `Bearer ${channelToken}` },
    });
    expect(channelOrders.statusCode).toBe(200);
    expect(channelOrders.json()).toMatchObject({
      items: expect.arrayContaining([expect.objectContaining({
        platformOrderId: newestOwnOrderId, merchantOrderNo: 'own-order-newest', amountFen: '130',
        incomeFen: '130', channelCostRateBps: 1300,
      })]),
      pagination: { page: 1, pageSize: 20, total: 2 },
    });
    expect(JSON.stringify(channelOrders.json())).not.toContain(otherMerchantOrderId);
    const channelFinance = await app.inject({
      method: 'GET', url: '/api/v1/channel/finance-entries?page=1&pageSize=20',
      headers: { authorization: `Bearer ${channelToken}` },
    });
    expect(channelFinance.statusCode).toBe(200);
    expect(channelFinance.json()).toMatchObject({
      items: [expect.objectContaining({ signedAmountFen: '130', balanceAfterFen: '130', referenceNo: newestOwnOrderId })],
      pagination: { page: 1, pageSize: 20, total: 1 },
    });
    const channelStatistics = await app.inject({
      method: 'GET', url: `/api/v1/channel/channel-statistics?${portalRange}`,
      headers: { authorization: `Bearer ${channelToken}` },
    });
    expect(channelStatistics.statusCode).toBe(200);
    expect(channelStatistics.json()).toMatchObject({
      items: [{ channelCode: 'merchant-channel', orderCount: 2, paidOrderCount: 1, incomeFen: '130', feeFen: '0' }],
      summary: { orderCount: 2, paidOrderCount: 1, incomeFen: '130', feeFen: '0' },
    });
    const channelStatement = await app.inject({
      method: 'GET', url: `/api/v1/channel/daily-statement?${portalRange}`,
      headers: { authorization: `Bearer ${channelToken}` },
    });
    expect(channelStatement.statusCode).toBe(200);
    expect(channelStatement.json().items).toEqual([expect.objectContaining({ orderCount: 2, paidOrderCount: 1, incomeFen: '130' })]);
    const channelRates = await app.inject({
      method: 'GET', url: '/api/v1/channel/rates', headers: { authorization: `Bearer ${channelToken}` },
    });
    expect(channelRates.statusCode).toBe(200);
    expect(channelRates.json()).toEqual({ dataScope: 'live', items: [{ channelCode: 'merchant-channel', channelName: 'Merchant channel', rateBps: 1300, rateSource: 'current_config' }] });
    const channelScopeOverride = await app.inject({
      method: 'GET', url: `/api/v1/channel/orders?${portalRange}&channelPartnerId=2`,
      headers: { authorization: `Bearer ${channelToken}` },
    });
    expect(channelScopeOverride.statusCode).toBe(400);
    expect(channelScopeOverride.json().error.code).toBe('INVALID_CHANNEL_ORDER_LIST_REQUEST');

    const merchantLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/merchant/auth/login',
      payload: { loginName: 'merchant_admin', password, mfaCode: testMfaCode() },
    });
    expect(merchantLogin.statusCode).toBe(201);
    const merchantToken = merchantLogin.json().accessToken as string;
    expect(merchantLogin.json()).toMatchObject({
      principal: { subjectType: 'merchant', merchantId },
    });

    const merchantMe = await app.inject({
      method: 'GET',
      url: '/api/v1/merchant/auth/me',
      headers: { authorization: `Bearer ${merchantToken}` },
    });
    expect(merchantMe.statusCode).toBe(200);
    expect(merchantMe.json()).toMatchObject({ subjectType: 'merchant', merchantId, mfaStatus: 'enabled' });

    const merchantSecondLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/merchant/auth/login',
      payload: { loginName: 'merchant_admin', password, mfaCode: testMfaCode() },
    });
    expect(merchantSecondLogin.statusCode).toBe(201);
    const merchantSecondToken = merchantSecondLogin.json().accessToken as string;
    const merchantSessions = await app.inject({
      method: 'GET',
      url: '/api/v1/merchant/auth/sessions',
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(merchantSessions.statusCode).toBe(200);
    expect(merchantSessions.json().items).toEqual(expect.arrayContaining([
      expect.objectContaining({ current: true, mfaVerifiedAt: expect.any(String), sourceIp: '127.0.0.1' }),
      expect.objectContaining({ current: false, mfaVerifiedAt: expect.any(String), sourceIp: '127.0.0.1' }),
    ]));
    expect(JSON.stringify(merchantSessions.json())).not.toContain(merchantToken);
    const oldMerchantSessionId = merchantSessions.json().items.find((item: { current: boolean }) => !item.current)?.id as string | undefined;
    if (!oldMerchantSessionId) throw new Error('Expected an earlier merchant session.');
    const revokeOldMerchantSession = await app.inject({
      method: 'POST',
      url: `/api/v1/merchant/auth/sessions/${oldMerchantSessionId}/revoke`,
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(revokeOldMerchantSession.statusCode).toBe(201);
    expect(revokeOldMerchantSession.json()).toEqual({ status: 'ok' });
    const oldMerchantSession = await app.inject({
      method: 'GET',
      url: '/api/v1/merchant/auth/me',
      headers: { authorization: `Bearer ${merchantToken}` },
    });
    expect(oldMerchantSession.statusCode).toBe(401);
    const selfRevoke = await app.inject({
      method: 'POST',
      url: `/api/v1/merchant/auth/sessions/${merchantSessions.json().items.find((item: { current: boolean }) => item.current)?.id}/revoke`,
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(selfRevoke.statusCode).toBe(409);
    expect(selfRevoke.json().error.code).toBe('CONSOLE_CURRENT_SESSION_REQUIRES_LOGOUT');

    // The merchant application catalogue is intentionally no longer a portal
    // surface. The durable merchant_app rows remain internal to API-key
    // authentication and the operations credential workflow.
    const removedApplications = await app.inject({
      method: 'GET',
      url: '/api/v1/merchant/apps?limit=20',
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(removedApplications.statusCode).toBe(404);

    const ownProducts = await app.inject({
      method: 'GET',
      url: '/api/v1/merchant/products?limit=20',
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(ownProducts.statusCode).toBe(200);
    expect(ownProducts.json()).toEqual({
      items: [{
        productCode: 'alipay-web',
        displayName: 'Alipay Web',
        paymentMethod: 'scan',
        productStatus: 'active',
        merchantProductStatus: 'active',
        minAmountFen: 100,
        maxAmountFen: 1_000_000,
        pricing: {
          version: 1,
          merchantRateBps: 250,
          merchantFixedFeeFen: 1,
          roundingMode: 'half_up',
          effectiveFrom: expect.any(String),
        },
      }],
      nextAfterProductCode: null,
    });
    const merchantChannelRates = await app.inject({
      method: 'GET',
      url: '/api/v1/merchant/products/channel-rates',
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(merchantChannelRates.statusCode).toBe(200);
    expect(merchantChannelRates.json()).toEqual({
      items: [{
        productCode: 'alipay-web',
        channelCode: 'merchant-channel',
        channelName: 'Merchant channel',
        merchantOperatingRateBps: 1800,
        merchantOperatingFixedFeeFen: 0,
      }],
    });

    const secondOwnProductId = randomUUID();
    await pool.query(
      `INSERT INTO product (id, product_code, display_name, payment_method, status)
       VALUES ($1, 'wechat-web', 'WeChat Web', 'scan', 'active')`,
      [secondOwnProductId],
    );
    await pool.query(
      `INSERT INTO merchant_product (id, merchant_id, product_id, min_amount_fen, max_amount_fen, status)
       VALUES ($1, $2, $3, 300, 3000000, 'active')`,
      [randomUUID(), merchantId, secondOwnProductId],
    );
    const pagedOwnProducts = await app.inject({
      method: 'GET',
      url: '/api/v1/merchant/products?page=1&pageSize=1',
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(pagedOwnProducts.statusCode).toBe(200);
    expect(pagedOwnProducts.json()).toMatchObject({
      items: [{ productCode: 'alipay-web' }],
      nextAfterProductCode: null,
      pagination: { page: 1, pageSize: 1, total: 2 },
    });
    const filteredOwnProducts = await app.inject({
      method: 'GET',
      url: '/api/v1/merchant/products?page=1&pageSize=10&productCode=wechat-web&displayName=WeChat',
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(filteredOwnProducts.statusCode).toBe(200);
    expect(filteredOwnProducts.json()).toMatchObject({
      items: [{ productCode: 'wechat-web', displayName: 'WeChat Web', minAmountFen: 300, maxAmountFen: 3_000_000 }],
      pagination: { page: 1, pageSize: 10, total: 1 },
    });
    const mixedProductPagination = await app.inject({
      method: 'GET',
      url: '/api/v1/merchant/products?page=1&afterProductCode=alipay-web',
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(mixedProductPagination.statusCode).toBe(400);
    expect(mixedProductPagination.json().error.code).toBe('INVALID_MERCHANT_PRODUCT_LIST_REQUEST');
    await pool.query(
      'DELETE FROM merchant_product WHERE merchant_id = $1 AND product_id = $2',
      [merchantId, secondOwnProductId],
    );
    await pool.query('DELETE FROM product WHERE id = $1', [secondOwnProductId]);

    const clientSuppliedMerchantId = await app.inject({
      method: 'GET',
      url: '/api/v1/merchant/products?merchantId=10099',
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(clientSuppliedMerchantId.statusCode).toBe(400);
    expect(clientSuppliedMerchantId.json().error.code).toBe('INVALID_MERCHANT_PRODUCT_LIST_REQUEST');

    const ownFinanceEntries = await app.inject({
      method: 'GET',
      url: '/api/v1/merchant/finance/entries?page=1&pageSize=20&entryType=collection_credit&orderNo=own-order-newest',
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(ownFinanceEntries.statusCode).toBe(200);
    expect(ownFinanceEntries.json()).toMatchObject({
      asOf: expect.any(String),
      dataScope: 'live',
      pagination: { page: 1, pageSize: 20, total: 1 },
      timeRange: { occurredFrom: null, occurredTo: null },
      items: [{
        entryId: ownFinanceEntryId,
        entryType: 'collection_credit',
        merchantOrderNo: 'own-order-newest',
        platformOrderId: newestOwnOrderId,
        balanceBeforeFen: 0,
        signedAmountFen: 974,
        balanceAfterFen: 974,
        referenceType: 'payment_order',
        referenceId: newestOwnOrderId,
        referenceNo: 'own-order-newest',
        description: 'Fixture collection settlement for own merchant.',
        occurredAt: expect.any(String),
        createdAt: expect.any(String),
      }],
    });
    const otherMerchantFinanceEntries = await app.inject({
      method: 'GET',
      url: '/api/v1/merchant/finance/entries?page=1&pageSize=20&orderNo=other-order',
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(otherMerchantFinanceEntries.statusCode).toBe(200);
    expect(otherMerchantFinanceEntries.json()).toMatchObject({ items: [], pagination: { total: 0 } });
    const clientSuppliedFinanceMerchant = await app.inject({
      method: 'GET',
      url: '/api/v1/merchant/finance/entries?merchantId=10099',
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(clientSuppliedFinanceMerchant.statusCode).toBe(400);
    expect(clientSuppliedFinanceMerchant.json().error.code).toBe('INVALID_MERCHANT_FINANCE_ENTRY_LIST_REQUEST');
    const incompleteFinanceRange = await app.inject({
      method: 'GET',
      url: '/api/v1/merchant/finance/entries?occurredFrom=2020-01-01T00:00:00.000Z',
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(incompleteFinanceRange.statusCode).toBe(400);
    expect(incompleteFinanceRange.json().error.code).toBe('INVALID_MERCHANT_FINANCE_ENTRY_LIST_REQUEST');

    const balanceUpdatedAt = new Date();
    await pool.query(
      `INSERT INTO merchant_withdrawable_balance (merchant_id, available_amount_fen, updated_at)
       VALUES ($1, 974, $2)`,
      [merchantId, balanceUpdatedAt],
    );
    const merchantDashboard = await app.inject({
      method: 'GET',
      url: '/api/v1/merchant/dashboard',
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(merchantDashboard.statusCode).toBe(200);
    expect(merchantDashboard.json()).toMatchObject({
      asOf: expect.any(String),
      availableBalanceFen: 974,
      availableBalanceUpdatedAt: balanceUpdatedAt.toISOString(),
      dataScope: 'live',
      timezone: 'Asia/Shanghai',
      today: {
        orderCount: 2,
        paidOrderCount: 1,
        unpaidOrderCount: 1,
        requestedAmountFen: 3000,
        paidAmountFen: 1000,
        unpaidAmountFen: 2000,
        merchantFeeFen: 26,
        merchantSettlementFen: 974,
        successRate: 0.5,
      },
    });
    expect(merchantDashboard.json().incomeTrend).toHaveLength(15);
    expect(merchantDashboard.json().incomeTrend).toContainEqual(expect.objectContaining({
      orderCount: 2,
      paidOrderCount: 1,
      unpaidOrderCount: 1,
      merchantSettlementFen: 974,
    }));
    expect(merchantDashboard.json().incomeTrend).toContainEqual(expect.objectContaining({
      orderCount: 0,
      paidOrderCount: 0,
      unpaidOrderCount: 0,
      merchantSettlementFen: 0,
    }));

    const merchantEndpointDefaults = await app.inject({
      method: 'GET',
      url: '/api/v1/merchant/integration-endpoints',
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(merchantEndpointDefaults.statusCode).toBe(200);
    expect(merchantEndpointDefaults.json()).toMatchObject({
      usesRuntimeDefault: true,
      paymentUrl: expect.stringMatching(/\/merchant\/pay$/),
      queryUrl: expect.stringMatching(/\/merchant\/query$/),
      balanceUrl: expect.stringMatching(/\/merchant\/balance$/),
      documentationUrl: expect.stringMatching(/\/docs\/index\.html$/),
    });

    const endpointManagerLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/auth/login',
      payload: { loginName: 'order_reader', password, subjectType: 'platform', mfaCode: testMfaCode() },
    });
    expect(endpointManagerLogin.statusCode).toBe(201);
    const endpointManagerToken = endpointManagerLogin.json().accessToken as string;
    const endpointUpdate = await app.inject({
      method: 'PUT',
      url: '/api/v1/manage/merchant-integration-endpoints',
      headers: { authorization: `Bearer ${endpointManagerToken}` },
      payload: { publicBaseUrl: 'https://198.51.100.42:8443' },
    });
    expect(endpointUpdate.statusCode).toBe(200);
    expect(endpointUpdate.json()).toMatchObject({
      usesRuntimeDefault: false,
      paymentUrl: 'https://198.51.100.42:8443/merchant/pay',
      queryUrl: 'https://198.51.100.42:8443/merchant/query',
      balanceUrl: 'https://198.51.100.42:8443/merchant/balance',
      documentationUrl: 'https://198.51.100.42:8443/docs/index.html',
    });
    const merchantEndpointUpdated = await app.inject({
      method: 'GET',
      url: '/api/v1/merchant/integration-endpoints',
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(merchantEndpointUpdated.statusCode).toBe(200);
    expect(merchantEndpointUpdated.json().paymentUrl).toBe('https://198.51.100.42:8443/merchant/pay');
    const endpointAudit = await pool.query<{ action: string }>(`
      SELECT action
      FROM audit_event
      WHERE action = 'merchant.integration_endpoint_config_updated'
    `);
    expect(endpointAudit.rows).toHaveLength(1);

    const channelSuccess = await app.inject({
      method: 'GET',
      url: '/api/v1/merchant/statistics/channel-success',
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(channelSuccess.statusCode).toBe(200);
    expect(channelSuccess.json()).toMatchObject({
      asOf: expect.any(String),
      dataScope: 'live',
      successRateThresholdVersion: expect.any(String),
      summary: {
        orderCount: 2,
        paidOrderCount: 1,
        unpaidOrderCount: 1,
        requestedAmountFen: 3000,
        paidAmountFen: 1000,
        merchantFeeFen: 26,
        merchantSettlementFen: 974,
        successRate: 0.5,
        successRateLevel: 'normal',
      },
      timezone: 'Asia/Shanghai',
      items: [expect.objectContaining({
        channelCode: 'merchant-channel',
        channelName: 'Merchant channel',
        orderCount: 2,
        paidOrderCount: 1,
        failedOrderCount: 1,
        successRate: 0.5,
        successRateLevel: 'normal',
      })],
    });

    const dailyStatement = await app.inject({
      method: 'GET',
      url: '/api/v1/merchant/statements/daily',
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(dailyStatement.statusCode).toBe(200);
    expect(dailyStatement.json()).toMatchObject({
      asOf: expect.any(String),
      dataScope: 'live',
      pagination: { page: 1, pageSize: 10, total: 1 },
      timezone: 'Asia/Shanghai',
      items: [expect.objectContaining({
        asOf: expect.any(String),
        orderCount: 2,
        paidOrderCount: 1,
        unpaidOrderCount: 1,
        requestedAmountFen: 3000,
        paidAmountFen: 1000,
        unpaidAmountFen: 2000,
        merchantFeeFen: 26,
        merchantSettlementFen: 974,
        statementState: 'preliminary',
        successRate: 0.5,
        successRateLevel: 'normal',
      })],
    });

    const channelDaily = await app.inject({
      method: 'GET',
      url: '/api/v1/merchant/statistics/channel-daily?channelCode=merchant-channel',
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(channelDaily.statusCode).toBe(200);
    expect(channelDaily.json()).toMatchObject({
      asOf: expect.any(String),
      dataScope: 'live',
      timezone: 'Asia/Shanghai',
      summary: {
        orderCount: 2,
        paidOrderCount: 1,
        unpaidOrderCount: 1,
        requestedAmountFen: 3000,
        paidAmountFen: 1000,
        merchantFeeFen: 26,
        merchantSettlementFen: 974,
        successRate: 0.5,
        successRateLevel: 'normal',
      },
      items: [expect.objectContaining({
        channelCode: 'merchant-channel',
        orderCount: 2,
        paidOrderCount: 1,
        failedOrderCount: 1,
        successRateLevel: 'normal',
      })],
    });

    const thresholdDefaults = await app.inject({
      method: 'GET',
      url: '/api/v1/manage/merchant-success-rate-thresholds',
      headers: { authorization: `Bearer ${endpointManagerToken}` },
    });
    expect(thresholdDefaults.statusCode).toBe(200);
    expect(thresholdDefaults.json()).toMatchObject({
      criticalThresholdPercent: 20,
      lowThresholdPercent: 40,
      goodThresholdPercent: 60,
      highThresholdPercent: 80,
    });
    const invalidThresholdUpdate = await app.inject({
      method: 'PUT',
      url: '/api/v1/manage/merchant-success-rate-thresholds',
      headers: { authorization: `Bearer ${endpointManagerToken}` },
      payload: {
        criticalThresholdPercent: 20,
        lowThresholdPercent: 20,
        goodThresholdPercent: 60,
        highThresholdPercent: 80,
      },
    });
    expect(invalidThresholdUpdate.statusCode).toBe(400);
    expect(invalidThresholdUpdate.json().error.code).toBe('INVALID_MERCHANT_SUCCESS_RATE_THRESHOLD_CONFIG');
    const thresholdUpdate = await app.inject({
      method: 'PUT',
      url: '/api/v1/manage/merchant-success-rate-thresholds',
      headers: { authorization: `Bearer ${endpointManagerToken}` },
      payload: {
        criticalThresholdPercent: 10,
        lowThresholdPercent: 20,
        goodThresholdPercent: 40,
        highThresholdPercent: 80,
      },
    });
    expect(thresholdUpdate.statusCode).toBe(200);
    expect(thresholdUpdate.json()).toMatchObject({
      criticalThresholdPercent: 10,
      lowThresholdPercent: 20,
      goodThresholdPercent: 40,
      highThresholdPercent: 80,
    });
    const reclassifiedChannelSuccess = await app.inject({
      method: 'GET',
      url: '/api/v1/merchant/statistics/channel-success',
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(reclassifiedChannelSuccess.statusCode).toBe(200);
    expect(reclassifiedChannelSuccess.json()).toMatchObject({
      summary: { successRateLevel: 'good' },
      items: [expect.objectContaining({ successRateLevel: 'good' })],
    });
    const thresholdAudit = await pool.query<{ action: string }>(`
      SELECT action
      FROM audit_event
      WHERE action = 'merchant.success_rate_threshold_config_updated'
    `);
    expect(thresholdAudit.rows).toHaveLength(1);

    const invalidChannelStatisticScope = await app.inject({
      method: 'GET',
      url: '/api/v1/merchant/statistics/channel-success?merchantId=10099',
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(invalidChannelStatisticScope.statusCode).toBe(400);
    expect(invalidChannelStatisticScope.json().error.code).toBe('INVALID_MERCHANT_CHANNEL_SUCCESS_REQUEST');

    const incompleteChannelStatisticRange = await app.inject({
      method: 'GET',
      url: '/api/v1/merchant/statistics/channel-success?createdFrom=2020-01-01T00:00:00.000Z',
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(incompleteChannelStatisticRange.statusCode).toBe(400);
    expect(incompleteChannelStatisticRange.json().error.code).toBe('INVALID_MERCHANT_CHANNEL_SUCCESS_REQUEST');

    const ownOrders = await app.inject({
      method: 'GET',
      url: '/api/v1/merchant/orders?limit=1',
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(ownOrders.statusCode).toBe(200);
    expect(ownOrders.json()).toMatchObject({
      items: [{
        platformOrderId: newestOwnOrderId,
        merchantOrderNo: 'own-order-newest',
        amountFen: 1000,
        channelCode: 'merchant-channel',
        channelName: 'Merchant channel',
        orderSource: 'api',
        isCrossDayNotification: false,
        notificationDeliveredAt: expect.any(String),
        orderStatus: 'paid',
        paidAt: expect.any(String),
        paymentDurationSeconds: expect.any(Number),
        storageTier: 'live',
      }],
      nextCursor: { orderId: newestOwnOrderId, createdAt: expect.any(String) },
      storageTiers: ['live'],
    });
    const nextCursor = ownOrders.json().nextCursor as { createdAt: string; orderId: string };
    const olderOrders = await app.inject({
      method: 'GET',
      url: `/api/v1/merchant/orders?limit=1&afterCreatedAt=${encodeURIComponent(nextCursor.createdAt)}&afterOrderId=${nextCursor.orderId}`,
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(olderOrders.statusCode).toBe(200);
    expect(olderOrders.json()).toMatchObject({ items: [{ platformOrderId: olderOwnOrderId, merchantOrderNo: 'own-order-older' }] });
    const paidRangeTo = new Date();
    const paidRangeFrom = new Date(paidRangeTo.getTime() - 30 * 86_400_000);
    const pagedPaidOrder = await app.inject({
      method: 'GET',
      url: `/api/v1/merchant/orders?page=1&pageSize=20&orderNo=${newestOwnOrderId}&productCode=alipay-web&channelCode=merchant-channel&orderSource=api&isCrossDayNotification=false&notificationStatus=delivered&orderStatus=paid&paidFrom=${encodeURIComponent(paidRangeFrom.toISOString())}&paidTo=${encodeURIComponent(paidRangeTo.toISOString())}`,
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(pagedPaidOrder.statusCode).toBe(200);
    expect(pagedPaidOrder.json()).toMatchObject({
      items: [{
        platformOrderId: newestOwnOrderId,
        paidAt: expect.any(String),
        paymentDurationSeconds: expect.any(Number),
        channelCode: 'merchant-channel',
        channelName: 'Merchant channel',
        orderSource: 'api',
        isCrossDayNotification: false,
        notificationDeliveredAt: expect.any(String),
      }],
      nextCursor: null,
      pagination: { page: 1, pageSize: 20, total: 1 },
      storageTiers: ['live'],
    });
    const multiStatusOrders = await app.inject({
      method: 'GET',
      url: '/api/v1/merchant/orders?page=1&pageSize=20&orderStatus=paid&orderStatus=awaiting_payment',
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(multiStatusOrders.statusCode).toBe(200);
    expect(multiStatusOrders.json()).toMatchObject({
      items: expect.arrayContaining([
        expect.objectContaining({ platformOrderId: newestOwnOrderId, orderStatus: 'paid' }),
        expect.objectContaining({ platformOrderId: olderOwnOrderId, orderStatus: 'awaiting_payment' }),
      ]),
      pagination: { total: 2 },
    });
    const crossDayOrderId = randomUUID();
    const crossDayAttemptId = randomUUID();
    await pool.query(
      `INSERT INTO payment_order_registry (
        order_id, merchant_id, app_id, merchant_order_no, request_fingerprint, storage_tier, created_at
      ) VALUES ($1, $2, $3, 'own-order-cross-day', repeat('c', 64), 'live', now() - interval '2 days')`,
      [crossDayOrderId, merchantId, ownMerchantAppId],
    );
    await pool.query(
      `INSERT INTO payment_order (
        id, created_at, merchant_id, app_id, merchant_order_no, product_code, amount_fen, currency,
        notify_url, order_status, notification_status, reconciliation_status, repair_status,
        product_id, merchant_pricing_version_id, merchant_rate_bps, merchant_fixed_fee_fen,
        merchant_rounding_mode, merchant_fee_fen, merchant_settlement_fen, paid_at, notification_delivered_at,
        order_source, channel_code, channel_name, updated_at
      ) VALUES (
        $1, now() - interval '2 days', $2, $3, 'own-order-cross-day', 'alipay-web', 1200, 'CNY',
        'https://merchant.example.test/notify', 'paid', 'delivered', 'matched', 'none',
        $4, $5, 250, 1, 'half_up', 31, 1169, now() - interval '1 day', now() - interval '1 minute',
        'api', 'merchant-channel', 'Merchant channel', now() - interval '1 minute'
      )`,
      [crossDayOrderId, merchantId, ownMerchantAppId, ownProductId, ownPricingVersionId],
    );
    await pool.query(
      `INSERT INTO merchant_notification_schedule (
        order_id, merchant_id, app_id, state, automatic_attempt_count, delivered_at, created_at, updated_at
      ) VALUES ($1, $2, $3, 'delivered', 1, now() - interval '1 minute', now() - interval '2 days', now() - interval '1 minute')`,
      [crossDayOrderId, merchantId, ownMerchantAppId],
    );
    await pool.query(
      `INSERT INTO merchant_notification_attempt (
        id, order_id, merchant_id, app_id, trigger_type, automatic_attempt_no, target_url, payload_sha256, started_at
      ) VALUES ($1, $2, $3, $4, 'automatic', 1, 'https://merchant.example.test/notify', repeat('a', 64), now() - interval '1 minute')`,
      [crossDayAttemptId, crossDayOrderId, merchantId, ownMerchantAppId],
    );
    await pool.query(
      `INSERT INTO merchant_notification_attempt_result (id, attempt_id, outcome, response_status, completed_at)
       VALUES ($1, $2, 'delivered', 200, now() - interval '1 minute')`,
      [randomUUID(), crossDayAttemptId],
    );
    await pool.query(
      `INSERT INTO order_event (id, order_id, merchant_id, event_type, from_status, to_status, source, payload, occurred_at)
       VALUES ($1, $2, $3, 'payment_confirmed', 'awaiting_payment', 'paid', 'test_fixture', '{}'::jsonb, now() - interval '1 day')`,
      [randomUUID(), crossDayOrderId, merchantId],
    );
    const crossDayRangeTo = new Date();
    const crossDayRangeFrom = new Date(crossDayRangeTo.getTime() - 3 * 86_400_000);
    const crossDayPaidOrder = await app.inject({
      method: 'GET',
      url: `/api/v1/merchant/orders?page=1&pageSize=20&orderNo=${crossDayOrderId}&isCrossDayNotification=true&createdFrom=${encodeURIComponent(crossDayRangeFrom.toISOString())}&createdTo=${encodeURIComponent(crossDayRangeTo.toISOString())}`,
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(crossDayPaidOrder.statusCode).toBe(200);
    expect(crossDayPaidOrder.json()).toMatchObject({
      items: [expect.objectContaining({ platformOrderId: crossDayOrderId, isCrossDayNotification: true })],
      pagination: { total: 1 },
    });
    const pagedDailyStatement = await app.inject({
      method: 'GET',
      url: `/api/v1/merchant/statements/daily?createdFrom=${encodeURIComponent(new Date(Date.now() - 3 * 86_400_000).toISOString())}&createdTo=${encodeURIComponent(new Date().toISOString())}&page=2&pageSize=2`,
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(pagedDailyStatement.statusCode).toBe(200);
    expect(pagedDailyStatement.json().pagination).toEqual({ page: 2, pageSize: 2, total: 4 });
    expect(pagedDailyStatement.json().items[0]).toMatchObject({
      businessDate: expect.any(String),
      statementState: 'preliminary',
    });
    expect(pagedDailyStatement.json().items).toHaveLength(2);
    const incompletePaidRange = await app.inject({
      method: 'GET',
      url: '/api/v1/merchant/orders?paidFrom=2020-01-01T00:00:00.000Z',
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(incompletePaidRange.statusCode).toBe(400);
    expect(incompletePaidRange.json().error.code).toBe('INVALID_MERCHANT_ORDER_LIST_REQUEST');
    const invalidNotificationStatus = await app.inject({
      method: 'GET',
      url: '/api/v1/merchant/orders?notificationStatus=unknown-state',
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(invalidNotificationStatus.statusCode).toBe(400);
    expect(invalidNotificationStatus.json().error.code).toBe('INVALID_MERCHANT_ORDER_LIST_REQUEST');
    const invalidOrderSource = await app.inject({
      method: 'GET',
      url: '/api/v1/merchant/orders?orderSource=unsupported',
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(invalidOrderSource.statusCode).toBe(400);
    expect(invalidOrderSource.json().error.code).toBe('INVALID_MERCHANT_ORDER_LIST_REQUEST');
    const invalidCrossDayNotification = await app.inject({
      method: 'GET',
      url: '/api/v1/merchant/orders?isCrossDayNotification=1',
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(invalidCrossDayNotification.statusCode).toBe(400);
    expect(invalidCrossDayNotification.json().error.code).toBe('INVALID_MERCHANT_ORDER_LIST_REQUEST');
    const clientSuppliedOrderMerchant = await app.inject({
      method: 'GET', url: '/api/v1/merchant/orders?merchantId=10099',
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(clientSuppliedOrderMerchant.statusCode).toBe(400);
    expect(clientSuppliedOrderMerchant.json().error.code).toBe('INVALID_MERCHANT_ORDER_LIST_REQUEST');
    const ownOrderDetail = await app.inject({
      method: 'GET', url: `/api/v1/merchant/orders/${newestOwnOrderId}`,
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(ownOrderDetail.statusCode).toBe(200);
    expect(ownOrderDetail.json()).toMatchObject({
      platformOrderId: newestOwnOrderId,
      merchantOrderNo: 'own-order-newest',
      paidAt: expect.any(String),
      paymentDurationSeconds: expect.any(Number),
      channelCode: 'merchant-channel',
      channelName: 'Merchant channel',
      orderSource: 'api',
      isCrossDayNotification: false,
      notificationStatus: 'delivered',
      reconciliationStatus: 'matched',
      repairStatus: 'none',
      notificationDeliveredAt: expect.any(String),
      notificationAttemptCount: 1,
      latestNotificationAttemptAt: expect.any(String),
      events: [{ eventType: 'payment_confirmed', fromStatus: 'awaiting_payment', toStatus: 'paid', source: 'test_fixture' }],
    });
    const ownNotificationAttempts = await app.inject({
      method: 'GET', url: '/api/v1/merchant/orders/notifications?limit=20&merchantOrderNo=own-order-newest',
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(ownNotificationAttempts.statusCode).toBe(200);
    expect(ownNotificationAttempts.json()).toEqual({
      items: [{
        attemptId: expect.any(String),
        automaticAttemptNo: 1,
        completedAt: expect.any(String),
        merchantOrderNo: 'own-order-newest',
        notificationState: 'delivered',
        outcome: 'delivered',
        platformOrderId: newestOwnOrderId,
        responseStatus: 200,
        startedAt: expect.any(String),
        triggerType: 'automatic',
      }],
      nextCursor: null,
    });
    const otherOrderDetail = await app.inject({
      method: 'GET', url: `/api/v1/merchant/orders/${otherMerchantOrderId}`,
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(otherOrderDetail.statusCode).toBe(404);
    expect(otherOrderDetail.json().error.code).toBe('MERCHANT_ORDER_NOT_FOUND');

    const merchantAtManage = await app.inject({
      method: 'GET',
      url: '/api/v1/manage/auth/me',
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(merchantAtManage.statusCode).toBe(403);
    expect(merchantAtManage.json().error.code).toBe('CONSOLE_SUBJECT_FORBIDDEN');

    const agentLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/agent/auth/login',
      payload: { loginName: 'agent_admin', password, mfaCode: testMfaCode() },
    });
    expect(agentLogin.statusCode).toBe(201);
    const agentToken = agentLogin.json().accessToken as string;
    expect(agentLogin.json()).toMatchObject({ principal: { subjectType: 'agent', agentId } });

    const agentMe = await app.inject({
      method: 'GET',
      url: '/api/v1/agent/auth/me',
      headers: { authorization: `Bearer ${agentToken}` },
    });
    expect(agentMe.statusCode).toBe(200);
    expect(agentMe.json()).toMatchObject({ subjectType: 'agent', agentId, mfaStatus: 'enabled' });
    const agentDashboard = await app.inject({
      method: 'GET', url: '/api/v1/agent/dashboard', headers: { authorization: `Bearer ${agentToken}` },
    });
    expect(agentDashboard.statusCode).toBe(200);
    expect(agentDashboard.json()).toMatchObject({
      dataScope: 'live',
      today: { orderCount: 2, paidOrderCount: 1, incomeFen: '10', successRate: 0.5 },
      availableBalance: { amountFen: '10', updatedAt: expect.any(String) },
    });
    const agentFinance = await app.inject({
      method: 'GET', url: '/api/v1/agent/finance-entries?page=1&pageSize=20',
      headers: { authorization: `Bearer ${agentToken}` },
    });
    expect(agentFinance.statusCode).toBe(200);
    expect(agentFinance.json()).toMatchObject({
      items: [expect.objectContaining({ signedAmountFen: '10', balanceAfterFen: '10', referenceNo: `${newestOwnOrderId.slice(0, 4)}****${newestOwnOrderId.slice(-4)}` })],
      pagination: { page: 1, pageSize: 20, total: 1 },
    });
    expect(JSON.stringify(agentFinance.json())).not.toContain(newestOwnOrderId);
    const agentChannelStatistics = await app.inject({
      method: 'GET', url: `/api/v1/agent/channel-statistics?${portalRange}`,
      headers: { authorization: `Bearer ${agentToken}` },
    });
    expect(agentChannelStatistics.statusCode).toBe(200);
    expect(agentChannelStatistics.json()).toMatchObject({
      items: [{ channelCode: 'merchant-channel', orderCount: 2, paidOrderCount: 1, incomeFen: '10', feeFen: '0' }],
      summary: { orderCount: 2, paidOrderCount: 1, incomeFen: '10', feeFen: '0' },
    });
    expect(JSON.stringify(agentChannelStatistics.json())).not.toMatch(/supplierCost|merchantFee|channelSupplierCost/i);
    const agentStatement = await app.inject({
      method: 'GET', url: `/api/v1/agent/daily-statement?${portalRange}`,
      headers: { authorization: `Bearer ${agentToken}` },
    });
    expect(agentStatement.statusCode).toBe(200);
    expect(agentStatement.json().root).toMatchObject({
      key: 'total', orderCount: 2, paidOrderCount: 1, incomeFen: '10',
    });
    expect(agentStatement.json().root.children).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: `merchant:${merchantNo}`, orderCount: 2, paidOrderCount: 1, incomeFen: '10', children: [] }),
      expect.objectContaining({ key: `merchant:${descendantMerchantNo}`, orderCount: 0, paidOrderCount: 0, incomeFen: '0', children: [] }),
    ]));
    const agentRates = await app.inject({
      method: 'GET', url: '/api/v1/agent/rates', headers: { authorization: `Bearer ${agentToken}` },
    });
    expect(agentRates.statusCode).toBe(200);
    expect(agentRates.json()).toEqual({ dataScope: 'live', items: [{ channelCode: 'merchant-channel', channelName: 'Merchant channel', rateBps: 100, rateSource: 'current_config' }] });

    const agentAtMerchantDashboard = await app.inject({
      method: 'GET',
      url: '/api/v1/merchant/dashboard',
      headers: { authorization: `Bearer ${agentToken}` },
    });
    expect(agentAtMerchantDashboard.statusCode).toBe(403);
    expect(agentAtMerchantDashboard.json().error.code).toBe('CONSOLE_SUBJECT_FORBIDDEN');

    const agentSessions = await app.inject({
      method: 'GET',
      url: '/api/v1/agent/auth/sessions',
      headers: { authorization: `Bearer ${agentToken}` },
    });
    expect(agentSessions.statusCode).toBe(200);
    expect(agentSessions.json().items).toEqual(expect.arrayContaining([
      expect.objectContaining({ current: true, mfaVerifiedAt: expect.any(String), sourceIp: '127.0.0.1' }),
    ]));
    expect(JSON.stringify(agentSessions.json())).not.toContain(agentToken);

    const scopedSubagents = await app.inject({
      method: 'GET', url: '/api/v1/agent/subagents?limit=20',
      headers: { authorization: `Bearer ${agentToken}` },
    });
    expect(scopedSubagents.statusCode).toBe(200);
    expect(scopedSubagents.json()).toEqual({ items: [], nextAfterAgentNo: null });

    const scopedMerchants = await app.inject({
      method: 'GET', url: '/api/v1/agent/merchants?limit=20',
      headers: { authorization: `Bearer ${agentToken}` },
    });
    expect(scopedMerchants.statusCode).toBe(200);
    expect(scopedMerchants.json().items).toEqual(expect.arrayContaining([
      expect.objectContaining({ merchantNo, displayName: 'Portal authentication merchant', assignedAgentNo: rootAgentNo, relationDepth: 0 }),
      expect.objectContaining({ merchantNo: descendantMerchantNo, displayName: 'Descendant merchant', assignedAgentNo: rootAgentNo, relationDepth: 0 }),
    ]));
    expect(scopedMerchants.json().items.map((item: { merchantNo: string }) => item.merchantNo)).not.toContain(otherMerchantNo);

    const clientSuppliedAgentScope = await app.inject({
      method: 'GET', url: '/api/v1/agent/merchants?agentId=99',
      headers: { authorization: `Bearer ${agentToken}` },
    });
    expect(clientSuppliedAgentScope.statusCode).toBe(400);
    expect(clientSuppliedAgentScope.json().error.code).toBe('INVALID_AGENT_MERCHANT_LIST_REQUEST');

    const scopedProducts = await app.inject({
      method: 'GET', url: '/api/v1/agent/products?limit=20',
      headers: { authorization: `Bearer ${agentToken}` },
    });
    expect(scopedProducts.statusCode).toBe(200);
    expect(scopedProducts.json()).toMatchObject({
      items: [expect.objectContaining({
        merchantNo,
        merchantDisplayName: 'Portal authentication merchant',
        productCode: 'alipay-web',
        productDisplayName: 'Alipay Web',
        paymentMethod: 'scan',
        minAmountFen: 100,
        maxAmountFen: 1_000_000,
        merchantProductStatus: 'active',
        productStatus: 'active',
      })],
      nextCursor: null,
    });
    expect(scopedProducts.json().items.map((item: { merchantNo: string }) => item.merchantNo)).not.toContain(otherMerchantNo);
    expect(JSON.stringify(scopedProducts.json())).not.toMatch(/merchantRateBps|merchantFixedFeeFen|cost|credential|apiKey/i);
    const invalidProductCursor = await app.inject({
      method: 'GET', url: '/api/v1/agent/products?afterMerchantNo=only-one-cursor',
      headers: { authorization: `Bearer ${agentToken}` },
    });
    expect(invalidProductCursor.statusCode).toBe(400);
    expect(invalidProductCursor.json().error.code).toBe('INVALID_AGENT_PRODUCT_VISIBILITY_LIST_REQUEST');
    const clientSuppliedAgentProductScope = await app.inject({
      method: 'GET', url: '/api/v1/agent/products?agentId=99',
      headers: { authorization: `Bearer ${agentToken}` },
    });
    expect(clientSuppliedAgentProductScope.statusCode).toBe(400);
    expect(clientSuppliedAgentProductScope.json().error.code).toBe('INVALID_AGENT_PRODUCT_VISIBILITY_LIST_REQUEST');

    const scopedOrders = await app.inject({
      method: 'GET', url: '/api/v1/agent/orders?limit=1',
      headers: { authorization: `Bearer ${agentToken}` },
    });
    expect(scopedOrders.statusCode).toBe(200);
    expect(scopedOrders.json()).toMatchObject({
      items: [{
        platformOrderId: `${newestOwnOrderId.slice(0, 4)}****${newestOwnOrderId.slice(-4)}`,
        merchantNo,
        merchantOrderNo: 'own-****west',
        amountFen: 10,
        incomeFen: 10,
        balanceDeltaFen: 10,
        feeFen: 0,
        orderReference: expect.stringMatching(/^[A-Za-z0-9_-]{24,}$/),
        orderStatus: 'paid',
        storageTier: 'live',
      }],
      nextCursor: expect.stringMatching(/^[A-Za-z0-9_-]{24,}$/),
      storageTiers: ['live'],
    });
    expect(JSON.stringify(scopedOrders.json())).not.toContain(newestOwnOrderId);
    expect(JSON.stringify(scopedOrders.json())).not.toContain('own-order-newest');
    const agentOrderCursor = scopedOrders.json().nextCursor as string;
    const olderScopedOrders = await app.inject({
      method: 'GET',
      url: `/api/v1/agent/orders?limit=1&afterCursor=${encodeURIComponent(agentOrderCursor)}`,
      headers: { authorization: `Bearer ${agentToken}` },
    });
    expect(olderScopedOrders.statusCode).toBe(200);
    expect(olderScopedOrders.json()).toMatchObject({
      items: [{
        platformOrderId: `${olderOwnOrderId.slice(0, 4)}****${olderOwnOrderId.slice(-4)}`,
        merchantNo,
        merchantOrderNo: 'own-****lder',
      }],
    });
    const clientSuppliedAgentOrderScope = await app.inject({
      method: 'GET', url: '/api/v1/agent/orders?agentId=99',
      headers: { authorization: `Bearer ${agentToken}` },
    });
    expect(clientSuppliedAgentOrderScope.statusCode).toBe(400);
    expect(clientSuppliedAgentOrderScope.json().error.code).toBe('INVALID_AGENT_ORDER_LIST_REQUEST');

    const scopedOrderDetail = await app.inject({
      method: 'GET', url: `/api/v1/agent/orders/detail/${encodeURIComponent(scopedOrders.json().items[0].orderReference)}`,
      headers: { authorization: `Bearer ${agentToken}` },
    });
    expect(scopedOrderDetail.statusCode).toBe(200);
    expect(scopedOrderDetail.json()).toMatchObject({
      platformOrderId: `${newestOwnOrderId.slice(0, 4)}****${newestOwnOrderId.slice(-4)}`,
      merchantNo,
      merchantOrderNo: 'own-****west',
      events: [{ eventType: 'payment_confirmed', fromStatus: 'awaiting_payment', toStatus: 'paid' }],
    });
    expect(JSON.stringify(scopedOrderDetail.json())).not.toContain(newestOwnOrderId);
    expect(JSON.stringify(scopedOrderDetail.json())).not.toContain('own-order-newest');
    const crossSessionOrderReference = await app.inject({
      method: 'GET', url: `/api/v1/agent/orders/detail/${encodeURIComponent(scopedOrders.json().items[0].orderReference)}`,
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(crossSessionOrderReference.statusCode).toBe(403);
    const malformedOrderReference = await app.inject({
      method: 'GET', url: '/api/v1/agent/orders/detail/not-a-valid-order-reference',
      headers: { authorization: `Bearer ${agentToken}` },
    });
    expect(malformedOrderReference.statusCode).toBe(400);
    expect(malformedOrderReference.json().error.code).toBe('INVALID_AGENT_ORDER_REFERENCE');

    const scopedStatistics = await app.inject({
      method: 'GET', url: '/api/v1/agent/collection-statistics?limit=20',
      headers: { authorization: `Bearer ${agentToken}` },
    });
    expect(scopedStatistics.statusCode).toBe(200);
    expect(scopedStatistics.json()).toMatchObject({
      items: [{
        merchantNo,
        merchantDisplayName: 'Portal authentication merchant',
        orderCount: 2,
        requestedAmountFen: 3000,
        paidOrderCount: 1,
        paidAmountFen: 1000,
      }],
      nextAfterMerchantNo: null,
      storageTiers: ['live'],
      aggregation: 'operational_live_orders_only',
      timeRange: { createdFrom: expect.any(String), createdTo: expect.any(String) },
    });
    expect(scopedStatistics.json().items.map((item: { merchantNo: string }) => item.merchantNo)).not.toContain(otherMerchantNo);
    const clientSuppliedAgentStatisticsScope = await app.inject({
      method: 'GET', url: '/api/v1/agent/collection-statistics?agentId=99',
      headers: { authorization: `Bearer ${agentToken}` },
    });
    expect(clientSuppliedAgentStatisticsScope.statusCode).toBe(400);
    expect(clientSuppliedAgentStatisticsScope.json().error.code).toBe('INVALID_AGENT_COLLECTION_STATISTICS_REQUEST');

    const agentAtMerchant = await app.inject({
      method: 'GET',
      url: '/api/v1/merchant/auth/me',
      headers: { authorization: `Bearer ${agentToken}` },
    });
    expect(agentAtMerchant.statusCode).toBe(403);
    expect(agentAtMerchant.json().error.code).toBe('CONSOLE_SUBJECT_FORBIDDEN');

    const agentAtMerchantProducts = await app.inject({
      method: 'GET',
      url: '/api/v1/merchant/products',
      headers: { authorization: `Bearer ${agentToken}` },
    });
    expect(agentAtMerchantProducts.statusCode).toBe(403);
    expect(agentAtMerchantProducts.json().error.code).toBe('CONSOLE_SUBJECT_FORBIDDEN');

    const eventOnlyPaidOrderId = randomUUID();
    const eventOnlyPaidAt = new Date(Date.now() - 10_000);
    const eventOnlyCreatedAt = new Date(eventOnlyPaidAt.getTime() - 60_000);
    await pool.query(
      `INSERT INTO payment_order_registry (
        order_id, merchant_id, app_id, merchant_order_no, request_fingerprint, storage_tier, created_at
      ) VALUES ($1, $2, $3, 'own-order-event-only-paid', repeat('c', 64), 'live', $4)`,
      [eventOnlyPaidOrderId, merchantId, ownMerchantAppId, eventOnlyCreatedAt],
    );
    await pool.query(
      `INSERT INTO payment_order (
        id, created_at, merchant_id, app_id, merchant_order_no, product_code, amount_fen, currency,
        notify_url, order_status, notification_status, reconciliation_status, repair_status,
        product_id, merchant_pricing_version_id, merchant_rate_bps, merchant_fixed_fee_fen,
        merchant_rounding_mode, merchant_fee_fen, merchant_settlement_fen, paid_at,
        order_source, channel_code, channel_name, updated_at
      ) VALUES (
        $1, $2, $3, $4, 'own-order-event-only-paid', 'alipay-web', 1200, 'CNY',
        'https://merchant.example.test/notify', 'paid', 'pending', 'pending', 'none',
        $5, $6, 250, 1, 'half_up', 31, 1169, NULL,
        'api', 'merchant-channel', 'Merchant channel', $7
      )`,
      [eventOnlyPaidOrderId, eventOnlyCreatedAt, merchantId, ownMerchantAppId, ownProductId, ownPricingVersionId, eventOnlyPaidAt],
    );
    await pool.query(
      `INSERT INTO order_event (id, order_id, merchant_id, event_type, from_status, to_status, source, payload, occurred_at)
       VALUES ($1, $2, $3, 'payment_confirmed', 'awaiting_payment', 'paid', 'test_fixture', '{}'::jsonb, $4)`,
      [randomUUID(), eventOnlyPaidOrderId, merchantId, eventOnlyPaidAt],
    );
    const eventOnlyPaidOrder = await app.inject({
      method: 'GET',
      url: `/api/v1/merchant/orders?page=1&pageSize=20&orderNo=${eventOnlyPaidOrderId}&paidFrom=${encodeURIComponent(new Date(eventOnlyPaidAt.getTime() - 1_000).toISOString())}&paidTo=${encodeURIComponent(new Date(eventOnlyPaidAt.getTime() + 1_000).toISOString())}`,
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(eventOnlyPaidOrder.statusCode).toBe(200);
    expect(eventOnlyPaidOrder.json()).toMatchObject({
      items: [expect.objectContaining({ platformOrderId: eventOnlyPaidOrderId, paidAt: eventOnlyPaidAt.toISOString() })],
      pagination: { total: 1 },
    });
    const eventOnlyPaidOrderWithoutPaidFilter = await app.inject({
      method: 'GET',
      url: `/api/v1/merchant/orders?page=1&pageSize=20&orderNo=${eventOnlyPaidOrderId}`,
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(eventOnlyPaidOrderWithoutPaidFilter.statusCode).toBe(200);
    expect(eventOnlyPaidOrderWithoutPaidFilter.json()).toMatchObject({
      items: [expect.objectContaining({ platformOrderId: eventOnlyPaidOrderId, paidAt: eventOnlyPaidAt.toISOString() })],
      pagination: { total: 1 },
    });

    await pool.query('UPDATE payment_order SET repair_status = \'approved\' WHERE id = $1', [newestOwnOrderId]);
    const approvedRepairOrders = await app.inject({
      method: 'GET',
      url: '/api/v1/merchant/orders?page=1&pageSize=20&repairStatus=approved&orderNo=own-order-newest',
      headers: { authorization: `Bearer ${merchantSecondToken}` },
    });
    expect(approvedRepairOrders.statusCode).toBe(200);
    expect(approvedRepairOrders.json()).toMatchObject({
      items: [expect.objectContaining({ merchantOrderNo: 'own-order-newest', repairStatus: 'approved' })],
      pagination: { total: 1 },
    });

    const portalTestOrder = await app.inject({
      method: 'POST',
      url: '/api/v1/merchant/orders/test',
      headers: { authorization: `Bearer ${merchantSecondToken}` },
      payload: {
        amountFen: 1_050,
        merchantOrderNo: 'portal-test-order-001',
        notifyUrl: 'https://merchant.example.test/notify',
        productCode: 'alipay-web',
      },
    });
    expect(portalTestOrder.statusCode).toBe(201);
    expect(portalTestOrder.json()).toMatchObject({
      merchantOrderNo: 'portal-test-order-001',
      orderSource: 'manual_test',
      paymentStatus: 'created',
      platformOrderId: expect.any(String),
    });
  });

  it('lists platform orders without exposing merchant callbacks or allowing a portal scope override', async () => {
    const orderReaderLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/auth/login',
      payload: { loginName: 'order_reader', password, subjectType: 'platform', mfaCode: testMfaCode() },
    });
    expect(orderReaderLogin.statusCode).toBe(201);
    const orderReaderToken = orderReaderLogin.json().accessToken as string;

    const financialOverview = await app.inject({
      method: 'GET',
      url: '/api/v1/manage/orders/financial-overview',
      headers: { authorization: `Bearer ${orderReaderToken}` },
    });
    expect(financialOverview.statusCode).toBe(200);
    expect(financialOverview.json()).toMatchObject({
      paidAmountFen: '4000',
      paidOrderCount: '2',
      timeRange: { createdFrom: expect.any(String), createdTo: expect.any(String) },
      timezone: 'Asia/Shanghai',
    });
    const invalidFinancialOverviewRange = await app.inject({
      method: 'GET',
      url: `/api/v1/manage/orders/financial-overview?createdFrom=${encodeURIComponent(new Date(Date.now() - 32 * 86_400_000).toISOString())}&createdTo=${encodeURIComponent(new Date().toISOString())}`,
      headers: { authorization: `Bearer ${orderReaderToken}` },
    });
    expect(invalidFinancialOverviewRange.statusCode).toBe(400);
    expect(invalidFinancialOverviewRange.json().error.code).toBe('INVALID_MANAGE_ORDER_FINANCIAL_OVERVIEW_TIME_RANGE');

    const orderList = await app.inject({
      method: 'GET',
      url: '/api/v1/manage/orders?limit=20',
      headers: { authorization: `Bearer ${orderReaderToken}` },
    });
    expect(orderList.statusCode).toBe(200);
    expect(orderList.json()).toMatchObject({
      items: expect.arrayContaining([
        expect.objectContaining({
          merchantNo,
          merchantOrderNo: 'own-order-newest',
          platformOrderId: newestOwnOrderId,
          storageTier: 'live',
        }),
        expect.objectContaining({
          merchantNo: otherMerchantNo,
          merchantOrderNo: 'other-order',
          platformOrderId: otherMerchantOrderId,
          storageTier: 'live',
        }),
      ]),
      storageTiers: ['live'],
    });
    expect(orderList.json().items[0]).not.toHaveProperty('notifyUrl');
    expect(orderList.json().items[0]).not.toHaveProperty('merchantFeeFen');

    const detail = await app.inject({
      method: 'GET',
      url: `/api/v1/manage/orders/${newestOwnOrderId}`,
      headers: { authorization: `Bearer ${orderReaderToken}` },
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json()).toMatchObject({
      merchantNo,
      merchantOrderNo: 'own-order-newest',
      platformOrderId: newestOwnOrderId,
      events: [{ eventType: 'payment_confirmed', fromStatus: 'awaiting_payment', toStatus: 'paid' }],
    });
    expect(detail.json()).not.toHaveProperty('notifyUrl');

    const overriddenScope = await app.inject({
      method: 'GET',
      url: '/api/v1/manage/orders?merchantId=10099',
      headers: { authorization: `Bearer ${orderReaderToken}` },
    });
    expect(overriddenScope.statusCode).toBe(400);
    expect(overriddenScope.json().error.code).toBe('INVALID_MANAGE_ORDER_LIST_REQUEST');

    const invalidRange = await app.inject({
      method: 'GET',
      url: `/api/v1/manage/orders?createdFrom=${encodeURIComponent(new Date(Date.now() - 91 * 86_400_000).toISOString())}&createdTo=${encodeURIComponent(new Date().toISOString())}`,
      headers: { authorization: `Bearer ${orderReaderToken}` },
    });
    expect(invalidRange.statusCode).toBe(400);
    expect(invalidRange.json().error.code).toBe('INVALID_MANAGE_ORDER_TIME_RANGE');

    const pricingOnlyLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/auth/login',
      payload: { loginName: 'pricing_creator', password, subjectType: 'platform', mfaCode: testMfaCode() },
    });
    expect(pricingOnlyLogin.statusCode).toBe(201);
    const pricingOnlyRead = await app.inject({
      method: 'GET',
      url: '/api/v1/manage/orders',
      headers: { authorization: `Bearer ${pricingOnlyLogin.json().accessToken as string}` },
    });
    expect(pricingOnlyRead.statusCode).toBe(403);
    expect(pricingOnlyRead.json().error.code).toBe('CONSOLE_PERMISSION_DENIED');
    const pricingOnlyFinancialOverview = await app.inject({
      method: 'GET',
      url: '/api/v1/manage/orders/financial-overview',
      headers: { authorization: `Bearer ${pricingOnlyLogin.json().accessToken as string}` },
    });
    expect(pricingOnlyFinancialOverview.statusCode).toBe(403);
    expect(pricingOnlyFinancialOverview.json().error.code).toBe('CONSOLE_PERMISSION_DENIED');

    const merchantLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/merchant/auth/login',
      payload: { loginName: 'merchant_admin', password, mfaCode: testMfaCode() },
    });
    expect(merchantLogin.statusCode).toBe(201);
    const merchantRead = await app.inject({
      method: 'GET',
      url: '/api/v1/manage/orders',
      headers: { authorization: `Bearer ${merchantLogin.json().accessToken as string}` },
    });
    expect(merchantRead.statusCode).toBe(403);
    expect(merchantRead.json().error.code).toBe('CONSOLE_SUBJECT_FORBIDDEN');
  });

  it('removes merchant application catalog routes while retaining durable API-key identity', async () => {
    const merchantLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/merchant/auth/login',
      payload: { loginName: 'merchant_admin', password, mfaCode: testMfaCode() },
    });
    expect(merchantLogin.statusCode).toBe(201);
    const merchantToken = merchantLogin.json().accessToken as string;

    const removedRoutes = await Promise.all([
      app.inject({ method: 'GET', url: '/api/v1/merchant/apps', headers: { authorization: `Bearer ${merchantToken}` } }),
      app.inject({ method: 'GET', url: '/api/v1/merchant/apps/app_own/network-allowlist', headers: { authorization: `Bearer ${merchantToken}` } }),
    ]);
    expect(removedRoutes.map((response) => response.statusCode)).toEqual([404, 404]);

    const context = await app.inject({
      method: 'GET',
      url: '/api/v1/access/context',
      headers: { 'x-api-key': durableMerchantApiKey },
    });
    expect(context.statusCode).toBe(200);
    expect(context.json()).toMatchObject({ merchantId: Number(merchantId), appId: expect.any(String) });
  });

  it('lists platform merchant records without returning application credentials', async () => {
    const readerLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/auth/login',
      payload: { loginName: 'order_reader', password, subjectType: 'platform', mfaCode: testMfaCode() },
    });
    expect(readerLogin.statusCode).toBe(201);
    const readerToken = readerLogin.json().accessToken as string;

    const merchantList = await app.inject({
      method: 'GET',
      url: '/api/v1/manage/merchants?limit=20',
      headers: { authorization: `Bearer ${readerToken}` },
    });
    expect(merchantList.statusCode).toBe(200);
    expect(merchantList.json()).toMatchObject({
      items: expect.arrayContaining([
        expect.objectContaining({ id: merchantId, merchantNo, displayName: 'Portal authentication merchant', agentNo: rootAgentNo }),
        expect.objectContaining({ merchantNo: otherMerchantNo, displayName: 'Other merchant' }),
      ]),
    });
    const ownMerchant = merchantList.json().items.find((item: { id: string }) => item.id === merchantId);
    // The controlled withdrawable-balance projection is intentionally visible
    // to platform merchant readers; credentials remain excluded below.
    expect(ownMerchant).toMatchObject({ availableAmountFen: 0 });

    const ownMerchantDetail = await app.inject({
      method: 'GET',
      url: `/api/v1/manage/merchants/${merchantId}`,
      headers: { authorization: `Bearer ${readerToken}` },
    });
    expect(ownMerchantDetail.statusCode).toBe(200);
    expect(ownMerchantDetail.json()).toMatchObject({ id: merchantId, merchantNo, payoutEnabled: false });

    const applications = await app.inject({
      method: 'GET',
      url: `/api/v1/manage/merchants/${merchantId}/apps?limit=20`,
      headers: { authorization: `Bearer ${readerToken}` },
    });
    expect(applications.statusCode).toBe(200);
    expect(applications.json()).toMatchObject({
      items: [{ appId: 'app_own', displayName: 'Own merchant application', signingKeyVersion: 'v2' }],
    });
    expect(applications.json().items[0]).not.toHaveProperty('apiKeyHash');

    const products = await app.inject({
      method: 'GET',
      url: `/api/v1/manage/merchants/${merchantId}/products?limit=20`,
      headers: { authorization: `Bearer ${readerToken}` },
    });
    expect(products.statusCode).toBe(200);
    expect(products.json()).toMatchObject({
      items: [{
        productCode: 'alipay-web',
        minAmountFen: 100,
        maxAmountFen: 1_000_000,
        pricing: { version: 1, merchantRateBps: 250, merchantFixedFeeFen: 1 },
      }],
    });

    const invalidScope = await app.inject({
      method: 'GET',
      url: '/api/v1/manage/merchants?merchantId=10099',
      headers: { authorization: `Bearer ${readerToken}` },
    });
    expect(invalidScope.statusCode).toBe(400);
    expect(invalidScope.json().error.code).toBe('INVALID_MANAGE_MERCHANT_LIST_REQUEST');

    const pricingOnlyLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/auth/login',
      payload: { loginName: 'pricing_creator', password, subjectType: 'platform', mfaCode: testMfaCode() },
    });
    expect(pricingOnlyLogin.statusCode).toBe(201);
    const missingPermission = await app.inject({
      method: 'GET',
      url: '/api/v1/manage/merchants',
      headers: { authorization: `Bearer ${pricingOnlyLogin.json().accessToken as string}` },
    });
    expect(missingPermission.statusCode).toBe(403);
    expect(missingPermission.json().error.code).toBe('CONSOLE_PERMISSION_DENIED');

    const merchantLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/merchant/auth/login',
      payload: { loginName: 'merchant_admin', password, mfaCode: testMfaCode() },
    });
    const merchantRead = await app.inject({
      method: 'GET',
      url: '/api/v1/manage/merchants',
      headers: { authorization: `Bearer ${merchantLogin.json().accessToken as string}` },
    });
    expect(merchantRead.statusCode).toBe(403);
    expect(merchantRead.json().error.code).toBe('CONSOLE_SUBJECT_FORBIDDEN');
  });

  it('enforces agent scope mapping and rejects a second-level hierarchy in PostgreSQL', async () => {
    await expect(pool.query(
      `INSERT INTO console_user (id, login_name, subject_type, merchant_id, agent_id, password_hash, status)
       VALUES ($1, 'unscoped_agent', 'agent', NULL, NULL, 'test-only-not-a-password-hash', 'active')`,
      ['6'],
    )).rejects.toThrow('console_user_subject_scope_check');
    await expect(pool.query(
      `INSERT INTO agent (id, agent_no, display_name, parent_agent_id, status)
       VALUES ($1, 'forbidden_second_level_agent', 'Forbidden second-level agent', $2, 'active')`,
      ['3', agentId],
    )).rejects.toThrow('agent_parent_must_be_null');
  });

  it('creates snapshot-based merchant exports with one-time downloads, audit access, cancellation, revocation, and recoverable retention deletion', async () => {
    const merchantLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/merchant/auth/login',
      payload: { loginName: 'merchant_admin', password, mfaCode: testMfaCode() },
    });
    expect(merchantLogin.statusCode).toBe(201);
    const merchantToken = merchantLogin.json().accessToken as string;

    const createdOrderExport = await app.inject({
      method: 'POST',
      url: '/api/v1/merchant/exports',
      headers: { authorization: `Bearer ${merchantToken}` },
      payload: { type: 'orders', filters: { orderNo: 'own-order-newest' } },
    });
    expect(createdOrderExport.statusCode).toBe(201);
    expect(createdOrderExport.json()).toMatchObject({
      exportType: 'orders', state: 'queued', dataScope: 'live', rowCount: 1,
      normalizedFilters: { merchantOrderNo: 'own-order-newest' },
      snapshotHash: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    const orderExportId = createdOrderExport.json().exportId as string;

    const secondActiveTask = await app.inject({
      method: 'POST',
      url: '/api/v1/merchant/exports',
      headers: { authorization: `Bearer ${merchantToken}` },
      payload: { type: 'finance_entries', filters: {} },
    });
    expect(secondActiveTask.statusCode).toBe(409);
    expect(secondActiveTask.json().error.code).toBe('MERCHANT_EXPORT_ACTIVE_TASK_EXISTS');

    const exportService = app.get(MerchantExportService);
    expect(await exportService.processNextQueuedTask()).toBe(true);
    const snapshot = await pool.query<{ row_data: Record<string, unknown> }>(`
      SELECT row_data FROM merchant_export_task_row WHERE task_id = $1
    `, [orderExportId]);
    expect(snapshot.rows).toHaveLength(1);
    expect(snapshot.rows[0]?.row_data).toMatchObject({
      merchantOrderNo: 'own-order-newest', platformOrderId: newestOwnOrderId,
    });
    expect(JSON.stringify(snapshot.rows)).not.toContain('merchant.example.test/notify');
    expect(JSON.stringify(snapshot.rows)).not.toContain('supplier');

    const taskList = await app.inject({
      method: 'GET',
      url: '/api/v1/merchant/exports',
      headers: { authorization: `Bearer ${merchantToken}` },
    });
    expect(taskList.statusCode).toBe(200);
    expect(taskList.json().items).toEqual(expect.arrayContaining([
      expect.objectContaining({ exportId: orderExportId, state: 'completed', downloadAvailable: true, rowCount: 1 }),
    ]));

    const merchantTicket = await app.inject({
      method: 'POST',
      url: `/api/v1/merchant/exports/${orderExportId}/download-token`,
      headers: { authorization: `Bearer ${merchantToken}` },
    });
    expect(merchantTicket.statusCode).toBe(201);
    const merchantDownload = await app.inject({
      method: 'GET',
      url: `/api/v1/merchant/exports/${orderExportId}/download`,
      headers: {
        authorization: `Bearer ${merchantToken}`,
        'x-merchant-export-download-token': merchantTicket.json().token as string,
      },
    });
    expect(merchantDownload.statusCode).toBe(200);
    expect(merchantDownload.headers['cache-control']).toBe('no-store');
    const merchantCsv = Buffer.from(merchantDownload.body).toString('utf8');
    expect(merchantCsv.startsWith('\uFEFF')).toBe(true);
    expect(merchantCsv).toContain('own-order-newest');
    expect(merchantCsv).toContain('快照哈希');
    expect(merchantCsv).not.toContain('merchant.example.test/notify');
    expect(merchantCsv).not.toContain('supplier_cost');
    const replayedDownload = await app.inject({
      method: 'GET',
      url: `/api/v1/merchant/exports/${orderExportId}/download`,
      headers: {
        authorization: `Bearer ${merchantToken}`,
        'x-merchant-export-download-token': merchantTicket.json().token as string,
      },
    });
    expect(replayedDownload.statusCode).toBe(410);
    expect(replayedDownload.json().error.code).toBe('MERCHANT_EXPORT_DOWNLOAD_TOKEN_INVALID_OR_EXPIRED');

    const platformLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/manage/auth/login',
      payload: { loginName: 'order_reader', password, subjectType: 'platform', mfaCode: testMfaCode() },
    });
    expect(platformLogin.statusCode).toBe(201);
    const platformToken = platformLogin.json().accessToken as string;
    const platformTasks = await app.inject({
      method: 'GET',
      url: `/api/v1/manage/merchant-exports?merchantId=${merchantId}`,
      headers: { authorization: `Bearer ${platformToken}` },
    });
    expect(platformTasks.statusCode).toBe(200);
    expect(platformTasks.json().items).toEqual(expect.arrayContaining([
      expect.objectContaining({ exportId: orderExportId, state: 'completed' }),
    ]));
    const platformTicket = await app.inject({
      method: 'POST',
      url: `/api/v1/manage/merchant-exports/${orderExportId}/download-token`,
      headers: { authorization: `Bearer ${platformToken}` },
    });
    expect(platformTicket.statusCode).toBe(201);
    const platformDownload = await app.inject({
      method: 'GET',
      url: `/api/v1/manage/merchant-exports/${orderExportId}/download`,
      headers: {
        authorization: `Bearer ${platformToken}`,
        'x-merchant-export-download-token': platformTicket.json().token as string,
      },
    });
    expect(platformDownload.statusCode).toBe(200);

    const revocation = await app.inject({
      method: 'POST',
      url: `/api/v1/manage/merchant-exports/${orderExportId}/revoke`,
      headers: { authorization: `Bearer ${platformToken}` },
      payload: { reason: '发现对账差异，撤销已生成的导出文件。' },
    });
    expect(revocation.statusCode).toBe(201);
    const revokedTicket = await app.inject({
      method: 'POST',
      url: `/api/v1/merchant/exports/${orderExportId}/download-token`,
      headers: { authorization: `Bearer ${merchantToken}` },
    });
    expect(revokedTicket.statusCode).toBe(409);
    expect(revokedTicket.json().error.code).toBe('MERCHANT_EXPORT_FILE_NOT_READY');

    const cancelledFinance = await app.inject({
      method: 'POST',
      url: '/api/v1/merchant/exports',
      headers: { authorization: `Bearer ${merchantToken}` },
      payload: { type: 'finance_entries', filters: { orderNo: 'own-order-newest' } },
    });
    expect(cancelledFinance.statusCode).toBe(201);
    const cancelledFinanceId = cancelledFinance.json().exportId as string;
    const cancel = await app.inject({
      method: 'POST',
      url: `/api/v1/merchant/exports/${cancelledFinanceId}/cancel`,
      headers: { authorization: `Bearer ${merchantToken}` },
    });
    expect(cancel.statusCode).toBe(201);
    expect(await exportService.processNextQueuedTask()).toBe(false);
    expect((await pool.query('SELECT task_id FROM merchant_export_file WHERE task_id = $1', [cancelledFinanceId])).rows).toEqual([]);

    const completedFinance = await app.inject({
      method: 'POST',
      url: '/api/v1/merchant/exports',
      headers: { authorization: `Bearer ${merchantToken}` },
      payload: { type: 'finance_entries', filters: { orderNo: 'own-order-newest' } },
    });
    expect(completedFinance.statusCode).toBe(201);
    const completedFinanceId = completedFinance.json().exportId as string;
    expect(await exportService.processNextQueuedTask()).toBe(true);
    expect(await exportService.cleanupExpiredFiles(new Date(Date.now() + 25 * 60 * 60 * 1_000))).toBeGreaterThanOrEqual(1);
    const retainedFile = await pool.query<{ content_length_bytes: string; deleted_at: Date | null }>(`
      SELECT content_length_bytes, deleted_at FROM merchant_export_file WHERE task_id = $1
    `, [completedFinanceId]);
    expect(retainedFile.rows).toEqual([{
      content_length_bytes: expect.stringMatching(/^\d+$/), deleted_at: expect.any(Date),
    }]);

    const otherMerchantUserId = '6';
    const otherMfa = testMfaMaterial();
    await pool.query(`
      INSERT INTO console_user (
        id, login_name, subject_type, merchant_id, agent_id, password_hash, status, mfa_status,
        mfa_secret_ciphertext, mfa_secret_iv, mfa_secret_tag, mfa_encryption_key_id, mfa_enabled_at
      ) VALUES ($1, 'other_merchant_admin', 'merchant', 10002, NULL, $2, 'active', 'enabled', $3, $4, $5, $6, now())
    `, [
      otherMerchantUserId,
      await hashConsolePassword(password),
      otherMfa.ciphertext,
      otherMfa.initializationVector,
      otherMfa.authenticationTag,
      testMfaKeyId,
    ]);
    await pool.query(`
      INSERT INTO user_role (user_id, role_id)
      SELECT $1::integer, id FROM role WHERE code = 'merchant.product_reader'
    `, [otherMerchantUserId]);
    const otherMerchantLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/merchant/auth/login',
      payload: { loginName: 'other_merchant_admin', password, mfaCode: testMfaCode() },
    });
    expect(otherMerchantLogin.statusCode).toBe(201);
    const otherMerchantToken = otherMerchantLogin.json().accessToken as string;
    const otherMerchantTasks = await app.inject({
      method: 'GET',
      url: '/api/v1/merchant/exports',
      headers: { authorization: `Bearer ${otherMerchantToken}` },
    });
    expect(otherMerchantTasks.statusCode).toBe(200);
    expect(otherMerchantTasks.json()).toEqual({ items: [] });
    const crossTenantCancel = await app.inject({
      method: 'POST',
      url: `/api/v1/merchant/exports/${completedFinanceId}/cancel`,
      headers: { authorization: `Bearer ${otherMerchantToken}` },
    });
    expect(crossTenantCancel.statusCode).toBe(404);

    const auditActions = await pool.query<{ action: string }>(`
      SELECT action FROM audit_event WHERE resource_type = 'merchant_export_task' ORDER BY occurred_at ASC
    `);
    expect(auditActions.rows.map((row) => row.action)).toEqual(expect.arrayContaining([
      'merchant_export.created',
      'merchant_export.processing',
      'merchant_export.completed',
      'merchant_export.downloaded',
      'merchant_export.revoked',
      'merchant_export.cancelled',
      'merchant_export.file_deleted',
    ]));
  });
});
