import 'dotenv/config';

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Pool } from 'pg';

import { ApplicationConfigService } from '../src/config/application-config';
import { PostgresService } from '../src/persistence/postgres.service';
import { ColdArchiveService } from '../src/task/cold-archive.service';
import { migrateArchiveDatabase } from '../scripts/migrate-archive';
import { migrateDatabase } from '../scripts/migrate';

function readOrderTestDatabaseUrl(): string {
  const databaseUrl = process.env.ORDER_TEST_DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('ORDER_TEST_DATABASE_URL is required. Cold-archive integration tests require real PostgreSQL hot storage.');
  }
  const parsed = new URL(databaseUrl);
  if (!['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname) || !parsed.pathname.endsWith('_test')) {
    throw new Error('ORDER_TEST_DATABASE_URL must target a local database whose name ends in _test.');
  }
  return databaseUrl;
}

function readArchiveTestDatabaseUrl(): string {
  const databaseUrl = process.env.TEST_ARCHIVE_DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('TEST_ARCHIVE_DATABASE_URL is required. Cold-archive integration tests require isolated real PostgreSQL cold storage.');
  }
  const parsed = new URL(databaseUrl);
  if (!['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname) || !parsed.pathname.endsWith('_test')) {
    throw new Error('TEST_ARCHIVE_DATABASE_URL must target a local database whose name ends in _test.');
  }
  return databaseUrl;
}

describe('cold payment-order archive execution', () => {
  const hotDatabaseUrl = readOrderTestDatabaseUrl();
  const archiveDatabaseUrl = readArchiveTestDatabaseUrl();
  const hotPool = new Pool({ connectionString: hotDatabaseUrl, max: 4 });
  const hotPostgres = new PostgresService({ value: { databaseUrl: hotDatabaseUrl } } as ApplicationConfigService);
  const coldPool = new Pool({ connectionString: archiveDatabaseUrl, max: 4 });
  const archiveService = new ColdArchiveService({
    value: {
      archiveDatabaseUrl,
      archiveCopyBatchSize: 1,
      archiveLeaseSeconds: 120,
    },
  } as ApplicationConfigService, hotPostgres);
  const sourceDayUtc = '2026-01-01';
  const archiveNow = new Date('2026-05-01T00:00:00.000Z');
  let firstOrderId: string;
  let secondOrderId: string;

  const seedOrder = async (input: {
    id: string;
    merchantId: number;
    appId: string;
    productId: string;
    pricingVersionId: string;
    createdAt: string;
    merchantOrderNo: string;
    amountFen: number;
    orderStatus: string;
    notificationStatus: string;
    reconciliationStatus: string;
    repairStatus: string;
    paidAt?: string;
    notificationDeliveredAt?: string;
    orderSource?: 'api' | 'manual_test' | 'test';
    channelCode?: string;
    channelName?: string;
  }): Promise<void> => {
    await hotPool.query(`
      INSERT INTO payment_order_registry (
        order_id, merchant_id, app_id, merchant_order_no, request_fingerprint, storage_tier, created_at
      ) VALUES ($1, $2, $3, $4, $5, 'live', $6)
    `, [input.id, input.merchantId, input.appId, input.merchantOrderNo, 'c'.repeat(64), input.createdAt]);
    await hotPool.query(`
      INSERT INTO payment_order (
        id, created_at, merchant_id, app_id, merchant_order_no, product_code, amount_fen, currency,
        notify_url, order_status, notification_status, reconciliation_status, repair_status,
        product_id, merchant_pricing_version_id, merchant_rate_bps, merchant_fixed_fee_fen,
        merchant_rounding_mode, merchant_fee_fen, merchant_settlement_fen,
        paid_at, notification_delivered_at, order_source, channel_code, channel_name, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5, 'archive-product', $6, 'CNY',
        'https://merchant.example.test/archive-notify', $7, $8, $9, $10,
        $11, $12, 250, 1, 'half_up', 26, $13, $14, $15, $16, $17, $18, $2
      )
    `, [
      input.id, input.createdAt, input.merchantId, input.appId, input.merchantOrderNo,
      input.amountFen, input.orderStatus, input.notificationStatus, input.reconciliationStatus,
      input.repairStatus, input.productId, input.pricingVersionId, input.amountFen - 26,
      input.paidAt ?? null, input.notificationDeliveredAt ?? null, input.orderSource ?? 'api',
      input.channelCode ?? null, input.channelName ?? null,
    ]);
  };

  beforeAll(async () => {
    await migrateDatabase(hotDatabaseUrl);
    await migrateArchiveDatabase(archiveDatabaseUrl);
  });

  beforeEach(async () => {
    await hotPool.query(`
      TRUNCATE archive_manifest, outbox_event, order_event, payment_order_registry,
        payment_order, merchant_product_pricing_version, merchant_product, product,
        console_session, audit_event, user_role, role_permission, permission, role,
        merchant_app, console_user, merchant, agent RESTART IDENTITY CASCADE
    `);
    await coldPool.query('TRUNCATE cold_archive.order_event, cold_archive.payment_order');
    await hotPool.query('TRUNCATE cold_data.order_event, cold_data.payment_order');

    const merchantId = 10001;
    const appId = randomUUID();
    const productId = randomUUID();
    const merchantProductId = randomUUID();
    const pricingVersionId = randomUUID();
    const pricingCreatorId = 1;
    const pricingPublisherId = 2;
    firstOrderId = randomUUID();
    secondOrderId = randomUUID();

    await hotPool.query(`
      INSERT INTO console_user (id, login_name, subject_type, password_hash, status)
      VALUES
        ($1, 'cold_archive_creator', 'platform', 'test-only-hash', 'active'),
        ($2, 'cold_archive_publisher', 'platform', 'test-only-hash', 'active')
    `, [pricingCreatorId, pricingPublisherId]);
    await hotPool.query(
      `INSERT INTO merchant (id, merchant_no, display_name, status) VALUES ($1, $2, 'Cold archive merchant', 'active')`,
      [merchantId, merchantId.toString()],
    );
    await hotPool.query(
      `INSERT INTO merchant_app (id, merchant_id, app_id, display_name, api_key_hash, signing_key_version, status)
       VALUES ($1, $2, $3, 'Cold archive app', $4, 'v1', 'active')`,
      [appId, merchantId, `app_${randomUUID()}`, 'b'.repeat(64)],
    );
    await hotPool.query(
      `INSERT INTO product (id, product_code, display_name, payment_method, status)
       VALUES ($1, 'archive-product', 'Archive product', 'scan', 'active')`,
      [productId],
    );
    await hotPool.query(
      `INSERT INTO merchant_product (id, merchant_id, product_id, min_amount_fen, max_amount_fen, status)
       VALUES ($1, $2, $3, 1, 1000000, 'active')`,
      [merchantProductId, merchantId, productId],
    );
    await hotPool.query(`
      INSERT INTO merchant_product_pricing_version (
        id, merchant_product_id, version, merchant_rate_bps, merchant_fixed_fee_fen,
        rounding_mode, effective_from, status, created_by_user_id, published_by_user_id, published_at
      ) VALUES ($1, $2, 1, 250, 1, 'half_up', '2020-01-01T00:00:00.000Z', 'published', $3, $4, now())
    `, [pricingVersionId, merchantProductId, pricingCreatorId, pricingPublisherId]);

    await seedOrder({
      id: firstOrderId,
      merchantId,
      appId,
      productId,
      pricingVersionId,
      createdAt: '2026-01-01T09:15:00.000Z',
      merchantOrderNo: 'archive-order-paid',
      amountFen: 1_000,
      orderStatus: 'paid',
      notificationStatus: 'delivered',
      reconciliationStatus: 'matched',
      repairStatus: 'none',
      paidAt: '2026-01-01T09:16:00.000Z',
      notificationDeliveredAt: '2026-01-01T09:18:00.000Z',
      channelCode: 'archive-channel',
      channelName: 'Archive channel snapshot',
    });
    await seedOrder({
      id: secondOrderId,
      merchantId,
      appId,
      productId,
      pricingVersionId,
      createdAt: '2026-01-01T18:45:00.000Z',
      merchantOrderNo: 'archive-order-still-active',
      amountFen: 2_500,
      orderStatus: 'routing',
      notificationStatus: 'pending',
      reconciliationStatus: 'pending',
      repairStatus: 'requested',
    });
    await hotPool.query(`
      INSERT INTO order_event (id, order_id, merchant_id, event_type, from_status, to_status, source, payload, occurred_at)
      VALUES
        ($1, $2, $3, 'registered', NULL, 'created', 'archive_test', '{"step":1}'::jsonb, '2026-01-01T09:15:00.000Z'),
        ($4, $2, $3, 'payment_confirmed', 'created', 'paid', 'archive_test', '{"step":2}'::jsonb, '2026-01-01T09:16:00.000Z'),
        ($5, $6, $3, 'routing_started', 'created', 'routing', 'archive_test', '{"step":1}'::jsonb, '2026-01-02T00:10:00.000Z')
    `, [randomUUID(), firstOrderId, merchantId, randomUUID(), randomUUID(), secondOrderId]);
  });

  afterAll(async () => {
    await Promise.all([
      archiveService.onApplicationShutdown(),
      hotPostgres.onApplicationShutdown(),
      coldPool.end(),
      hotPool.end(),
    ]);
  });

  it('copies all 90-day-old orders and immutable events, validates the cold snapshot, and retains hot data', async () => {
    const result = await archiveService.archivePaymentOrderDay(sourceDayUtc, archiveNow);
    const manifest = await hotPool.query<{
      state: string;
      expected_count: string;
      expected_amount_fen: string;
      expected_event_count: string;
      content_checksum: string;
      archived_count: string;
      archived_amount_fen: string;
      archived_event_count: string;
      validated_at: Date | null;
    }>(`
      SELECT state, expected_count, expected_amount_fen, expected_event_count, content_checksum,
             archived_count, archived_amount_fen, archived_event_count, validated_at
      FROM archive_manifest
      WHERE source_domain = 'payment_order' AND source_day_utc = $1::date
    `, [sourceDayUtc]);
    const liveOrders = await hotPool.query<{ count: string; storage_tier: string }>(`
      SELECT count(*) AS count, max(storage_tier) AS storage_tier
      FROM payment_order_registry
    `);
    const coldOrders = await coldPool.query<{ count: string }>('SELECT count(*) AS count FROM cold_archive.payment_order');
    const coldEvents = await coldPool.query<{ count: string }>('SELECT count(*) AS count FROM cold_archive.order_event');
    const coldProjection = await coldPool.query<{
      channel_code: string | null;
      channel_name: string | null;
      notification_delivered_at: Date | null;
      order_source: string | null;
      paid_at: Date | null;
    }>(`
      SELECT paid_at, notification_delivered_at, order_source, channel_code, channel_name
      FROM cold_archive.payment_order
      WHERE id = $1::uuid
    `, [firstOrderId]);

    expect(result).toMatchObject({
      sourceDayUtc,
      state: 'validated',
      orderCount: 2,
      amountFen: '3500',
      eventCount: 3,
      contentChecksum: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    expect(manifest.rows).toEqual([{
      state: 'validated',
      expected_count: '2',
      expected_amount_fen: '3500',
      expected_event_count: '3',
      content_checksum: result.contentChecksum,
      archived_count: '2',
      archived_amount_fen: '3500',
      archived_event_count: '3',
      validated_at: expect.any(Date),
    }]);
    expect(liveOrders.rows).toEqual([{ count: '2', storage_tier: 'live' }]);
    expect(coldOrders.rows).toEqual([{ count: '2' }]);
    expect(coldEvents.rows).toEqual([{ count: '3' }]);
    expect(coldProjection.rows).toEqual([{
      paid_at: new Date('2026-01-01T09:16:00.000Z'),
      notification_delivered_at: new Date('2026-01-01T09:18:00.000Z'),
      order_source: 'api',
      channel_code: 'archive-channel',
      channel_name: 'Archive channel snapshot',
    }]);

    const recovered = await archiveService.readArchivedPaymentOrder(firstOrderId);
    expect(recovered).toMatchObject({
      id: firstOrderId,
      sourceDayUtc,
      merchantOrderNo: 'archive-order-paid',
      amountFen: '1000',
      orderStatus: 'paid',
      events: [
        { eventType: 'registered', toStatus: 'created' },
        { eventType: 'payment_confirmed', fromStatus: 'created', toStatus: 'paid' },
      ],
    });
  });

  it('returns the existing validated manifest on a retry without duplicating archive records', async () => {
    await archiveService.archivePaymentOrderDay(sourceDayUtc, archiveNow);
    const retry = await archiveService.archivePaymentOrderDay(sourceDayUtc, archiveNow);
    const coldOrders = await coldPool.query<{ count: string }>('SELECT count(*) AS count FROM cold_archive.payment_order');
    const coldEvents = await coldPool.query<{ count: string }>('SELECT count(*) AS count FROM cold_archive.order_event');

    expect(retry).toMatchObject({ state: 'already_validated', orderCount: 2, amountFen: '3500', eventCount: 3 });
    expect(coldOrders.rows).toEqual([{ count: '2' }]);
    expect(coldEvents.rows).toEqual([{ count: '3' }]);
  });

  it('uses a new immutable archive attempt when a failed copy must be retried after source state changes', async () => {
    await archiveService.archivePaymentOrderDay(sourceDayUtc, archiveNow);
    const previousManifest = await hotPool.query<{ archive_attempt_id: string }>(`
      SELECT archive_attempt_id
      FROM archive_manifest
      WHERE source_domain = 'payment_order' AND source_day_utc = $1::date
    `, [sourceDayUtc]);
    const previousAttempt = previousManifest.rows[0]?.archive_attempt_id;
    if (!previousAttempt) throw new Error('Expected a validated archive attempt.');

    await hotPool.query(`
      UPDATE payment_order
      SET order_status = 'failed', updated_at = '2026-02-01T00:00:00.000Z'
      WHERE id = $1::uuid
    `, [firstOrderId]);
    await hotPool.query(`
      UPDATE archive_manifest
      SET state = 'failed', validated_at = NULL, failure_code = 'ARCHIVE_SOURCE_CHANGED_DURING_COPY', failed_at = now()
      WHERE source_domain = 'payment_order' AND source_day_utc = $1::date
    `, [sourceDayUtc]);

    const retry = await archiveService.archivePaymentOrderDay(sourceDayUtc, archiveNow);
    const currentManifest = await hotPool.query<{ archive_attempt_id: string; state: string }>(`
      SELECT archive_attempt_id, state
      FROM archive_manifest
      WHERE source_domain = 'payment_order' AND source_day_utc = $1::date
    `, [sourceDayUtc]);
    const coldOrders = await coldPool.query<{ count: string }>('SELECT count(*) AS count FROM cold_archive.payment_order');
    const coldEvents = await coldPool.query<{ count: string }>('SELECT count(*) AS count FROM cold_archive.order_event');
    const recovered = await archiveService.readArchivedPaymentOrder(firstOrderId);

    expect(retry).toMatchObject({ state: 'validated', orderCount: 2, amountFen: '3500', eventCount: 3 });
    expect(currentManifest.rows).toEqual([{ archive_attempt_id: expect.not.stringMatching(new RegExp(`^${previousAttempt}$`)), state: 'validated' }]);
    expect(coldOrders.rows).toEqual([{ count: '4' }]);
    expect(coldEvents.rows).toEqual([{ count: '6' }]);
    expect(recovered).toMatchObject({ id: firstOrderId, orderStatus: 'failed' });
  });

  it('uses the same controlled PostgreSQL database for permanent cold data and recovery', async () => {
    const sameDatabaseArchiveService = new ColdArchiveService({
      value: {
        archiveCopyBatchSize: 1,
        archiveLeaseSeconds: 120,
        databaseUrl: hotDatabaseUrl,
      },
    } as ApplicationConfigService, hotPostgres);

    try {
      const result = await sameDatabaseArchiveService.archivePaymentOrderDay(sourceDayUtc, archiveNow);
      const manifest = await hotPool.query<{ destination_ref: string; state: string }>(`
        SELECT destination_ref, state
        FROM archive_manifest
        WHERE source_domain = 'payment_order' AND source_day_utc = $1::date
      `, [sourceDayUtc]);
      const coldOrders = await hotPool.query<{ count: string }>('SELECT count(*) AS count FROM cold_data.payment_order');
      const coldEvents = await hotPool.query<{ count: string }>('SELECT count(*) AS count FROM cold_data.order_event');
      const recovered = await sameDatabaseArchiveService.readArchivedPaymentOrder(firstOrderId);

      expect(result).toMatchObject({ state: 'validated', orderCount: 2, amountFen: '3500', eventCount: 3 });
      expect(manifest.rows).toEqual([{ destination_ref: 'cold_data.payment_order', state: 'validated' }]);
      expect(coldOrders.rows).toEqual([{ count: '2' }]);
      expect(coldEvents.rows).toEqual([{ count: '3' }]);
      expect(recovered).toMatchObject({ id: firstOrderId, sourceDayUtc, orderStatus: 'paid' });
      await expect(hotPool.query(
        'UPDATE cold_data.payment_order SET order_status = $2 WHERE archive_attempt_id = (SELECT archive_attempt_id FROM archive_manifest WHERE source_domain = $1 LIMIT 1)',
        ['payment_order', 'failed'],
      )).rejects.toThrow('cold data facts are immutable');
    } finally {
      await sameDatabaseArchiveService.onApplicationShutdown();
    }
  });

  it('rejects a UTC day that has not completed the 90-day hot-retention period', async () => {
    await expect(archiveService.archivePaymentOrderDay('2026-02-01', archiveNow)).rejects.toMatchObject({
      response: { code: 'ARCHIVE_RETENTION_NOT_REACHED' },
    });
  });

});
