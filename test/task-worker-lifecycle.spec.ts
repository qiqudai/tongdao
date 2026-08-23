import { describe, expect, it, vi } from 'vitest';

import { AgentSettlementWorker } from '../src/task/agent-settlement.worker';
import { MerchantExportWorker } from '../src/merchant-export/merchant-export.worker';
import { MerchantNotificationWorker } from '../src/task/merchant-notification.worker';

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

describe('task worker shutdown', () => {
  it('waits for an active agent settlement batch before shutdown completes', async () => {
    const batch = deferred();
    const generateDueSettlements = vi.fn(() => batch.promise);
    const worker = new AgentSettlementWorker(
      { value: { merchantNotification: { workerEnabled: true } } } as never,
      { generateDueSettlements } as never,
    );

    worker.onModuleInit();
    expect(generateDueSettlements).toHaveBeenCalledTimes(1);
    const shutdown = worker.onModuleDestroy();
    let finished = false;
    void shutdown.then(() => { finished = true; });
    await Promise.resolve();
    expect(finished).toBe(false);

    batch.resolve();
    await shutdown;
    expect(finished).toBe(true);
  });

  it('waits for an active merchant notification batch before shutdown completes', async () => {
    const batch = deferred();
    const runDueBatch = vi.fn(() => batch.promise);
    const worker = new MerchantNotificationWorker(
      { value: { merchantNotification: { workerEnabled: true, pollIntervalMs: 60_000 } } } as never,
      { runDueBatch } as never,
    );

    worker.onModuleInit();
    expect(runDueBatch).toHaveBeenCalledTimes(1);
    const shutdown = worker.onModuleDestroy();
    let finished = false;
    void shutdown.then(() => { finished = true; });
    await Promise.resolve();
    expect(finished).toBe(false);

    batch.resolve();
    await shutdown;
    expect(finished).toBe(true);
  });

  it('waits for an active merchant export batch before shutdown completes', async () => {
    const batch = deferred();
    const cleanupExpiredFiles = vi.fn(async () => undefined);
    const processNextQueuedTask = vi.fn(() => batch.promise);
    const worker = new MerchantExportWorker(
      { value: { merchantExport: { workerEnabled: true, pollIntervalMs: 60_000 } } } as never,
      { cleanupExpiredFiles, processNextQueuedTask } as never,
    );

    worker.onModuleInit();
    await Promise.resolve();
    expect(processNextQueuedTask).toHaveBeenCalledTimes(1);
    const shutdown = worker.onModuleDestroy();
    let finished = false;
    void shutdown.then(() => { finished = true; });
    await Promise.resolve();
    expect(finished).toBe(false);

    batch.resolve();
    await shutdown;
    expect(finished).toBe(true);
  });
});
