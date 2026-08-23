import 'dotenv/config';

import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Pool, type PoolClient } from 'pg';

const migrationDirectory = join(process.cwd(), 'db', 'archive-migrations');

export interface ArchiveMigrationResult {
  applied: string[];
  alreadyApplied: string[];
}

interface MigrationFile {
  name: string;
  checksum: string;
  sql: string;
}

async function readMigrationFiles(): Promise<MigrationFile[]> {
  const names = (await readdir(migrationDirectory))
    .filter((name) => /^\d{3}_.+\.sql$/.test(name))
    .sort();

  return Promise.all(names.map(async (name) => {
    const sql = await readFile(join(migrationDirectory, name), 'utf8');
    return { name, checksum: createHash('sha256').update(sql).digest('hex'), sql };
  }));
}

async function ensureMigrationTable(client: PoolClient): Promise<void> {
  await client.query('CREATE SCHEMA IF NOT EXISTS cold_archive');
  await client.query(`
    CREATE TABLE IF NOT EXISTS cold_archive.schema_migration (
      name TEXT PRIMARY KEY,
      checksum CHAR(64) NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
}

export async function migrateArchiveDatabase(databaseUrl: string): Promise<ArchiveMigrationResult> {
  const pool = new Pool({ connectionString: databaseUrl, max: 1 });

  try {
    const client = await pool.connect();
    try {
      await ensureMigrationTable(client);
      const appliedRows = await client.query<{ name: string; checksum: string }>(
        'SELECT name, checksum FROM cold_archive.schema_migration',
      );
      const appliedByName = new Map(appliedRows.rows.map((row) => [row.name, row.checksum]));
      const result: ArchiveMigrationResult = { applied: [], alreadyApplied: [] };

      for (const migration of await readMigrationFiles()) {
        const appliedChecksum = appliedByName.get(migration.name);
        if (appliedChecksum !== undefined) {
          if (appliedChecksum !== migration.checksum) {
            throw new Error(`Archive migration checksum mismatch for ${migration.name}. Create a new migration instead of editing it.`);
          }
          result.alreadyApplied.push(migration.name);
          continue;
        }

        await client.query('BEGIN');
        try {
          await client.query(migration.sql);
          await client.query(
            'INSERT INTO cold_archive.schema_migration (name, checksum) VALUES ($1, $2)',
            [migration.name, migration.checksum],
          );
          await client.query('COMMIT');
          result.applied.push(migration.name);
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        }
      }

      return result;
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

async function main(): Promise<void> {
  const databaseUrl = process.env.ARCHIVE_DATABASE_URL;
  if (!databaseUrl) throw new Error('ARCHIVE_DATABASE_URL is required for cold-archive migrations.');

  const result = await migrateArchiveDatabase(databaseUrl);
  process.stdout.write(`Applied: ${result.applied.join(', ') || 'none'}\n`);
  process.stdout.write(`Already applied: ${result.alreadyApplied.join(', ') || 'none'}\n`);
}

if (require.main === module) {
  void main().catch((error: unknown) => {
    const message = error instanceof Error ? error.stack ?? error.message : String(error);
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  });
}
