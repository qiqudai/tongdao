import { describe, expect, it, vi } from 'vitest';

import { HealthController } from '../src/health/health.controller';
import { PostgresService } from '../src/persistence/postgres.service';

describe('HealthController', () => {
  it('reports ready only after the authoritative order store accepts a query', async () => {
    const query = vi.fn().mockResolvedValue([]);
    const controller = new HealthController({ query } as unknown as PostgresService);

    await expect(controller.ready()).resolves.toEqual({ status: 'ok' });
    expect(query).toHaveBeenCalledWith('SELECT 1');
  });

  it('does not expose persistence failures through the readiness endpoint', async () => {
    const controller = new HealthController({
      query: vi.fn().mockRejectedValue(new Error('database connection refused')),
    } as unknown as PostgresService);

    await expect(controller.ready()).rejects.toMatchObject({
      response: { code: 'PERSISTENCE_NOT_READY' },
      status: 503,
    });
  });
});
