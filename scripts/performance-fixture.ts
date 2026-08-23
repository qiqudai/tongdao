import 'dotenv/config';

import { hashConsolePassword } from '../src/console-access/console-password';
import { encryptTotpSecret } from '../src/console-access/console-totp';
import { digestApiKey } from '../src/access/merchant-credential.repository';
import { Pool, PoolClient } from 'pg';

const performanceDatabaseNamePattern = /perf_/;
const merchantId = 10001;
const otherMerchantId = 10002;
const channelPartnerId = 1;
const orderCount = 100_000;
const performancePassword = 'PerfTestPassword2026!';
const performanceMerchantApiKey = 'performance-fixture-merchant-api-key-2026';
const performanceMfaSecret = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const performanceMfaKeyId = 'performance-mfa-v1';

function requirePerformanceDatabase(): string {
  const databaseUrl = process.env.PERF_DATABASE_URL;
  if (!databaseUrl) throw new Error('PERF_DATABASE_URL is required.');

  const parsed = new URL(databaseUrl);
  const databaseName = parsed.pathname.replace(/^\//, '');
  if (!['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname) || !performanceDatabaseNamePattern.test(databaseName)) {
    throw new Error('Performance fixture only accepts a local PostgreSQL database whose name contains perf_.');
  }
  return databaseUrl;
}

async function resetFixture(client: PoolClient): Promise<void> {
  if (process.env.PERF_RESET !== '1') return;
  await client.query(`
    TRUNCATE public.role, public.permission, public.console_user,
      public.product, public.supplier, public.merchant, public.agent, public.channel_partner
    RESTART IDENTITY CASCADE
  `);
}

async function insertIdentityAndConfiguration(client: PoolClient): Promise<void> {
  const passwordHash = await hashConsolePassword(performancePassword);
  const platformRoleId = 'a0000000-0000-7000-8000-000000000001';
  const merchantRoleId = 'a0000000-0000-7000-8000-000000000002';
  const agentRoleId = 'a0000000-0000-7000-8000-000000000003';
  const channelRoleId = 'a0000000-0000-7000-8000-000000000004';
  const agentId = 1;
  const primaryAppId = 'a1000000-0000-7000-8000-000000000001';
  const secondaryAppId = 'a1000000-0000-7000-8000-000000000002';
  const productId = 'a2000000-0000-7000-8000-000000000001';
  const secondaryProductId = 'a2000000-0000-7000-8000-000000000002';
  const merchantProductId = 'a3000000-0000-7000-8000-000000000001';
  const secondaryMerchantProductId = 'a3000000-0000-7000-8000-000000000002';
  const pricingId = 'a4000000-0000-7000-8000-000000000001';
  const secondaryPricingId = 'a4000000-0000-7000-8000-000000000002';
  const supplierId = 'a5000000-0000-7000-8000-000000000001';
  const supplierConnectionId = 'a6000000-0000-7000-8000-000000000001';
  const channelId = 'a7000000-0000-7000-8000-000000000001';
  const accountId = 'a8000000-0000-7000-8000-000000000001';
  const accountVersionId = 'a9000000-0000-7000-8000-000000000001';
  const routeId = 'ab000000-0000-7000-8000-000000000001';
  const payoutDestinationId = 'aa000000-0000-7000-8000-000000000001';

  await client.query(`
    INSERT INTO channel_partner (id, channel_partner_no, display_name, status)
    VALUES ($1, 'perf-channel-partner', 'Performance channel partner', 'active')
  `, [channelPartnerId]);
  await client.query(`
    INSERT INTO agent (id, agent_no, display_name, status)
    VALUES ($1, 'perf-agent', 'Performance test agent', 'active')
  `, [agentId]);
  await client.query(`
    INSERT INTO merchant (id, merchant_no, display_name, status, payout_enabled, agent_id)
    VALUES
      ($1, '10001', 'Performance test merchant', 'active', true, $3),
      ($2, '10002', 'Performance secondary merchant', 'active', true, $3)
  `, [merchantId, otherMerchantId, agentId]);
  await client.query(`
    INSERT INTO console_user (
      id, login_name, display_name, subject_type, merchant_id, agent_id, channel_partner_id,
      password_hash, status, mfa_status, mfa_required, password_changed_at
    ) VALUES
      (1, 'perf_platform', 'Performance platform user', 'platform', NULL, NULL, NULL, $1, 'active', 'disabled', false, now()),
      (2, 'perf_merchant', 'Performance merchant user', 'merchant', $2, NULL, NULL, $1, 'active', 'disabled', false, now()),
      (3, 'perf_agent', 'Performance agent user', 'agent', NULL, $3, NULL, $1, 'active', 'disabled', false, now()),
      (4, 'perf_reviewer', 'Performance configuration reviewer', 'platform', NULL, NULL, NULL, $1, 'active', 'disabled', false, now()),
      (5, 'perf_channel', 'Performance channel user', 'channel', NULL, NULL, $4, $1, 'active', 'disabled', false, now())
  `, [passwordHash, merchantId, agentId, channelPartnerId]);
  const mfaMaterial = encryptTotpSecret(performanceMfaSecret, Buffer.alloc(32, 23));
  await client.query(`
    UPDATE console_user
    SET mfa_status = 'enabled', mfa_required = true,
        mfa_secret_ciphertext = $1, mfa_secret_iv = $2, mfa_secret_tag = $3,
        mfa_encryption_key_id = $4, mfa_enabled_at = now()
    WHERE id = 1
  `, [mfaMaterial.ciphertext, mfaMaterial.initializationVector, mfaMaterial.authenticationTag, performanceMfaKeyId]);
  await client.query(`
    INSERT INTO role (id, code, display_name, subject_type)
    VALUES
      ($1::uuid, 'perf.platform', 'Performance platform role', 'platform'),
      ($2::uuid, 'perf.merchant', 'Performance merchant role', 'merchant'),
      ($3::uuid, 'perf.agent', 'Performance agent role', 'agent'),
      ($4::uuid, 'perf.channel', 'Performance channel role', 'channel')
  `, [platformRoleId, merchantRoleId, agentRoleId, channelRoleId]);

  const permissions = [
    'agent:merchant:read', 'agent:order:read', 'agent:product:read', 'agent:read',
    'agent:settlement:configure', 'agent:settlement:confirm', 'agent:settlement:read',
    'agent:settlement:run', 'agent:statistics:read', 'agent:subagent:read', 'agent:write',
    'agent:finance:read', 'agent:rate:read',
    'archive:cold:read', 'audit:read', 'channel:activate', 'channel:configure', 'channel:read',
    'channel:finance:read', 'channel:manage', 'channel:order:read', 'channel:rate:read',
    'channel:statistics:read', 'channel:withdrawal:read', 'channel:withdrawal:write',
    'merchant:application:network:read', 'merchant:application:network:write', 'merchant:application:read',
    'merchant:credential:read', 'merchant:credential:rotate', 'merchant:export:manage',
    'merchant:finance:read', 'merchant:order:read', 'merchant:payout:read', 'merchant:payout:withdraw',
    'merchant:product:read', 'merchant:read', 'merchant:statistics:read', 'merchant:write',
    'order:financial:read', 'order:notification:manual', 'order:notification:target:write', 'order:read',
    'product:configure', 'product:read', 'security:mfa:reset', 'security:policy:read',
    'security:policy:write', 'security:role:read', 'security:user:read', 'security:user:write',
    'settlement:adjustment:write', 'settlement:application:approve', 'settlement:application:cancel',
    'settlement:application:reject', 'settlement:destination:configure', 'settlement:read',
    'settlement:refund:write', 'settlement:transfer:confirm',
  ];
  await client.query(`
    INSERT INTO permission (code, display_name)
    SELECT value, 'Performance benchmark permission'
    FROM jsonb_array_elements_text($1::jsonb) AS values(value)
    ON CONFLICT (code) DO NOTHING
  `, [JSON.stringify(permissions)]);
  await client.query(`
    INSERT INTO user_role (user_id, role_id, granted_by)
    VALUES (1, $1::uuid, 1), (2, $2::uuid, 1), (3, $3::uuid, 1), (4, $1::uuid, 1), (5, $4::uuid, 1)
  `, [platformRoleId, merchantRoleId, agentRoleId, channelRoleId]);
  await client.query(`
    INSERT INTO role_permission (role_id, permission_code)
    SELECT $1::uuid, code FROM permission
    ON CONFLICT DO NOTHING
  `, [platformRoleId]);
  await client.query(`
    INSERT INTO role_permission (role_id, permission_code)
    SELECT $1::uuid, code FROM permission WHERE code LIKE 'merchant:%'
    ON CONFLICT DO NOTHING
  `, [merchantRoleId]);
  await client.query(`
    INSERT INTO role_permission (role_id, permission_code)
    SELECT $1::uuid, code FROM permission WHERE code LIKE 'agent:%'
    ON CONFLICT DO NOTHING
  `, [agentRoleId]);
  await client.query(`
    INSERT INTO role_permission (role_id, permission_code)
    SELECT $1::uuid, code FROM permission WHERE code LIKE 'channel:%'
    ON CONFLICT DO NOTHING
  `, [channelRoleId]);

  await client.query(`
    INSERT INTO merchant_app (id, merchant_id, app_id, display_name, api_key_hash, signing_key_version, status)
    VALUES
      ($1::uuid, $3, 'perf_10001', 'Performance primary app', $5, 'md5-v1', 'active'),
      ($2::uuid, $4, 'perf_10002', 'Performance secondary app', $6, 'md5-v1', 'active')
  `, [primaryAppId, secondaryAppId, merchantId, otherMerchantId, digestApiKey(performanceMerchantApiKey), digestApiKey('performance-secondary-api-key-2026')]);
  await client.query(`
    INSERT INTO product (id, product_code, display_name, payment_method, status)
    VALUES
      ($1::uuid, 'perf_cny_qr', 'Performance QR product', 'qr', 'active'),
      ($2::uuid, 'perf_cny_bank', 'Performance bank product', 'bank', 'active')
  `, [productId, secondaryProductId]);
  await client.query(`
    INSERT INTO merchant_product (id, merchant_id, product_id, min_amount_fen, max_amount_fen, status)
    VALUES
      ($1::uuid, $3, $5::uuid, 100, 100000000, 'active'),
      ($2::uuid, $4, $6::uuid, 100, 100000000, 'active')
  `, [merchantProductId, secondaryMerchantProductId, merchantId, otherMerchantId, productId, secondaryProductId]);
  await client.query(`
    INSERT INTO merchant_product_pricing_version (
      id, merchant_product_id, version, merchant_rate_bps, merchant_fixed_fee_fen,
      rounding_mode, effective_from, status, published_at, created_by_user_id, published_by_user_id
    ) VALUES
      ($1::uuid, $3::uuid, 1, 100, 20, 'floor', now() - interval '90 days', 'published', now() - interval '90 days', 1, 4),
      ($2::uuid, $4::uuid, 1, 100, 20, 'floor', now() - interval '90 days', 'published', now() - interval '90 days', 1, 4)
  `, [pricingId, secondaryPricingId, merchantProductId, secondaryMerchantProductId]);

  await client.query(`
    INSERT INTO supplier (id, supplier_code, display_name, status)
    VALUES ($1::uuid, 'perf_supplier', 'Performance supplier', 'active')
  `, [supplierId]);
  await client.query(`
    INSERT INTO supplier_connection_version (
      id, supplier_id, version, credential_ref, order_endpoint, query_endpoint,
      integration_profile, profile_checksum, status, created_by_user_id
    ) VALUES (
      $1::uuid, $2::uuid, 1, 'vault://perf/supplier-credential',
      'https://supplier.invalid/order', 'https://supplier.invalid/query',
      '{}'::jsonb, repeat('a', 64), 'draft', 1
    )
  `, [supplierConnectionId, supplierId]);
  await client.query(`
    INSERT INTO payment_channel (id, supplier_id, channel_partner_id, channel_code, display_name, external_channel_code, status)
    VALUES ($1::uuid, $2::uuid, $3, 'perf_channel', 'Performance channel', 'perf_external', 'active')
  `, [channelId, supplierId, channelPartnerId]);
  await client.query(`
    INSERT INTO payment_channel_account (id, channel_id, account_code, display_name, status)
    VALUES ($1::uuid, $2::uuid, 'perf_account', 'Performance account', 'active')
  `, [accountId, channelId]);
  await client.query(`
    INSERT INTO payment_channel_account_version (
      id, channel_account_id, supplier_connection_version_id, version, credential_ref,
      amount_rule_type, min_amount_fen, max_amount_fen, cost_rate_bps, cost_fixed_fee_fen,
      merchant_operating_rate_bps, merchant_operating_fixed_fee_fen,
      agent_operating_rate_bps, agent_operating_fixed_fee_fen,
      status, created_by_user_id, published_by_user_id, published_at
    ) VALUES (
      $1::uuid, $2::uuid, $3::uuid, 1, 'vault://perf/account-credential',
      'range', 100, 100000000, 50, 10, 100, 20, 25, 5, 'published', 1, 4, now()
    )
  `, [accountVersionId, accountId, supplierConnectionId]);
  await client.query(`
    INSERT INTO product_channel_route_version (
      id, product_id, merchant_id, channel_account_version_id, version, priority, weight,
      status, created_by_user_id, published_by_user_id, published_at
    ) VALUES ($1::uuid, $2::uuid, $3, $4::uuid, 1, 1, 100, 'published', 1, 4, now())
  `, [routeId, productId, merchantId, accountVersionId]);
  await client.query(`
    INSERT INTO merchant_payout_destination (
      id, merchant_id, destination_ref, destination_fingerprint, display_name, status,
      created_by_user_id, published_by_user_id, published_at
    ) VALUES (
      $1::uuid, $2, 'vault://perf/merchant-10001-destination', repeat('b', 64),
      'Performance destination', 'published', 2, 1, now()
    )
  `, [payoutDestinationId, merchantId]);
  await client.query(`
    INSERT INTO merchant_withdrawable_balance (merchant_id, available_amount_fen, updated_at)
    VALUES ($1, 100000000000, now()), ($2, 1000000000, now())
  `, [merchantId, otherMerchantId]);
  await client.query(`
    INSERT INTO partner_withdrawable_balance (
      owner_type, agent_id, channel_partner_id, available_amount_fen, updated_at
    ) VALUES
      ('agent', $1, NULL, 10000000000, now()),
      ('channel_partner', NULL, $2, 10000000000, now())
  `, [agentId, channelPartnerId]);
}

async function insertOrdersAndRecords(client: PoolClient): Promise<void> {
  await client.query(`
    WITH seed AS (
      SELECT i,
             perf_fixture_uuid('perf-order:' || i) AS order_id,
             now() - (i % 31) * interval '1 day' - (i % 86400) * interval '1 second' AS created_at
      FROM generate_series(1, $1::integer) AS values(i)
    )
    INSERT INTO payment_order_registry (order_id, merchant_id, app_id, merchant_order_no, request_fingerprint, created_at)
    SELECT order_id, $2::integer, $3::uuid, 'PERF-' || lpad(i::text, 6, '0'),
           md5('perf-fingerprint:' || i) || md5('perf-fingerprint-extra:' || i), created_at
    FROM seed
  `, [orderCount, merchantId, 'a1000000-0000-7000-8000-000000000001']);
  await client.query(`
    WITH seed AS (
      SELECT i,
             perf_fixture_uuid('perf-order:' || i) AS order_id,
             now() - (i % 31) * interval '1 day' - (i % 86400) * interval '1 second' AS created_at,
             (100 + ((i * 37) % 1000000))::bigint AS amount_fen,
             (i % 10) < 7 AS is_paid,
             (i % 15) = 0 AS notification_failed
      FROM generate_series(1, $1::integer) AS values(i)
    )
    INSERT INTO payment_order (
      id, created_at, merchant_id, app_id, merchant_order_no, product_code, amount_fen,
      currency, notify_url, order_status, notification_status, reconciliation_status,
      repair_status, updated_at, product_id, merchant_pricing_version_id, merchant_rate_bps,
      merchant_fixed_fee_fen, merchant_rounding_mode, merchant_fee_fen, merchant_settlement_fen,
      channel_supplier_cost_rate_bps, channel_supplier_cost_fixed_fee_fen, agent_operating_rate_bps,
      agent_operating_fixed_fee_fen, supplier_cost_fee_fen, agent_operating_fee_fen,
      channel_total_cost_fen, platform_profit_fen, agent_id, channel_partner_id, paid_at, order_source,
      channel_code, channel_name, notification_delivered_at
    )
    SELECT order_id, created_at, $2::integer, $3::uuid, 'PERF-' || lpad(i::text, 6, '0'),
           CASE WHEN i % 2 = 0 THEN 'perf_cny_qr' ELSE 'perf_cny_bank' END,
           amount_fen, 'CNY', 'https://merchant.invalid/perf/notify',
           CASE WHEN is_paid THEN 'paid' WHEN i % 10 = 7 THEN 'failed'
                WHEN i % 10 = 8 THEN 'awaiting_payment' ELSE 'created' END,
           CASE WHEN is_paid AND NOT notification_failed THEN 'delivered'
                WHEN is_paid THEN 'failed' ELSE 'not_queued' END,
           CASE WHEN is_paid AND i % 17 <> 0 THEN 'matched'
                WHEN is_paid THEN 'exception' ELSE 'not_started' END,
           CASE WHEN i % 97 = 0 THEN 'requested' ELSE 'none' END,
           created_at + interval '2 minutes',
           CASE WHEN i % 2 = 0 THEN 'a2000000-0000-7000-8000-000000000001'::uuid
                ELSE 'a2000000-0000-7000-8000-000000000002'::uuid END,
           'a4000000-0000-7000-8000-000000000001'::uuid, 100, 20, 'floor',
           floor(amount_fen * 100 / 10000)::bigint + 20,
           amount_fen - (floor(amount_fen * 100 / 10000)::bigint + 20),
           50, 10, 25, 5,
           floor(amount_fen * 50 / 10000)::bigint + 10,
           floor(amount_fen * 25 / 10000)::bigint + 5,
           floor(amount_fen * 50 / 10000)::bigint + 10 + floor(amount_fen * 25 / 10000)::bigint + 5,
           amount_fen - (floor(amount_fen * 100 / 10000)::bigint + 20)
             - (floor(amount_fen * 50 / 10000)::bigint + 10)
             - (floor(amount_fen * 25 / 10000)::bigint + 5),
           $4::integer, $5::integer,
           CASE WHEN is_paid THEN created_at + interval '30 seconds' ELSE NULL END,
           CASE WHEN i % 100 = 0 THEN 'manual_test' ELSE 'api' END,
           CASE i % 3 WHEN 0 THEN 'perf_channel' WHEN 1 THEN 'perf_channel_b' ELSE 'perf_channel_c' END,
           CASE i % 3 WHEN 0 THEN 'Performance channel' WHEN 1 THEN 'Performance channel B' ELSE 'Performance channel C' END,
           CASE WHEN is_paid AND NOT notification_failed
                THEN created_at + CASE WHEN i % 23 = 0 THEN interval '25 hours' ELSE interval '90 seconds' END
                ELSE NULL END
    FROM seed
  `, [orderCount, merchantId, 'a1000000-0000-7000-8000-000000000001', 1, channelPartnerId]);
  await client.query(`
    WITH seed AS (
      SELECT i, perf_fixture_uuid('perf-order:' || i) AS order_id,
             now() - (i % 31) * interval '1 day' - (i % 86400) * interval '1 second' AS created_at,
             (i % 10) < 7 AS is_paid
      FROM generate_series(1, $1::integer) AS values(i)
    )
    INSERT INTO order_event (id, order_id, merchant_id, event_type, from_status, to_status, source, payload, occurred_at)
    SELECT perf_fixture_uuid('perf-event:' || i || ':created'), order_id, $2::integer,
           'order.created', NULL, 'created', 'performance_fixture', '{}'::jsonb, created_at
    FROM seed
    UNION ALL
    SELECT perf_fixture_uuid('perf-event:' || i || ':paid'), order_id, $2::integer,
           'payment.paid', 'created', 'paid', 'performance_fixture', '{}'::jsonb, created_at + interval '30 seconds'
    FROM seed WHERE is_paid
  `, [orderCount, merchantId]);
  await client.query(`
    WITH seed AS (
      SELECT i, perf_fixture_uuid('perf-order:' || i) AS order_id,
             now() - (i % 31) * interval '1 day' - (i % 86400) * interval '1 second' AS created_at,
             (i % 10) < 7 AS is_paid, (i % 15) = 0 AS notification_failed
      FROM generate_series(1, $1::integer) AS values(i)
    )
    INSERT INTO merchant_notification_schedule (
      order_id, merchant_id, app_id, state, automatic_attempt_count,
      delivered_at, last_error_code, last_error_safe, created_at, updated_at
    )
    SELECT order_id, $2::integer, $3::uuid,
           CASE WHEN notification_failed THEN 'failed' ELSE 'delivered' END,
           1,
           CASE WHEN NOT notification_failed THEN created_at + interval '90 seconds' ELSE NULL END,
           CASE WHEN notification_failed THEN 'UPSTREAM_TIMEOUT' ELSE NULL END,
           CASE WHEN notification_failed THEN 'performance fixture failure evidence' ELSE NULL END,
           created_at, created_at + interval '2 minutes'
    FROM seed WHERE is_paid
  `, [orderCount, merchantId, 'a1000000-0000-7000-8000-000000000001']);
  await client.query(`
    WITH seed AS (
      SELECT i, perf_fixture_uuid('perf-order:' || i) AS order_id,
             now() - (i % 31) * interval '1 day' - (i % 86400) * interval '1 second' AS created_at,
             (i % 10) < 7 AS is_paid, (i % 15) = 0 AS notification_failed
      FROM generate_series(1, $1::integer) AS values(i)
    )
    INSERT INTO merchant_notification_attempt (
      id, order_id, merchant_id, app_id, trigger_type, automatic_attempt_no,
      target_url, payload_sha256, started_at
    )
    SELECT perf_fixture_uuid('perf-attempt:' || i), order_id, $2::integer, $3::uuid,
           'automatic', 1, 'https://merchant.invalid/perf/notify', repeat('c', 64), created_at + interval '60 seconds'
    FROM seed WHERE is_paid
  `, [orderCount, merchantId, 'a1000000-0000-7000-8000-000000000001']);
  await client.query(`
    WITH seed AS (
      SELECT i, perf_fixture_uuid('perf-attempt:' || i) AS attempt_id,
             now() - (i % 31) * interval '1 day' - (i % 86400) * interval '1 second' AS created_at,
             (i % 15) = 0 AS notification_failed
      FROM generate_series(1, $1::integer) AS values(i)
    )
    INSERT INTO merchant_notification_attempt_result (
      id, attempt_id, outcome, response_status, failure_code, failure_safe, completed_at
    )
    SELECT perf_fixture_uuid('perf-attempt-result:' || i), attempt_id,
           CASE WHEN notification_failed THEN 'failed' ELSE 'delivered' END,
           CASE WHEN notification_failed THEN NULL ELSE 200 END,
           CASE WHEN notification_failed THEN 'UPSTREAM_TIMEOUT' ELSE NULL END,
           CASE WHEN notification_failed THEN 'performance fixture failure evidence' ELSE NULL END,
           created_at + interval '65 seconds'
    FROM seed WHERE (i % 10) < 7
  `, [orderCount]);
}

async function insertFinanceRecords(client: PoolClient): Promise<void> {
  await client.query(`
    WITH seed AS (
      SELECT i, perf_fixture_uuid('perf-adjustment:' || i) AS adjustment_id,
             (CASE WHEN i % 2 = 0 THEN 100 ELSE -50 END)::bigint AS signed_amount
      FROM generate_series(1, $1::integer) AS values(i)
      WHERE i % 10 >= 7
    )
    INSERT INTO merchant_manual_adjustment (id, merchant_id, idempotency_key, signed_amount_fen, reason, created_by_user_id)
    SELECT adjustment_id, $2::integer, 'perf-adjustment:' || i, signed_amount,
           'Performance benchmark reviewed adjustment', 1
    FROM seed
  `, [orderCount, merchantId]);
  await client.query(`
    WITH seed AS (
      SELECT i,
             perf_fixture_uuid('perf-order:' || i) AS order_id,
             perf_fixture_uuid('perf-adjustment:' || i) AS adjustment_id,
             (100 + ((i * 37) % 1000000))::bigint AS amount_fen,
             (i % 10) < 7 AS is_paid,
             CASE WHEN (i % 10) < 7
                  THEN (100 + ((i * 37) % 1000000))::bigint
                         - floor((100 + ((i * 37) % 1000000)) * 100 / 10000)::bigint - 20
                  WHEN i % 2 = 0 THEN 100::bigint ELSE -50::bigint END AS signed_amount
      FROM generate_series(1, $1::integer) AS values(i)
    ), balances AS (
      SELECT *, COALESCE(
        SUM(signed_amount) OVER (ORDER BY i ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0
      )::bigint AS balance_before
      FROM seed
    )
    INSERT INTO merchant_finance_entry (
      id, merchant_id, entry_type, signed_amount_fen, balance_before_fen, balance_after_fen,
      reference_type, reference_id, reference_no, source_event_id, idempotency_key,
      description, occurred_at
    )
    SELECT perf_fixture_uuid('perf-finance:' || i), $2::integer,
           CASE WHEN is_paid THEN 'collection_credit'
                WHEN i % 2 = 0 THEN 'manual_credit' ELSE 'manual_debit' END,
           signed_amount, balance_before, balance_before + signed_amount,
           CASE WHEN is_paid THEN 'payment_order' ELSE 'merchant_manual_adjustment' END,
           CASE WHEN is_paid THEN order_id ELSE adjustment_id END,
           CASE WHEN is_paid THEN 'PERF-' || lpad(i::text, 6, '0') ELSE 'PERF-ADJ-' || lpad(i::text, 6, '0') END,
           CASE WHEN is_paid THEN perf_fixture_uuid('perf-event:' || i || ':paid') ELSE NULL END,
           'perf-finance:' || i, 'Performance benchmark finance record',
           now() - (i % 31) * interval '1 day' - (i % 86400) * interval '1 second'
    FROM balances
  `, [orderCount, merchantId]);
}

async function main(): Promise<void> {
  const databaseUrl = requirePerformanceDatabase();
  const pool = new Pool({ connectionString: databaseUrl, max: 4 });
  const startedAt = Date.now();
  try {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`
        CREATE OR REPLACE FUNCTION perf_fixture_uuid(seed text)
        RETURNS uuid
        LANGUAGE SQL
        IMMUTABLE
        AS $$
          SELECT (
            substr(md5(seed), 1, 12) || '4' || substr(md5(seed), 14, 3) ||
            '8' || substr(md5(seed), 18)
          )::uuid
        $$
      `);
      await resetFixture(client);
      const existing = await client.query<{ count: string }>(
        'SELECT COUNT(*)::text AS count FROM payment_order WHERE merchant_id = $1',
        [merchantId],
      );
      const existingCount = Number(existing.rows[0]?.count ?? 0);
      if (existingCount !== 0 && existingCount !== orderCount) {
        throw new Error(`Performance fixture is partial (${existingCount} orders). Re-run with PERF_RESET=1.`);
      }
      if (existingCount === 0) {
        await insertIdentityAndConfiguration(client);
        await insertOrdersAndRecords(client);
        await insertFinanceRecords(client);
      }
      await client.query('COMMIT');
      await client.query(`
        ANALYZE payment_order;
        ANALYZE payment_order_registry;
        ANALYZE order_event;
        ANALYZE merchant_notification_schedule;
        ANALYZE merchant_notification_attempt;
        ANALYZE merchant_finance_entry;
        ANALYZE merchant_manual_adjustment;
      `);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }

    const counts = await pool.query(`
      SELECT
        (SELECT COUNT(*) FROM payment_order WHERE merchant_id = $1) AS orders,
        (SELECT COUNT(*) FROM payment_order_registry WHERE merchant_id = $1) AS order_registry,
        (SELECT COUNT(*) FROM order_event WHERE merchant_id = $1) AS order_events,
        (SELECT COUNT(*) FROM merchant_notification_attempt WHERE merchant_id = $1) AS notification_attempts,
        (SELECT COUNT(*) FROM merchant_finance_entry WHERE merchant_id = $1) AS finance_entries,
        (SELECT COUNT(*) FROM merchant_manual_adjustment WHERE merchant_id = $1) AS manual_adjustments
    `, [merchantId]);
    console.log(JSON.stringify({ database: new URL(databaseUrl).pathname.slice(1), elapsedMs: Date.now() - startedAt, counts: counts.rows[0] }, null, 2));
  } finally {
    await pool.end();
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 1;
});
