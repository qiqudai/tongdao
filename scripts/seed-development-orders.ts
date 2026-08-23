import 'dotenv/config';

import { randomUUID } from 'node:crypto';
import { Pool, PoolClient } from 'pg';

const developmentMerchantId = 10001;
const fixtureOrderPrefix = 'DEVFIX-';
const fixtureOrderCount = 100_000;
const fixtureConfirmation = 'SEED_100K_DEVELOPMENT_ORDERS';

interface DevelopmentOrderFixtureContext {
  agentId: number;
  appId: string;
  merchantProductId: string;
  platformUserId: number;
  productCode: string;
  productId: string;
}

interface PricingVersionRow {
  id: string;
}

function assertLocalDevelopmentDatabase(databaseUrl: string): void {
  const parsed = new URL(databaseUrl);
  const databaseName = parsed.pathname.replace(/^\//, '');
  if (!['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname) || !databaseName.endsWith('_dev')) {
    throw new Error('Development order fixture only accepts a local PostgreSQL database whose name ends in _dev.');
  }
  if (process.env.DEVELOPMENT_ORDER_FIXTURE_CONFIRMATION !== fixtureConfirmation) {
    throw new Error(`Set DEVELOPMENT_ORDER_FIXTURE_CONFIRMATION=${fixtureConfirmation} before seeding development orders.`);
  }
}

function fixtureUuid(seed: string): string {
  const digest = Buffer.from(seed).toString('hex');
  return [
    digest.slice(0, 8),
    digest.slice(8, 12),
    `4${digest.slice(13, 16)}`,
    `8${digest.slice(17, 20)}`,
    digest.slice(20, 32),
  ].join('-');
}

function orderSeedSql(): string {
  return `
    WITH seed AS (
      SELECT
        values.i,
        (
          substr(md5('development-order:' || values.i::text), 1, 8) || '-' ||
          substr(md5('development-order:' || values.i::text), 9, 4) || '-4' ||
          substr(md5('development-order:' || values.i::text), 14, 3) || '-8' ||
          substr(md5('development-order:' || values.i::text), 18, 3) || '-' ||
          substr(md5('development-order:' || values.i::text), 21, 12)
        )::uuid AS order_id,
        now()
          - (values.i % 31) * interval '1 day'
          - (180 + (values.i % 43200)) * interval '1 second' AS created_at,
        (100 + ((values.i * 37) % 1000000))::bigint AS amount_fen,
        (values.i % 10) < 7 AS is_paid,
        (values.i % 15) = 0 AS notification_failed
      FROM generate_series(1, $1::integer) AS values(i)
    )`;
}

async function readFixtureContext(client: PoolClient): Promise<DevelopmentOrderFixtureContext> {
  const rows = await client.query<DevelopmentOrderFixtureContext>(`
    SELECT agent.id AS "agentId",
           merchant_app.id AS "appId",
           merchant_product.id AS "merchantProductId",
           console_user.id AS "platformUserId",
           product.product_code AS "productCode",
           product.id AS "productId"
    FROM merchant
    INNER JOIN agent ON agent.id = merchant.agent_id AND agent.status = 'active'
    INNER JOIN merchant_app
      ON merchant_app.merchant_id = merchant.id
     AND merchant_app.status = 'active'
    INNER JOIN merchant_product
      ON merchant_product.merchant_id = merchant.id
     AND merchant_product.status = 'active'
    INNER JOIN product
      ON product.id = merchant_product.product_id
     AND product.status = 'active'
    INNER JOIN console_user
      ON console_user.subject_type = 'platform'
     AND console_user.status = 'active'
    WHERE merchant.id = $1::integer
      AND merchant.status = 'active'
    ORDER BY console_user.id ASC
    LIMIT 1
    FOR UPDATE OF merchant, merchant_product
  `, [developmentMerchantId]);
  const context = rows.rows[0];
  if (!context) {
    throw new Error('Development merchant 10001, its active application/product, active agent, and platform user are required. Run db:seed-dev first.');
  }
  return context;
}

async function ensurePricingVersion(
  client: PoolClient,
  context: DevelopmentOrderFixtureContext,
): Promise<string> {
  const published = await client.query<PricingVersionRow>(`
    SELECT id
    FROM merchant_product_pricing_version
    WHERE merchant_product_id = $1::uuid
      AND status = 'published'
      AND effective_from <= now()
    ORDER BY effective_from DESC, version DESC
    LIMIT 1
  `, [context.merchantProductId]);
  if (published.rows[0]) return published.rows[0].id;

  const inserted = await client.query<PricingVersionRow>(`
    INSERT INTO merchant_product_pricing_version (
      id, merchant_product_id, version, merchant_rate_bps, merchant_fixed_fee_fen,
      rounding_mode, effective_from, status, published_at, created_by_user_id, published_by_user_id
    ) VALUES (
      $1::uuid, $2::uuid, 1, 100, 20,
      'floor', now() - interval '90 days', 'published', now() - interval '90 days', $3::integer, $3::integer
    )
    RETURNING id
  `, [fixtureUuid('development-order-pricing-v1'), context.merchantProductId, context.platformUserId]);
  const pricingVersionId = inserted.rows[0]?.id;
  if (!pricingVersionId) throw new Error('Unable to create the development merchant pricing version.');
  return pricingVersionId;
}

async function existingFixtureOrderCount(client: PoolClient): Promise<number> {
  const rows = await client.query<{ count: string }>(`
    SELECT COUNT(*)::text AS count
    FROM payment_order_registry
    WHERE merchant_id = $1::integer
      AND merchant_order_no LIKE $2::varchar
  `, [developmentMerchantId, `${fixtureOrderPrefix}%`]);
  return Number(rows.rows[0]?.count ?? 0);
}

async function readMerchantBalance(client: PoolClient): Promise<string> {
  const rows = await client.query<{ available_amount_fen: string }>(`
    SELECT available_amount_fen
    FROM merchant_withdrawable_balance
    WHERE merchant_id = $1::integer
    FOR UPDATE
  `, [developmentMerchantId]);
  return rows.rows[0]?.available_amount_fen ?? '0';
}

async function readAgentBalance(client: PoolClient, agentId: number): Promise<string> {
  const rows = await client.query<{ available_amount_fen: string }>(`
    SELECT available_amount_fen
    FROM partner_withdrawable_balance
    WHERE owner_type = 'agent'
      AND agent_id = $1::integer
    FOR UPDATE
  `, [agentId]);
  return rows.rows[0]?.available_amount_fen ?? '0';
}

async function insertOrders(client: PoolClient, input: {
  appId: string;
  pricingVersionId: string;
  productCode: string;
  productId: string;
  agentId: number;
}): Promise<void> {
  await client.query(`${orderSeedSql()}
    INSERT INTO payment_order_registry (
      order_id, merchant_id, app_id, merchant_order_no, request_fingerprint, created_at
    )
    SELECT order_id, $2::integer, $3::uuid,
           '${fixtureOrderPrefix}' || lpad(i::text, 6, '0'),
           md5('development-order-fingerprint:' || i::text) || md5('development-order-fingerprint-extra:' || i::text),
           created_at
    FROM seed
  `, [fixtureOrderCount, developmentMerchantId, input.appId]);

  await client.query(`${orderSeedSql()}
    INSERT INTO payment_order (
      id, created_at, merchant_id, app_id, merchant_order_no, product_code, amount_fen,
      currency, notify_url, order_status, notification_status, reconciliation_status,
      repair_status, updated_at, product_id, merchant_pricing_version_id, merchant_rate_bps,
      merchant_fixed_fee_fen, merchant_rounding_mode, merchant_fee_fen, merchant_settlement_fen,
      channel_supplier_cost_rate_bps, channel_supplier_cost_fixed_fee_fen, agent_operating_rate_bps,
      agent_operating_fixed_fee_fen, supplier_cost_fee_fen, agent_operating_fee_fen,
      channel_total_cost_fen, platform_profit_fen, agent_id, paid_at, order_source,
      channel_code, channel_name, notification_delivered_at
    )
    SELECT order_id, created_at, $2::integer, $3::uuid,
           '${fixtureOrderPrefix}' || lpad(i::text, 6, '0'), $4::varchar, amount_fen,
           'CNY', 'https://merchant.invalid/development-fixture/notify',
           CASE WHEN is_paid THEN 'paid' WHEN i % 10 = 7 THEN 'failed'
                WHEN i % 10 = 8 THEN 'awaiting_payment' ELSE 'created' END,
           CASE WHEN is_paid AND NOT notification_failed THEN 'delivered'
                WHEN is_paid THEN 'failed' ELSE 'not_queued' END,
           CASE WHEN is_paid AND i % 17 <> 0 THEN 'matched'
                WHEN is_paid THEN 'exception' ELSE 'not_started' END,
           CASE WHEN i % 97 = 0 THEN 'requested' ELSE 'none' END,
           created_at + interval '2 minutes', $5::uuid, $6::uuid, 100, 20, 'floor',
           floor(amount_fen * 100 / 10000)::bigint + 20,
           amount_fen - (floor(amount_fen * 100 / 10000)::bigint + 20),
           50, 10, 25, 5,
           floor(amount_fen * 50 / 10000)::bigint + 10,
           floor(amount_fen * 25 / 10000)::bigint + 5,
           floor(amount_fen * 50 / 10000)::bigint + 10 + floor(amount_fen * 25 / 10000)::bigint + 5,
           amount_fen - (floor(amount_fen * 100 / 10000)::bigint + 20)
             - (floor(amount_fen * 50 / 10000)::bigint + 10)
             - (floor(amount_fen * 25 / 10000)::bigint + 5),
           $7::integer,
           CASE WHEN is_paid THEN created_at + interval '30 seconds' ELSE NULL END,
           CASE WHEN i % 100 = 0 THEN 'manual_test' ELSE 'api' END,
           CASE i % 3 WHEN 0 THEN 'dev_channel_a' WHEN 1 THEN 'dev_channel_b' ELSE 'dev_channel_c' END,
           CASE i % 3 WHEN 0 THEN '开发测试通道 A' WHEN 1 THEN '开发测试通道 B' ELSE '开发测试通道 C' END,
           CASE WHEN is_paid AND NOT notification_failed THEN created_at + interval '90 seconds' ELSE NULL END
    FROM seed
  `, [
    fixtureOrderCount,
    developmentMerchantId,
    input.appId,
    input.productCode,
    input.productId,
    input.pricingVersionId,
    input.agentId,
  ]);
}

async function insertOrderEvents(client: PoolClient): Promise<void> {
  await client.query(`${orderSeedSql()}
    INSERT INTO order_event (
      id, order_id, merchant_id, event_type, from_status, to_status, source, payload, occurred_at
    )
    SELECT (
             substr(md5('development-order-event:' || i::text || ':created'), 1, 8) || '-' ||
             substr(md5('development-order-event:' || i::text || ':created'), 9, 4) || '-4' ||
             substr(md5('development-order-event:' || i::text || ':created'), 14, 3) || '-8' ||
             substr(md5('development-order-event:' || i::text || ':created'), 18, 3) || '-' ||
             substr(md5('development-order-event:' || i::text || ':created'), 21, 12)
           )::uuid,
           order_id, $2::integer, 'order.created', NULL, 'created', 'development_fixture', '{}'::jsonb, created_at
    FROM seed
    UNION ALL
    SELECT (
             substr(md5('development-order-event:' || i::text || ':paid'), 1, 8) || '-' ||
             substr(md5('development-order-event:' || i::text || ':paid'), 9, 4) || '-4' ||
             substr(md5('development-order-event:' || i::text || ':paid'), 14, 3) || '-8' ||
             substr(md5('development-order-event:' || i::text || ':paid'), 18, 3) || '-' ||
             substr(md5('development-order-event:' || i::text || ':paid'), 21, 12)
           )::uuid,
           order_id, $2::integer, 'payment.paid', 'awaiting_payment', 'paid', 'development_fixture', '{}'::jsonb,
           created_at + interval '30 seconds'
    FROM seed WHERE is_paid
    UNION ALL
    SELECT (
             substr(md5('development-order-event:' || i::text || ':failed'), 1, 8) || '-' ||
             substr(md5('development-order-event:' || i::text || ':failed'), 9, 4) || '-4' ||
             substr(md5('development-order-event:' || i::text || ':failed'), 14, 3) || '-8' ||
             substr(md5('development-order-event:' || i::text || ':failed'), 18, 3) || '-' ||
             substr(md5('development-order-event:' || i::text || ':failed'), 21, 12)
           )::uuid,
           order_id, $2::integer, 'payment.failed', 'awaiting_payment', 'failed', 'development_fixture', '{}'::jsonb,
           created_at + interval '30 seconds'
    FROM seed WHERE NOT is_paid AND i % 10 = 7
  `, [fixtureOrderCount, developmentMerchantId]);
}

async function insertNotificationRecords(client: PoolClient, appId: string): Promise<void> {
  await client.query(`${orderSeedSql()}
    INSERT INTO merchant_notification_schedule (
      order_id, merchant_id, app_id, state, automatic_attempt_count,
      delivered_at, last_error_code, last_error_safe, created_at, updated_at
    )
    SELECT order_id, $2::integer, $3::uuid,
           CASE WHEN notification_failed THEN 'failed' ELSE 'delivered' END,
           1,
           CASE WHEN NOT notification_failed THEN created_at + interval '90 seconds' ELSE NULL END,
           CASE WHEN notification_failed THEN 'UPSTREAM_TIMEOUT' ELSE NULL END,
           CASE WHEN notification_failed THEN 'development fixture notification failure' ELSE NULL END,
           created_at, created_at + interval '2 minutes'
    FROM seed
    WHERE is_paid
  `, [fixtureOrderCount, developmentMerchantId, appId]);

  await client.query(`${orderSeedSql()}
    INSERT INTO merchant_notification_attempt (
      id, order_id, merchant_id, app_id, trigger_type, automatic_attempt_no,
      target_url, payload_sha256, started_at
    )
    SELECT (
             substr(md5('development-notification-attempt:' || i::text), 1, 8) || '-' ||
             substr(md5('development-notification-attempt:' || i::text), 9, 4) || '-4' ||
             substr(md5('development-notification-attempt:' || i::text), 14, 3) || '-8' ||
             substr(md5('development-notification-attempt:' || i::text), 18, 3) || '-' ||
             substr(md5('development-notification-attempt:' || i::text), 21, 12)
           )::uuid,
           order_id, $2::integer, $3::uuid, 'automatic', 1,
           'https://merchant.invalid/development-fixture/notify', repeat('d', 64), created_at + interval '60 seconds'
    FROM seed
    WHERE is_paid
  `, [fixtureOrderCount, developmentMerchantId, appId]);

  await client.query(`${orderSeedSql()}
    INSERT INTO merchant_notification_attempt_result (
      id, attempt_id, outcome, response_status, failure_code, failure_safe, completed_at
    )
    SELECT (
             substr(md5('development-notification-result:' || i::text), 1, 8) || '-' ||
             substr(md5('development-notification-result:' || i::text), 9, 4) || '-4' ||
             substr(md5('development-notification-result:' || i::text), 14, 3) || '-8' ||
             substr(md5('development-notification-result:' || i::text), 18, 3) || '-' ||
             substr(md5('development-notification-result:' || i::text), 21, 12)
           )::uuid,
           (
             substr(md5('development-notification-attempt:' || i::text), 1, 8) || '-' ||
             substr(md5('development-notification-attempt:' || i::text), 9, 4) || '-4' ||
             substr(md5('development-notification-attempt:' || i::text), 14, 3) || '-8' ||
             substr(md5('development-notification-attempt:' || i::text), 18, 3) || '-' ||
             substr(md5('development-notification-attempt:' || i::text), 21, 12)
           )::uuid,
           CASE WHEN notification_failed THEN 'failed' ELSE 'delivered' END,
           CASE WHEN notification_failed THEN NULL ELSE 200 END,
           CASE WHEN notification_failed THEN 'UPSTREAM_TIMEOUT' ELSE NULL END,
           CASE WHEN notification_failed THEN 'development fixture notification failure' ELSE NULL END,
           created_at + interval '65 seconds'
    FROM seed
    WHERE is_paid
  `, [fixtureOrderCount]);
}

async function insertFinancialRecords(client: PoolClient, input: {
  agentBalanceBeforeFen: string;
  agentId: number;
  merchantBalanceBeforeFen: string;
}): Promise<void> {
  await client.query(`${orderSeedSql()}, paid_orders AS (
      SELECT *,
             floor(amount_fen * 100 / 10000)::bigint + 20 AS merchant_fee_fen,
             amount_fen - (floor(amount_fen * 100 / 10000)::bigint + 20) AS merchant_settlement_fen
      FROM seed
      WHERE is_paid
    ), balances AS (
      SELECT *,
             ($2::bigint + COALESCE(
               SUM(merchant_settlement_fen) OVER (
                 ORDER BY created_at ASC, order_id ASC
                 ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
               ),
               0
             ))::bigint AS balance_before_fen
      FROM paid_orders
    )
    INSERT INTO merchant_finance_entry (
      id, merchant_id, entry_type, signed_amount_fen, balance_before_fen, balance_after_fen,
      reference_type, reference_id, reference_no, source_event_id, idempotency_key,
      description, occurred_at
    )
    SELECT (
             substr(md5('development-merchant-finance:' || i::text), 1, 8) || '-' ||
             substr(md5('development-merchant-finance:' || i::text), 9, 4) || '-4' ||
             substr(md5('development-merchant-finance:' || i::text), 14, 3) || '-8' ||
             substr(md5('development-merchant-finance:' || i::text), 18, 3) || '-' ||
             substr(md5('development-merchant-finance:' || i::text), 21, 12)
           )::uuid,
           $3::integer, 'collection_credit', merchant_settlement_fen, balance_before_fen,
           balance_before_fen + merchant_settlement_fen,
           'payment_order', order_id, '${fixtureOrderPrefix}' || lpad(i::text, 6, '0'),
           (
             substr(md5('development-order-event:' || i::text || ':paid'), 1, 8) || '-' ||
             substr(md5('development-order-event:' || i::text || ':paid'), 9, 4) || '-4' ||
             substr(md5('development-order-event:' || i::text || ':paid'), 14, 3) || '-8' ||
             substr(md5('development-order-event:' || i::text || ':paid'), 18, 3) || '-' ||
             substr(md5('development-order-event:' || i::text || ':paid'), 21, 12)
           )::uuid,
           'development-collection-credit:' || i::text,
           'Development fixture collection settlement credited to merchant available balance.',
           created_at + interval '30 seconds'
    FROM balances
  `, [fixtureOrderCount, input.merchantBalanceBeforeFen, developmentMerchantId]);

  await client.query(`${orderSeedSql()}, paid_orders AS (
      SELECT *,
             amount_fen - (floor(amount_fen * 100 / 10000)::bigint + 20) AS merchant_settlement_fen
      FROM seed
      WHERE is_paid
    )
    INSERT INTO merchant_position_entry (
      id, merchant_id, source_order_type, source_order_id, position_side,
      entry_type, signed_amount_fen, source_event_id, occurred_at, created_at
    )
    SELECT (
             substr(md5('development-merchant-position:' || i::text), 1, 8) || '-' ||
             substr(md5('development-merchant-position:' || i::text), 9, 4) || '-4' ||
             substr(md5('development-merchant-position:' || i::text), 14, 3) || '-8' ||
             substr(md5('development-merchant-position:' || i::text), 18, 3) || '-' ||
             substr(md5('development-merchant-position:' || i::text), 21, 12)
           )::uuid,
           $2::integer, 'collection', order_id, 'platform_owes_merchant', 'collection_settlement',
           merchant_settlement_fen,
           (
             substr(md5('development-order-event:' || i::text || ':paid'), 1, 8) || '-' ||
             substr(md5('development-order-event:' || i::text || ':paid'), 9, 4) || '-4' ||
             substr(md5('development-order-event:' || i::text || ':paid'), 14, 3) || '-8' ||
             substr(md5('development-order-event:' || i::text || ':paid'), 18, 3) || '-' ||
             substr(md5('development-order-event:' || i::text || ':paid'), 21, 12)
           )::uuid,
           created_at + interval '30 seconds', created_at + interval '30 seconds'
    FROM paid_orders
  `, [fixtureOrderCount, developmentMerchantId]);

  await client.query(`${orderSeedSql()}, paid_orders AS (
      SELECT *, floor(amount_fen * 25 / 10000)::bigint + 5 AS agent_operating_fee_fen
      FROM seed
      WHERE is_paid
    )
    INSERT INTO agent_earning_entry (
      id, agent_id, source_order_id, source_event_id, amount_fen, occurred_at, created_at
    )
    SELECT (
             substr(md5('development-agent-earning:' || i::text), 1, 8) || '-' ||
             substr(md5('development-agent-earning:' || i::text), 9, 4) || '-4' ||
             substr(md5('development-agent-earning:' || i::text), 14, 3) || '-8' ||
             substr(md5('development-agent-earning:' || i::text), 18, 3) || '-' ||
             substr(md5('development-agent-earning:' || i::text), 21, 12)
           )::uuid,
           $2::integer, order_id,
           (
             substr(md5('development-order-event:' || i::text || ':paid'), 1, 8) || '-' ||
             substr(md5('development-order-event:' || i::text || ':paid'), 9, 4) || '-4' ||
             substr(md5('development-order-event:' || i::text || ':paid'), 14, 3) || '-8' ||
             substr(md5('development-order-event:' || i::text || ':paid'), 18, 3) || '-' ||
             substr(md5('development-order-event:' || i::text || ':paid'), 21, 12)
           )::uuid,
           agent_operating_fee_fen, created_at + interval '30 seconds', created_at + interval '30 seconds'
    FROM paid_orders
  `, [fixtureOrderCount, input.agentId]);

  await client.query(`${orderSeedSql()}, paid_orders AS (
      SELECT *, floor(amount_fen * 25 / 10000)::bigint + 5 AS agent_operating_fee_fen
      FROM seed
      WHERE is_paid
    ), balances AS (
      SELECT *,
             ($2::bigint + COALESCE(
               SUM(agent_operating_fee_fen) OVER (
                 ORDER BY created_at ASC, order_id ASC
                 ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
               ),
               0
             ))::bigint AS balance_before_fen
      FROM paid_orders
    )
    INSERT INTO partner_finance_entry (
      id, owner_type, agent_id, channel_partner_id, entry_type, signed_amount_fen,
      balance_before_fen, balance_after_fen, reference_type, reference_id, reference_no,
      source_event_id, idempotency_key, description, occurred_at
    )
    SELECT (
             substr(md5('development-agent-finance:' || i::text), 1, 8) || '-' ||
             substr(md5('development-agent-finance:' || i::text), 9, 4) || '-4' ||
             substr(md5('development-agent-finance:' || i::text), 14, 3) || '-8' ||
             substr(md5('development-agent-finance:' || i::text), 18, 3) || '-' ||
             substr(md5('development-agent-finance:' || i::text), 21, 12)
           )::uuid,
           'agent', $3::integer, NULL, 'collection_credit', agent_operating_fee_fen,
           balance_before_fen, balance_before_fen + agent_operating_fee_fen,
           'payment_order', order_id, '${fixtureOrderPrefix}' || lpad(i::text, 6, '0'),
           (
             substr(md5('development-order-event:' || i::text || ':paid'), 1, 8) || '-' ||
             substr(md5('development-order-event:' || i::text || ':paid'), 9, 4) || '-4' ||
             substr(md5('development-order-event:' || i::text || ':paid'), 14, 3) || '-8' ||
             substr(md5('development-order-event:' || i::text || ':paid'), 18, 3) || '-' ||
             substr(md5('development-order-event:' || i::text || ':paid'), 21, 12)
           )::uuid,
           'development-agent-collection-credit:' || i::text,
           'Development fixture collection settlement credited to agent available balance.',
           created_at + interval '30 seconds'
    FROM balances
  `, [fixtureOrderCount, input.agentBalanceBeforeFen, input.agentId]);

  await client.query(`${orderSeedSql()}, paid_orders AS (
      SELECT amount_fen - (floor(amount_fen * 100 / 10000)::bigint + 20) AS merchant_settlement_fen
      FROM seed
      WHERE is_paid
    )
    UPDATE merchant_withdrawable_balance
    SET available_amount_fen = $2::bigint + (SELECT COALESCE(SUM(merchant_settlement_fen), 0)::bigint FROM paid_orders),
        updated_at = now()
    WHERE merchant_id = $3::integer
  `, [fixtureOrderCount, input.merchantBalanceBeforeFen, developmentMerchantId]);

  await client.query(`${orderSeedSql()}, paid_orders AS (
      SELECT floor(amount_fen * 25 / 10000)::bigint + 5 AS agent_operating_fee_fen
      FROM seed
      WHERE is_paid
    )
    INSERT INTO partner_withdrawable_balance (
      owner_type, agent_id, channel_partner_id, available_amount_fen, updated_at
    ) VALUES (
      'agent', $3::integer, NULL,
      $2::bigint + (SELECT COALESCE(SUM(agent_operating_fee_fen), 0)::bigint FROM paid_orders), now()
    )
    ON CONFLICT (owner_type, agent_id) DO UPDATE
    SET available_amount_fen = EXCLUDED.available_amount_fen,
        updated_at = EXCLUDED.updated_at
  `, [fixtureOrderCount, input.agentBalanceBeforeFen, input.agentId]);
}

async function summarize(client: PoolClient): Promise<Record<string, number>> {
  const rows = await client.query<{
    agentFinanceEntries: string;
    financeEntries: string;
    notificationAttempts: string;
    orderEvents: string;
    orders: string;
    paidOrders: string;
    registry: string;
  }>(`
    SELECT
      (SELECT COUNT(*) FROM payment_order WHERE merchant_id = $1::integer AND merchant_order_no LIKE $2::varchar) AS "orders",
      (SELECT COUNT(*) FROM payment_order WHERE merchant_id = $1::integer AND merchant_order_no LIKE $2::varchar AND order_status = 'paid') AS "paidOrders",
      (SELECT COUNT(*) FROM payment_order_registry WHERE merchant_id = $1::integer AND merchant_order_no LIKE $2::varchar) AS "registry",
      (SELECT COUNT(*) FROM order_event WHERE merchant_id = $1::integer AND source = 'development_fixture') AS "orderEvents",
      (SELECT COUNT(*) FROM merchant_notification_attempt WHERE merchant_id = $1::integer AND target_url = 'https://merchant.invalid/development-fixture/notify') AS "notificationAttempts",
      (SELECT COUNT(*) FROM merchant_finance_entry WHERE merchant_id = $1::integer AND idempotency_key LIKE 'development-collection-credit:%') AS "financeEntries",
      (SELECT COUNT(*) FROM partner_finance_entry WHERE owner_type = 'agent' AND agent_id = 1 AND idempotency_key LIKE 'development-agent-collection-credit:%') AS "agentFinanceEntries"
  `, [developmentMerchantId, `${fixtureOrderPrefix}%`]);
  const row = rows.rows[0];
  if (!row) throw new Error('Unable to summarize development order fixture.');
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, Number(value)]));
}

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is required for development order seeding.');
  assertLocalDevelopmentDatabase(databaseUrl);

  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  try {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const existingCount = await existingFixtureOrderCount(client);
      if (existingCount !== 0 && existingCount !== fixtureOrderCount) {
        throw new Error(`Development order fixture is partial (${existingCount} orders). No data was changed.`);
      }
      if (existingCount === 0) {
        const context = await readFixtureContext(client);
        const pricingVersionId = await ensurePricingVersion(client, context);
        const merchantBalanceBeforeFen = await readMerchantBalance(client);
        const agentBalanceBeforeFen = await readAgentBalance(client, context.agentId);
        await insertOrders(client, { ...context, pricingVersionId });
        await insertOrderEvents(client);
        await insertNotificationRecords(client, context.appId);
        await insertFinancialRecords(client, {
          agentBalanceBeforeFen,
          agentId: context.agentId,
          merchantBalanceBeforeFen,
        });
        await client.query(`
          INSERT INTO audit_event (
            id, request_id, actor_user_id, action, resource_type, resource_id, after_summary, occurred_at
          ) VALUES (
            $1::uuid, $2::uuid, $3::integer, 'development.order_fixture_seeded', 'merchant', $4::text,
            jsonb_build_object('orderCount', $5::integer, 'prefix', $6::text), now()
          )
        `, [randomUUID(), randomUUID(), context.platformUserId, String(developmentMerchantId), fixtureOrderCount, fixtureOrderPrefix]);
      }
      const counts = await summarize(client);
      if (
        counts.orders !== fixtureOrderCount
        || counts.registry !== fixtureOrderCount
        || counts.paidOrders !== 70_000
        || counts.financeEntries !== 70_000
        || counts.agentFinanceEntries !== 70_000
        || counts.notificationAttempts !== 70_000
      ) {
        throw new Error(`Development order fixture verification failed: ${JSON.stringify(counts)}`);
      }
      await client.query('COMMIT');
      await client.query('ANALYZE payment_order');
      await client.query('ANALYZE payment_order_registry');
      await client.query('ANALYZE order_event');
      await client.query('ANALYZE merchant_notification_schedule');
      await client.query('ANALYZE merchant_notification_attempt');
      await client.query('ANALYZE merchant_finance_entry');
      await client.query('ANALYZE merchant_position_entry');
      await client.query('ANALYZE agent_earning_entry');
      await client.query('ANALYZE partner_finance_entry');
      process.stdout.write(`${JSON.stringify({ database: new URL(databaseUrl).pathname.slice(1), counts }, null, 2)}\n`);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

void main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
  process.exitCode = 1;
});
