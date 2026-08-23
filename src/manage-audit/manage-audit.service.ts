import { Injectable } from '@nestjs/common';

import { uuidv7 } from '../core/uuidv7';
import { PostgresService } from '../persistence/postgres.service';
import { AuditEventRecord, ManageAuditRepository } from './manage-audit.repository';

const sensitiveSummaryKey = /account|api.?key|authorization|callback|ciphertext|credential|digest|endpoint|fingerprint|key|password|secret|signing|token|vault/i;
const maximumSummaryDepth = 6;
const maximumSummaryItems = 32;
const maximumSummaryStringLength = 500;

function sanitizeAuditSummary(value: unknown, depth = 0): unknown {
  if (value === null || typeof value === 'boolean' || typeof value === 'number') return value;
  if (typeof value === 'string') return value.slice(0, maximumSummaryStringLength);
  if (depth >= maximumSummaryDepth) return '[truncated]';
  if (Array.isArray(value)) {
    return value.slice(0, maximumSummaryItems).map((item) => sanitizeAuditSummary(item, depth + 1));
  }
  if (typeof value !== 'object') return '[unsupported]';

  const record: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>).slice(0, maximumSummaryItems)) {
    record[key] = sensitiveSummaryKey.test(key) ? '[redacted]' : sanitizeAuditSummary(item, depth + 1);
  }
  return record;
}

function safeAuditEvent(event: AuditEventRecord): AuditEventRecord {
  return {
    ...event,
    afterSummary: event.afterSummary === null ? null : sanitizeAuditSummary(event.afterSummary),
    beforeSummary: event.beforeSummary === null ? null : sanitizeAuditSummary(event.beforeSummary),
  };
}

@Injectable()
export class ManageAuditService {
  constructor(
    private readonly postgres: PostgresService,
    private readonly manageAuditRepository: ManageAuditRepository,
  ) {}

  async list(input: {
    action?: string;
    actorUserId: string;
    afterSequence?: string;
    limit: number;
    merchantNo?: string;
    requestId: string;
    resourceType?: string;
    sourceIp?: string;
  }): Promise<readonly AuditEventRecord[]> {
    const records = await this.manageAuditRepository.list(input);
    await this.postgres.query(`
      INSERT INTO audit_event (
        id, request_id, actor_user_id, action, resource_type, source_ip, after_summary, occurred_at
      ) VALUES (
        $1, $2, $3, 'audit.events_listed', 'audit_event', $4::inet,
        jsonb_build_object(
          'action', $5::text,
          'merchantNo', $6::text,
          'resourceType', $7::text,
          'returnedCount', $8::integer
        ), now()
      )
    `, [
      uuidv7(),
      input.requestId,
      input.actorUserId,
      input.sourceIp ?? null,
      input.action ?? null,
      input.merchantNo ?? null,
      input.resourceType ?? null,
      records.length,
    ]);
    return records.map(safeAuditEvent);
  }
}
