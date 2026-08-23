import 'dotenv/config';

import { Pool } from 'pg';

const testLockName = 'sifangtongdao:vitest:test-database-fixture-lock';

export default async function setup(): Promise<() => Promise<void>> {
  const databaseUrl = process.env.TEST_DATABASE_URL;
  if (!databaseUrl) throw new Error('TEST_DATABASE_URL is required before running PostgreSQL-backed tests.');

  const parsed = new URL(databaseUrl);
  if (!['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname) || !parsed.pathname.endsWith('_test')) {
    throw new Error('TEST_DATABASE_URL must target a local database whose name ends in _test.');
  }

  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  try {
    const result = await pool.query<{ acquired: boolean }>('SELECT pg_try_advisory_lock(hashtext($1)) AS acquired', [testLockName]);
    if (!result.rows[0]?.acquired) {
      throw new Error('Another Vitest process is using the shared PostgreSQL test databases. Wait for it to finish before retrying.');
    }
  } catch (error) {
    await pool.end();
    throw error;
  }

  return async () => {
    try {
      await pool.query('SELECT pg_advisory_unlock(hashtext($1))', [testLockName]);
    } finally {
      await pool.end();
    }
  };
}
