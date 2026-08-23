import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const workspaceRoot = process.cwd();

describe('cold archive order snapshot schema contract', () => {
  it('migrates every partner-beneficiary field written by the archive copy path', async () => {
    const [archiveWriter, partnerSnapshotMigration] = await Promise.all([
      readFile(join(workspaceRoot, 'src/task/cold-archive.service.ts'), 'utf8'),
      readFile(join(workspaceRoot, 'db/archive-migrations/006_channel_partner_cold_snapshot.sql'), 'utf8'),
    ]);

    expect(archiveWriter).toContain('channel_partner_id');
    expect(partnerSnapshotMigration).toContain('ADD COLUMN channel_partner_id INTEGER');
    expect(partnerSnapshotMigration).toContain('cold_payment_order_channel_partner_created_idx');
  });

  it('migrates every portal projection field written by the archive copy path in both cold stores', async () => {
    const [archiveWriter, sameDatabaseMigration, externalArchiveMigration] = await Promise.all([
      readFile(join(workspaceRoot, 'src/task/cold-archive.service.ts'), 'utf8'),
      readFile(join(workspaceRoot, 'db/migrations/078_cold_payment_order_portal_projection_snapshot.sql'), 'utf8'),
      readFile(join(workspaceRoot, 'db/archive-migrations/007_cold_payment_order_portal_projection_snapshot.sql'), 'utf8'),
    ]);

    for (const field of ['paid_at', 'notification_delivered_at', 'order_source', 'channel_code', 'channel_name']) {
      expect(archiveWriter).toContain(field);
      expect(sameDatabaseMigration).toContain(`ADD COLUMN ${field}`);
      expect(externalArchiveMigration).toContain(`ADD COLUMN ${field}`);
    }
    expect(sameDatabaseMigration).toContain('cold_data_payment_order_merchant_paid_idx');
    expect(externalArchiveMigration).toContain('cold_payment_order_merchant_paid_idx');
  });
});
