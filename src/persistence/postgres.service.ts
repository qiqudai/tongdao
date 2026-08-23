import { Injectable, OnApplicationShutdown, ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { Pool, PoolClient, QueryResultRow } from 'pg';

import { ApplicationConfigService } from '../config/application-config';

export interface PostgresTransaction {
  query<Row extends QueryResultRow>(text: string, values?: unknown[]): Promise<readonly Row[]>;
}

export interface PostgresQueryStat {
  count: number;
  errorCount: number;
  fingerprint: string;
  maxMs: number;
  query: string;
  slowCount: number;
  totalMs: number;
}

function normalizedQuery(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, 2_000);
}

function queryFingerprint(query: string): string {
  return createHash('sha256').update(query).digest('hex').slice(0, 16);
}

@Injectable()
export class PostgresService implements OnApplicationShutdown {
  private readonly pool?: Pool;
  private poolShutdown?: Promise<void>;
  private readonly queryStatsEnabled = process.env.PERFORMANCE_QUERY_STATS === 'true';
  private readonly slowQueryThresholdMs = Number(process.env.PERFORMANCE_SLOW_QUERY_MS ?? 100);
  private readonly queryStats = new Map<string, PostgresQueryStat>();

  constructor(config: ApplicationConfigService) {
    if (config.value.databaseUrl) {
      this.pool = new Pool({
        connectionString: config.value.databaseUrl,
        max: 10,
      });
    }
  }

  isConfigured(): boolean {
    return this.pool !== undefined;
  }

  async query<Row extends QueryResultRow>(text: string, values: unknown[] = []): Promise<readonly Row[]> {
    if (!this.pool) {
      throw new ServiceUnavailableException({
        code: 'PERSISTENCE_NOT_CONFIGURED',
        message: 'PostgreSQL is not configured for this runtime.',
      });
    }

    const startedAt = performance.now();
    try {
      const result = await this.pool.query<Row>(text, values);
      this.recordQuery(text, performance.now() - startedAt, false);
      return result.rows;
    } catch (error) {
      this.recordQuery(text, performance.now() - startedAt, true);
      throw error;
    }
  }

  async transaction<Result>(work: (transaction: PostgresTransaction) => Promise<Result>): Promise<Result> {
    const client = await this.requirePoolClient();

    try {
      await this.runTimedQuery(client, 'BEGIN', []);
      const result = await work({
        query: <Row extends QueryResultRow>(text: string, values: unknown[] = []) => this.runTimedQuery<Row>(client, text, values),
      });
      await this.runTimedQuery(client, 'COMMIT', []);
      return result;
    } catch (error) {
      await this.runTimedQuery(client, 'ROLLBACK', []);
      throw error;
    } finally {
      client.release();
    }
  }

  resetQueryStats(): void {
    this.queryStats.clear();
  }

  getQueryStats(): readonly PostgresQueryStat[] {
    return [...this.queryStats.values()]
      .map((stat) => ({ ...stat }))
      .sort((left, right) => right.totalMs - left.totalMs);
  }

  private async runTimedQuery<Row extends QueryResultRow>(client: PoolClient, text: string, values: unknown[]): Promise<readonly Row[]> {
    const startedAt = performance.now();
    try {
      const result = await client.query<Row>(text, values);
      this.recordQuery(text, performance.now() - startedAt, false);
      return result.rows;
    } catch (error) {
      this.recordQuery(text, performance.now() - startedAt, true);
      throw error;
    }
  }

  private recordQuery(text: string, durationMs: number, failed: boolean): void {
    if (!this.queryStatsEnabled) return;

    const query = normalizedQuery(text);
    const fingerprint = queryFingerprint(query);
    const previous = this.queryStats.get(fingerprint);
    const current: PostgresQueryStat = previous ?? {
      count: 0,
      errorCount: 0,
      fingerprint,
      maxMs: 0,
      query,
      slowCount: 0,
      totalMs: 0,
    };
    current.count += 1;
    current.errorCount += failed ? 1 : 0;
    current.maxMs = Math.max(current.maxMs, durationMs);
    current.slowCount += durationMs >= this.slowQueryThresholdMs ? 1 : 0;
    current.totalMs += durationMs;
    this.queryStats.set(fingerprint, current);
  }

  private requirePoolClient(): Promise<PoolClient> {
    if (!this.pool) {
      throw new ServiceUnavailableException({
        code: 'PERSISTENCE_NOT_CONFIGURED',
        message: 'PostgreSQL is not configured for this runtime.',
      });
    }

    return this.pool.connect();
  }

  async onApplicationShutdown(): Promise<void> {
    if (!this.pool) return;
    this.poolShutdown ??= this.pool.end();
    await this.poolShutdown;
  }
}
