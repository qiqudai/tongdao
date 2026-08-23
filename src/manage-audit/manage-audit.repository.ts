import { Injectable } from '@nestjs/common';

import { PostgresService } from '../persistence/postgres.service';

interface AuditEventRow {
  action: string;
  actor_display_name: string | null;
  actor_login_name: string | null;
  actor_user_id: number | null;
  after_summary: unknown;
  audit_sequence: string;
  before_summary: unknown;
  id: string;
  merchant_display_name: string | null;
  merchant_id: number | null;
  merchant_no: string | null;
  occurred_at: Date;
  reason: string | null;
  request_id: string;
  resource_id: string | null;
  resource_type: string;
  source_ip: string | null;
}

export interface AuditEventRecord {
  action: string;
  actorDisplayName: string | null;
  actorLoginName: string | null;
  actorUserId: string | null;
  afterSummary: unknown;
  auditSequence: string;
  beforeSummary: unknown;
  id: string;
  merchantDisplayName: string | null;
  merchantId: string | null;
  merchantNo: string | null;
  occurredAt: string;
  reason: string | null;
  requestId: string;
  resourceId: string | null;
  resourceType: string;
  sourceIp: string | null;
}

function auditEventFromRow(row: AuditEventRow): AuditEventRecord {
  return {
    action: row.action,
    actorDisplayName: row.actor_display_name,
    actorLoginName: row.actor_login_name,
    actorUserId: row.actor_user_id === null ? null : String(row.actor_user_id),
    afterSummary: row.after_summary,
    auditSequence: row.audit_sequence,
    beforeSummary: row.before_summary,
    id: row.id,
    merchantDisplayName: row.merchant_display_name,
    merchantId: row.merchant_id === null ? null : String(row.merchant_id),
    merchantNo: row.merchant_no,
    occurredAt: row.occurred_at.toISOString(),
    reason: row.reason,
    requestId: row.request_id,
    resourceId: row.resource_id,
    resourceType: row.resource_type,
    sourceIp: row.source_ip?.replace(/\/(?:32|128)$/, '') ?? null,
  };
}

@Injectable()
export class ManageAuditRepository {
  constructor(private readonly postgres: PostgresService) {}

  async list(input: {
    action?: string;
    afterSequence?: string;
    limit: number;
    merchantNo?: string;
    resourceType?: string;
  }): Promise<readonly AuditEventRecord[]> {
    const rows = await this.postgres.query<AuditEventRow>(`
      SELECT audit_event.id,
             audit_event.audit_sequence::text AS audit_sequence,
             audit_event.request_id::text AS request_id,
             audit_event.actor_user_id,
             actor.login_name AS actor_login_name,
             actor.display_name AS actor_display_name,
             audit_event.merchant_id,
             merchant.merchant_no,
             merchant.display_name AS merchant_display_name,
             audit_event.action,
             audit_event.resource_type,
             audit_event.resource_id,
             audit_event.source_ip::text AS source_ip,
             audit_event.reason,
             audit_event.before_summary,
             audit_event.after_summary,
             audit_event.occurred_at
      FROM audit_event
      LEFT JOIN console_user AS actor ON actor.id = audit_event.actor_user_id
      LEFT JOIN merchant ON merchant.id = audit_event.merchant_id
      WHERE ($1::text IS NULL OR audit_event.action = $1::text)
        AND ($2::text IS NULL OR audit_event.resource_type = $2::text)
        AND ($3::text IS NULL OR merchant.merchant_no = $3::text)
        AND ($4::bigint IS NULL OR audit_event.audit_sequence < $4::bigint)
      ORDER BY audit_event.audit_sequence DESC
      LIMIT $5::integer
    `, [
      input.action ?? null,
      input.resourceType ?? null,
      input.merchantNo ?? null,
      input.afterSequence ?? null,
      input.limit,
    ]);
    return rows.map(auditEventFromRow);
  }
}
