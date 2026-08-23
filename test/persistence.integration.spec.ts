import 'dotenv/config';

import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { migrateDatabase } from '../scripts/migrate';

function readTestDatabaseUrl(): string {
  const databaseUrl = process.env.PERSISTENCE_TEST_DATABASE_URL;

  if (!databaseUrl) {
    throw new Error('PERSISTENCE_TEST_DATABASE_URL is required. Database integration tests never use an implicit or mocked store.');
  }

  const parsed = new URL(databaseUrl);

  if (!['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname) || !parsed.pathname.endsWith('_test')) {
    throw new Error('TEST_DATABASE_URL must target a local database whose name ends in _test.');
  }

  return databaseUrl;
}

describe('PostgreSQL persistence baseline', () => {
  const databaseUrl = readTestDatabaseUrl();
  const pool = new Pool({ connectionString: databaseUrl, max: 2 });

  beforeAll(async () => {
    await pool.query(`
      TRUNCATE cold_data.order_event, cold_data.payment_order,
        console_user, merchant, agent RESTART IDENTITY CASCADE
    `);
    await migrateDatabase(databaseUrl);
    await pool.query('TRUNCATE audit_event, merchant_app, console_user, merchant, agent RESTART IDENTITY CASCADE');
  });

  afterAll(async () => {
    await pool.end();
  });

  it('stores the confirmed China deployment lifecycle in the durable schema', async () => {
    const result = await pool.query<{
      deployment_region: string;
      timestamp_storage_timezone: string;
      default_display_timezone: string;
      order_hot_retention_days: number;
      order_cold_retention: string;
      runtime_log_hot_retention_days: number;
      runtime_log_cold_retention: string;
    }>(`
      SELECT deployment_region, timestamp_storage_timezone, default_display_timezone,
             order_hot_retention_days, order_cold_retention,
             runtime_log_hot_retention_days, runtime_log_cold_retention
      FROM data_lifecycle_policy
      WHERE policy_key = 'china-v1'
    `);

    expect(result.rows).toEqual([{
      deployment_region: 'CN',
      timestamp_storage_timezone: 'UTC',
      default_display_timezone: 'UTC+08:00',
      order_hot_retention_days: 90,
      order_cold_retention: 'permanent',
      runtime_log_hot_retention_days: 90,
      runtime_log_cold_retention: 'permanent',
    }]);
  });

  it('enforces durable merchant identity uniqueness rather than an in-memory fallback', async () => {
    const merchantId = '10001';
    const merchantNo = '10001';

    await pool.query(
      `INSERT INTO merchant (id, merchant_no, display_name, status)
       VALUES ($1, $2, $3, 'active')`,
      [merchantId, merchantNo, 'Persistence integration merchant'],
    );

    await expect(pool.query(
      `INSERT INTO merchant (id, merchant_no, display_name, status)
       VALUES ($1, $2, $3, 'active')`,
      [merchantId, merchantNo, 'Duplicate merchant'],
    )).rejects.toMatchObject({ code: '23505' });
  });

  it('assigns stable audit ordering and forbids audit-evidence mutation', async () => {
    const firstId = randomUUID();
    const secondId = randomUUID();
    await pool.query(
      `INSERT INTO audit_event (id, request_id, action, resource_type, occurred_at)
       VALUES
         ($1, $2, 'test.first', 'test_resource', now()),
         ($3, $4, 'test.second', 'test_resource', now())`,
      [firstId, randomUUID(), secondId, randomUUID()],
    );
    const rows = await pool.query<{ id: string; audit_sequence: string }>(`
      SELECT id, audit_sequence
      FROM audit_event
      WHERE id = $1 OR id = $2
      ORDER BY audit_sequence ASC
    `, [firstId, secondId]);

    expect(rows.rows).toEqual([
      { id: firstId, audit_sequence: expect.any(String) },
      { id: secondId, audit_sequence: expect.any(String) },
    ]);
    expect(BigInt(rows.rows[1]?.audit_sequence ?? '0')).toBeGreaterThan(BigInt(rows.rows[0]?.audit_sequence ?? '0'));
    await expect(pool.query('UPDATE audit_event SET action = $2 WHERE id = $1', [firstId, 'tampered'])).rejects.toMatchObject({ code: 'P0001' });
    await expect(pool.query('DELETE FROM audit_event WHERE id = $1', [firstId])).rejects.toMatchObject({ code: 'P0001' });
  });
});
