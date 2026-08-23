import { ConflictException, ForbiddenException, GoneException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';

import { ConsolePrincipal } from '../console-access/console-principal';
import { uuidv7 } from '../core/uuidv7';
import { PostgresService, PostgresTransaction } from '../persistence/postgres.service';

export type MerchantExportType = 'finance_entries' | 'orders';

export type MerchantOrderExportFilters = {
  appId: string | null;
  channelCode: string | null;
  createdFrom: string | null;
  createdTo: string | null;
  isCrossDayNotification: boolean | null;
  merchantOrderNo: string | null;
  notificationStatus: string | null;
  orderSource: string | null;
  repairStatus: string | null;
  orderStatuses: readonly string[] | null;
  paidFrom: string | null;
  paidTo: string | null;
  platformOrderId: string | null;
  productCode: string | null;
};

export type MerchantFinanceExportFilters = {
  entryType: string | null;
  occurredFrom: string;
  occurredTo: string;
  orderNo: string | null;
  platformOrderId: string | null;
};

export type MerchantExportFilters = MerchantFinanceExportFilters | MerchantOrderExportFilters;
type MerchantExportState = 'cancelled' | 'completed' | 'failed' | 'processing' | 'queued' | 'revoked';

type MerchantExportTaskRow = {
  as_of: Date;
  cancelled_at: Date | null;
  column_version: string;
  completed_at: Date | null;
  created_at: Date;
  created_by_user_id: string;
  data_scope: 'live';
  deleted_at?: Date | null;
  export_type: MerchantExportType;
  failure_code: string | null;
  failure_message: string | null;
  file_expires_at?: Date | null;
  id: string;
  merchant_id: string;
  normalized_filters: MerchantExportFilters;
  revoked_at: Date | null;
  snapshot_hash: string;
  snapshot_row_count: string;
  started_at: Date | null;
  state: MerchantExportState;
};

type MerchantExportFileRow = MerchantExportTaskRow & {
  content: Buffer;
  content_length_bytes: string;
  content_sha256: string;
  content_type: string;
  expires_at: Date;
  filename: string;
};

type MerchantExportSnapshotRow = { row_data: Record<string, unknown> };

export type MerchantExportTask = {
  asOf: string;
  cancelledAt: string | null;
  columnVersion: string;
  completedAt: string | null;
  createdAt: string;
  dataScope: 'live';
  downloadAvailable: boolean;
  exportId: string;
  exportType: MerchantExportType;
  failure: null | { code: string; message: string };
  fileDeletedAt: string | null;
  fileExpiresAt: string | null;
  normalizedFilters: MerchantExportFilters;
  revokedAt: string | null;
  rowCount: number;
  snapshotHash: string;
  startedAt: string | null;
  state: MerchantExportState;
};

const activeTaskStates = new Set(['queued', 'processing']);
const formulaPrefix = /^[=+\-@]/;
const downloadTokenLifetimeMs = 5 * 60 * 1_000;
const exportFileRetentionMs = 24 * 60 * 60 * 1_000;

const statusLabels: Record<string, string> = {
  awaiting_payment: '等待付款',
  closed: '已关闭',
  created: '已创建',
  delivered: '已送达',
  expired: '已过期',
  failed: '已失败',
  inflight: '发送中',
  matched: '已匹配',
  not_queued: '未排队',
  paid: '已支付',
  pending: '待处理',
  routing: '路由中',
  stopped: '已停止',
  unknown: '待核实',
};

const financeEntryLabels: Record<string, string> = {
  collection_credit: '收款入账',
  collection_refund_debit: '收款退款扣减',
  manual_credit: '人工加款',
  manual_debit: '人工扣款',
  withdrawal_release_credit: '提现冻结释放',
  withdrawal_reserve_debit: '提现冻结',
};

function asSafeCount(value: string, field: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error(`Database returned an unsafe ${field}.`);
  return parsed;
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === '23505';
}

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => [key, canonicalValue(item)]));
  }
  return value;
}

function snapshotHash(input: { asOf: string; columnVersion: string; dataScope: 'live'; exportType: MerchantExportType; filters: MerchantExportFilters }): string {
  return createHash('sha256')
    .update(JSON.stringify(canonicalValue(input)))
    .digest('hex');
}

function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function formatFen(value: unknown, field: string): string {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw new Error(`Export snapshot contains invalid ${field}.`);
  const sign = value < 0 ? '-' : '';
  const absolute = Math.abs(value);
  return `${sign}¥${Math.trunc(absolute / 100)}.${String(absolute % 100).padStart(2, '0')}`;
}

function formatRate(value: unknown): string {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('Export snapshot contains invalid merchant rate.');
  return `${(value / 100).toFixed(2)}%`;
}

function formatDuration(value: unknown): string {
  if (value === null) return '-';
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw new Error('Export snapshot contains invalid payment duration.');
  const sign = value < 0 ? '-' : '';
  const absolute = Math.abs(value);
  return `${sign}${Math.floor(absolute / 60)}分${absolute % 60}秒`;
}

function formatShanghai(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Export snapshot contains invalid timestamp.');
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) throw new Error('Export snapshot contains invalid timestamp.');
  const parts = new Intl.DateTimeFormat('en-CA', {
    day: '2-digit',
    hour: '2-digit',
    hour12: false,
    minute: '2-digit',
    month: '2-digit',
    second: '2-digit',
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value;
  const year = part('year');
  const month = part('month');
  const day = part('day');
  const hour = part('hour');
  const minute = part('minute');
  const second = part('second');
  if (!year || !month || !day || !hour || !minute || !second) throw new Error('Unable to format export timestamp.');
  return `${year}-${month}-${day} ${hour}:${minute}:${second}`;
}

function textValue(value: unknown): string {
  if (value === null || value === undefined) return '-';
  if (typeof value === 'boolean') return value ? '是' : '否';
  return String(value);
}

function csvCell(value: unknown): string {
  const plain = value === null || value === undefined ? '' : String(value);
  const protectedValue = formulaPrefix.test(plain) ? `'${plain}` : plain;
  return `"${protectedValue.replaceAll('"', '""')}"`;
}

function csvLine(values: readonly unknown[]): string {
  return values.map(csvCell).join(',');
}

function taskFromRow(row: MerchantExportTaskRow): MerchantExportTask {
  const rowCount = asSafeCount(row.snapshot_row_count, 'merchant export row count');
  const fileExpiresAt = row.file_expires_at;
  const fileActive = row.state === 'completed'
    && row.deleted_at === null
    && fileExpiresAt !== undefined
    && fileExpiresAt !== null
    && fileExpiresAt > new Date();
  return {
    asOf: row.as_of.toISOString(),
    cancelledAt: row.cancelled_at?.toISOString() ?? null,
    columnVersion: row.column_version,
    completedAt: row.completed_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
    dataScope: row.data_scope,
    downloadAvailable: fileActive,
    exportId: row.id,
    exportType: row.export_type,
    failure: row.failure_code && row.failure_message ? { code: row.failure_code, message: row.failure_message } : null,
    fileDeletedAt: row.deleted_at?.toISOString() ?? null,
    fileExpiresAt: fileExpiresAt?.toISOString() ?? null,
    normalizedFilters: row.normalized_filters,
    revokedAt: row.revoked_at?.toISOString() ?? null,
    rowCount,
    snapshotHash: row.snapshot_hash,
    startedAt: row.started_at?.toISOString() ?? null,
    state: row.state,
  };
}

function hasPermission(principal: ConsolePrincipal, permission: string): boolean {
  return principal.permissionCodes.includes(permission);
}

@Injectable()
export class MerchantExportService {
  constructor(private readonly postgres: PostgresService) {}

  async createForMerchant(input: {
    filters: MerchantExportFilters;
    principal: ConsolePrincipal;
    requestId: string;
    sourceIp?: string;
    type: MerchantExportType;
  }): Promise<MerchantExportTask> {
    const merchantId = this.requireMerchantPrincipal(input.principal);
    this.requireDataReadPermission(input.principal, input.type);
    const asOf = new Date();
    const columnVersion = input.type === 'orders' ? 'merchant-orders-v1' : 'merchant-finance-entries-v1';
    const normalizedFilters = canonicalValue(input.filters) as MerchantExportFilters;
    const hash = snapshotHash({
      asOf: asOf.toISOString(),
      columnVersion,
      dataScope: 'live',
      exportType: input.type,
      filters: normalizedFilters,
    });

    try {
      return await this.postgres.transaction(async (transaction) => {
        await transaction.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
        const taskId = uuidv7();
        await transaction.query(`
          INSERT INTO merchant_export_task (
            id, merchant_id, created_by_user_id, export_type, state, data_scope, column_version,
            normalized_filters, as_of, snapshot_hash
          ) VALUES ($1, $2::integer, $3::integer, $4, 'capturing', 'live', $5, $6::jsonb, $7, $8)
        `, [
          taskId,
          merchantId,
          input.principal.userId,
          input.type,
          columnVersion,
          JSON.stringify(normalizedFilters),
          asOf,
          hash,
        ]);
        if (input.type === 'orders') {
          await this.captureOrders(transaction, taskId, merchantId, asOf, normalizedFilters as MerchantOrderExportFilters);
        } else {
          await this.captureFinanceEntries(transaction, taskId, merchantId, asOf, normalizedFilters as MerchantFinanceExportFilters);
        }
        const counts = await transaction.query<{ count: string }>(`
          SELECT COUNT(*)::text AS count FROM merchant_export_task_row WHERE task_id = $1
        `, [taskId]);
        const rowCount = asSafeCount(counts[0]?.count ?? '0', 'merchant export snapshot row count');
        const updated = await transaction.query<MerchantExportTaskRow>(`
          UPDATE merchant_export_task
          SET snapshot_row_count = $2, state = 'queued'
          WHERE id = $1 AND state = 'capturing'
          RETURNING id, merchant_id, created_by_user_id, export_type, state, data_scope, column_version,
            normalized_filters, as_of, snapshot_hash, snapshot_row_count, failure_code, failure_message,
            created_at, started_at, completed_at, cancelled_at, revoked_at
        `, [taskId, rowCount]);
        const task = updated[0];
        if (!task) throw new Error('Merchant export task capture state was lost.');
        await this.writeAudit(transaction, {
          action: 'merchant_export.created',
          actorUserId: input.principal.userId,
          afterSummary: {
            columnVersion,
            dataScope: 'live',
            exportType: input.type,
            normalizedFilters,
            rowCount,
            snapshotHash: hash,
          },
          merchantId,
          requestId: input.requestId,
          resourceId: taskId,
          sourceIp: input.sourceIp,
        });
        return taskFromRow(task);
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException({ code: 'MERCHANT_EXPORT_ACTIVE_TASK_EXISTS' });
      }
      throw error;
    }
  }

  async listForMerchant(principal: ConsolePrincipal, limit: number): Promise<readonly MerchantExportTask[]> {
    const merchantId = this.requireMerchantPrincipal(principal);
    const rows = await this.postgres.query<MerchantExportTaskRow>(`
      SELECT task.id, task.merchant_id, task.created_by_user_id, task.export_type, task.state, task.data_scope,
             task.column_version, task.normalized_filters, task.as_of, task.snapshot_hash, task.snapshot_row_count,
             task.failure_code, task.failure_message, task.created_at, task.started_at, task.completed_at,
             task.cancelled_at, task.revoked_at, file.deleted_at, file.expires_at AS file_expires_at
      FROM merchant_export_task AS task
      LEFT JOIN merchant_export_file AS file ON file.task_id = task.id
      WHERE task.merchant_id = $1::integer AND task.created_by_user_id = $2::integer
      ORDER BY task.created_at DESC, task.id DESC
      LIMIT $3::integer
    `, [merchantId, principal.userId, limit]);
    return rows.map(taskFromRow);
  }

  async listForPlatform(principal: ConsolePrincipal, input: { limit: number; merchantId?: string }): Promise<readonly MerchantExportTask[]> {
    this.requirePlatformAuditPrincipal(principal);
    const rows = await this.postgres.query<MerchantExportTaskRow>(`
      SELECT task.id, task.merchant_id, task.created_by_user_id, task.export_type, task.state, task.data_scope,
             task.column_version, task.normalized_filters, task.as_of, task.snapshot_hash, task.snapshot_row_count,
             task.failure_code, task.failure_message, task.created_at, task.started_at, task.completed_at,
             task.cancelled_at, task.revoked_at, file.deleted_at, file.expires_at AS file_expires_at
      FROM merchant_export_task AS task
      LEFT JOIN merchant_export_file AS file ON file.task_id = task.id
      WHERE ($1::integer IS NULL OR task.merchant_id = $1::integer)
      ORDER BY task.created_at DESC, task.id DESC
      LIMIT $2::integer
    `, [input.merchantId ?? null, input.limit]);
    return rows.map(taskFromRow);
  }

  async cancelForMerchant(input: { exportId: string; principal: ConsolePrincipal; requestId: string; sourceIp?: string }) {
    const merchantId = this.requireMerchantPrincipal(input.principal);
    return this.postgres.transaction(async (transaction) => {
      const task = await this.lockTask(transaction, input.exportId);
      this.requireMerchantTaskOwner(input.principal, merchantId, task);
      if (task.state === 'cancelled') return { exportId: task.id, idempotentReplay: true, state: task.state };
      if (!activeTaskStates.has(task.state)) {
        throw new ConflictException({ code: 'MERCHANT_EXPORT_CANCELLATION_STATE_INVALID' });
      }
      const rows = await transaction.query<MerchantExportTaskRow>(`
        UPDATE merchant_export_task
        SET state = 'cancelled', cancelled_at = now()
        WHERE id = $1 AND state IN ('queued', 'processing')
        RETURNING id, merchant_id, created_by_user_id, export_type, state, data_scope, column_version,
          normalized_filters, as_of, snapshot_hash, snapshot_row_count, failure_code, failure_message,
          created_at, started_at, completed_at, cancelled_at, revoked_at
      `, [task.id]);
      const cancelled = rows[0];
      if (!cancelled) throw new ConflictException({ code: 'MERCHANT_EXPORT_CANCELLATION_STATE_INVALID' });
      await this.writeAudit(transaction, {
        action: 'merchant_export.cancelled',
        actorUserId: input.principal.userId,
        afterSummary: { exportType: cancelled.export_type, snapshotHash: cancelled.snapshot_hash, state: cancelled.state },
        merchantId,
        requestId: input.requestId,
        resourceId: cancelled.id,
        sourceIp: input.sourceIp,
      });
      return { exportId: cancelled.id, idempotentReplay: false, state: cancelled.state };
    });
  }

  async revokeForPlatform(input: { exportId: string; principal: ConsolePrincipal; reason: string; requestId: string; sourceIp?: string }) {
    this.requirePlatformAuditPrincipal(input.principal);
    return this.postgres.transaction(async (transaction) => {
      const task = await this.lockTask(transaction, input.exportId);
      if (task.state === 'revoked') return { exportId: task.id, idempotentReplay: true, state: task.state };
      if (task.state !== 'completed') throw new ConflictException({ code: 'MERCHANT_EXPORT_REVOCATION_STATE_INVALID' });
      const rows = await transaction.query<MerchantExportTaskRow>(`
        UPDATE merchant_export_task
        SET state = 'revoked', revoked_at = now()
        WHERE id = $1 AND state = 'completed'
        RETURNING id, merchant_id, created_by_user_id, export_type, state, data_scope, column_version,
          normalized_filters, as_of, snapshot_hash, snapshot_row_count, failure_code, failure_message,
          created_at, started_at, completed_at, cancelled_at, revoked_at
      `, [task.id]);
      const revoked = rows[0];
      if (!revoked) throw new ConflictException({ code: 'MERCHANT_EXPORT_REVOCATION_STATE_INVALID' });
      const files = await transaction.query<{ task_id: string; content_sha256: string }>(`
        UPDATE merchant_export_file SET deleted_at = now()
        WHERE task_id = $1 AND deleted_at IS NULL
        RETURNING task_id, content_sha256
      `, [task.id]);
      await this.revokeUnusedTokens(transaction, task.id);
      await this.writeAudit(transaction, {
        action: 'merchant_export.revoked',
        actorUserId: input.principal.userId,
        afterSummary: { snapshotHash: revoked.snapshot_hash, state: revoked.state },
        merchantId: revoked.merchant_id,
        reason: input.reason,
        requestId: input.requestId,
        resourceId: revoked.id,
        sourceIp: input.sourceIp,
      });
      if (files[0]) {
        await this.writeAudit(transaction, {
          action: 'merchant_export.file_deleted',
          actorUserId: input.principal.userId,
          afterSummary: { contentSha256: files[0].content_sha256, deletionReason: 'revoked' },
          merchantId: revoked.merchant_id,
          reason: input.reason,
          requestId: input.requestId,
          resourceId: revoked.id,
          sourceIp: input.sourceIp,
        });
      }
      return { exportId: revoked.id, idempotentReplay: false, state: revoked.state };
    });
  }

  async issueDownloadToken(input: { exportId: string; principal: ConsolePrincipal; requestId: string; sourceIp?: string; scope: 'merchant' | 'platform' }) {
    return this.postgres.transaction(async (transaction) => {
      const task = await this.lockTask(transaction, input.exportId);
      this.requireDownloadAccess(input.principal, task, input.scope);
      const file = await this.requireActiveFile(transaction, task.id);
      const token = randomBytes(32).toString('base64url');
      const now = new Date();
      const expiresAt = new Date(Math.min(now.getTime() + downloadTokenLifetimeMs, file.expires_at.getTime()));
      await transaction.query(`
        UPDATE merchant_export_download_token
        SET revoked_at = now()
        WHERE task_id = $1 AND issued_to_user_id = $2::integer AND issued_to_session_id = $3::uuid
          AND used_at IS NULL AND revoked_at IS NULL
      `, [task.id, input.principal.userId, input.principal.sessionId]);
      await transaction.query(`
        INSERT INTO merchant_export_download_token (
          id, task_id, issued_to_user_id, issued_to_session_id, token_hash, expires_at
        ) VALUES ($1, $2, $3::integer, $4::uuid, $5, $6)
      `, [uuidv7(), task.id, input.principal.userId, input.principal.sessionId, tokenHash(token), expiresAt]);
      await this.writeAudit(transaction, {
        action: 'merchant_export.download_token_issued',
        actorUserId: input.principal.userId,
        afterSummary: { expiresAt: expiresAt.toISOString(), snapshotHash: task.snapshot_hash },
        merchantId: task.merchant_id,
        requestId: input.requestId,
        resourceId: task.id,
        sourceIp: input.sourceIp,
      });
      return { expiresAt: expiresAt.toISOString(), token };
    });
  }

  async download(input: { exportId: string; principal: ConsolePrincipal; requestId: string; sourceIp?: string; scope: 'merchant' | 'platform'; token: string }) {
    return this.postgres.transaction(async (transaction) => {
      const task = await this.lockTask(transaction, input.exportId);
      this.requireDownloadAccess(input.principal, task, input.scope);
      const file = await this.requireActiveFile(transaction, task.id);
      const tokens = await transaction.query<{ id: string }>(`
        SELECT id
        FROM merchant_export_download_token
        WHERE task_id = $1 AND issued_to_user_id = $2::integer AND issued_to_session_id = $3::uuid
          AND token_hash = $4 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > now()
        FOR UPDATE
      `, [task.id, input.principal.userId, input.principal.sessionId, tokenHash(input.token)]);
      const downloadToken = tokens[0];
      if (!downloadToken) throw new GoneException({ code: 'MERCHANT_EXPORT_DOWNLOAD_TOKEN_INVALID_OR_EXPIRED' });
      const used = await transaction.query<{ id: string }>(`
        UPDATE merchant_export_download_token SET used_at = now()
        WHERE id = $1 AND used_at IS NULL AND revoked_at IS NULL
        RETURNING id
      `, [downloadToken.id]);
      if (!used[0]) throw new GoneException({ code: 'MERCHANT_EXPORT_DOWNLOAD_TOKEN_INVALID_OR_EXPIRED' });
      await this.writeAudit(transaction, {
        action: 'merchant_export.downloaded',
        actorUserId: input.principal.userId,
        afterSummary: {
          contentLengthBytes: asSafeCount(file.content_length_bytes, 'merchant export file size'),
          contentSha256: file.content_sha256,
          snapshotHash: task.snapshot_hash,
        },
        merchantId: task.merchant_id,
        requestId: input.requestId,
        resourceId: task.id,
        sourceIp: input.sourceIp,
      });
      return {
        content: file.content,
        contentType: file.content_type,
        filename: file.filename,
      };
    });
  }

  /** Called only by the task runtime; leases are implemented with SKIP LOCKED. */
  async processNextQueuedTask(): Promise<boolean> {
    const task = await this.claimNextTask();
    if (!task) return false;
    try {
      const generatedAt = new Date();
      const content = await this.buildCsv(task, generatedAt);
      await this.completeTask(task, content, generatedAt);
    } catch {
      await this.failTask(task);
    }
    return true;
  }

  async cleanupExpiredFiles(now = new Date()): Promise<number> {
    return this.postgres.transaction(async (transaction) => {
      const files = await transaction.query<{ content_sha256: string; merchant_id: string; task_id: string }>(`
        UPDATE merchant_export_file AS file
        SET deleted_at = $1
        FROM merchant_export_task AS task
        WHERE task.id = file.task_id AND file.deleted_at IS NULL AND file.expires_at <= $1
        RETURNING file.task_id, file.content_sha256, task.merchant_id
      `, [now]);
      for (const file of files) {
        await this.revokeUnusedTokens(transaction, file.task_id);
        await this.writeAudit(transaction, {
          action: 'merchant_export.file_deleted',
          afterSummary: { contentSha256: file.content_sha256, deletionReason: 'retention_expired' },
          merchantId: file.merchant_id,
          requestId: uuidv7(),
          resourceId: file.task_id,
        });
      }
      return files.length;
    });
  }

  private async captureOrders(
    transaction: PostgresTransaction,
    taskId: string,
    merchantId: string,
    asOf: Date,
    filters: MerchantOrderExportFilters,
  ): Promise<void> {
    await transaction.query(`
      WITH source AS (
        SELECT payment_order.id, payment_order.created_at,
               COALESCE(payment_order.paid_at, paid_event.paid_at) AS paid_at,
               payment_order.updated_at, merchant_app.app_id, payment_order.merchant_order_no,
               payment_order.product_code, payment_order.channel_code, payment_order.channel_name,
               payment_order.order_source, payment_order.amount_fen, payment_order.currency,
               payment_order.order_status, payment_order.notification_status,
               payment_order.notification_delivered_at, payment_order.reconciliation_status,
               payment_order.repair_status,
               payment_order.merchant_rate_bps, payment_order.merchant_fee_fen,
               (COALESCE(payment_order.paid_at, paid_event.paid_at) IS NOT NULL
                 AND payment_order.notification_delivered_at IS NOT NULL
                 AND (COALESCE(payment_order.paid_at, paid_event.paid_at) AT TIME ZONE 'Asia/Shanghai')::date
                   <> (payment_order.notification_delivered_at AT TIME ZONE 'Asia/Shanghai')::date
               ) AS is_cross_day_notification
        FROM payment_order
        INNER JOIN payment_order_registry
          ON payment_order_registry.order_id = payment_order.id
         AND payment_order_registry.merchant_id = $2::integer
         AND payment_order_registry.storage_tier = 'live'
        INNER JOIN merchant_app ON merchant_app.id = payment_order.app_id
         AND merchant_app.merchant_id = $2::integer
        LEFT JOIN LATERAL (
          SELECT order_event.occurred_at AS paid_at
          FROM order_event
          WHERE order_event.order_id = payment_order.id AND order_event.to_status = 'paid'
          ORDER BY order_event.occurred_at ASC, order_event.id ASC
          LIMIT 1
        ) AS paid_event ON true
        WHERE payment_order.merchant_id = $2::integer
          AND payment_order.created_at <= $3::timestamptz
          AND ($4::timestamptz IS NULL OR payment_order.created_at >= $4)
          AND ($5::timestamptz IS NULL OR payment_order.created_at < $5)
          AND ($6::timestamptz IS NULL OR COALESCE(payment_order.paid_at, paid_event.paid_at) >= $6)
          AND ($7::timestamptz IS NULL OR COALESCE(payment_order.paid_at, paid_event.paid_at) < $7)
          AND ($8::varchar[] IS NULL OR payment_order.order_status = ANY($8))
          AND ($9::varchar IS NULL OR payment_order.notification_status = $9)
          AND ($10::varchar IS NULL OR merchant_app.app_id = $10)
          AND ($11::varchar IS NULL OR payment_order.product_code = $11)
          AND ($12::varchar IS NULL OR payment_order.channel_code = $12)
          AND ($13::varchar IS NULL OR payment_order.order_source = $13)
          AND ($14::varchar IS NULL OR payment_order.repair_status = $14)
          AND ($15::boolean IS NULL OR (
            COALESCE(payment_order.paid_at, paid_event.paid_at) IS NOT NULL
            AND payment_order.notification_delivered_at IS NOT NULL
            AND (COALESCE(payment_order.paid_at, paid_event.paid_at) AT TIME ZONE 'Asia/Shanghai')::date
              <> (payment_order.notification_delivered_at AT TIME ZONE 'Asia/Shanghai')::date
          ) = $15)
          AND (($16::varchar IS NULL AND $17::uuid IS NULL)
            OR payment_order.merchant_order_no = $16 OR payment_order.id = $17)
      )
      INSERT INTO merchant_export_task_row (task_id, row_index, row_data)
      SELECT $1::uuid, ROW_NUMBER() OVER (ORDER BY source.created_at DESC, source.id DESC),
        jsonb_build_object(
          'amountFen', source.amount_fen,
          'appId', source.app_id,
          'channelCode', source.channel_code,
          'channelName', source.channel_name,
          'createdAt', source.created_at,
          'currency', source.currency,
          'isCrossDayNotification', source.is_cross_day_notification,
          'merchantFeeFen', source.merchant_fee_fen,
          'merchantOrderNo', source.merchant_order_no,
          'merchantRateBps', source.merchant_rate_bps,
          'notificationStatus', source.notification_status,
          'orderSource', source.order_source,
          'orderStatus', source.order_status,
          'repairStatus', source.repair_status,
          'paidAt', source.paid_at,
          'paymentDurationSeconds', CASE WHEN source.paid_at IS NULL THEN NULL
            ELSE FLOOR(EXTRACT(EPOCH FROM (source.paid_at - source.created_at)))::integer END,
          'platformOrderId', source.id,
          'productCode', source.product_code,
          'reconciliationStatus', source.reconciliation_status
        )
      FROM source
    `, [
      taskId,
      merchantId,
      asOf,
      filters.createdFrom,
      filters.createdTo,
      filters.paidFrom,
      filters.paidTo,
      filters.orderStatuses,
      filters.notificationStatus,
      filters.appId,
      filters.productCode,
      filters.channelCode,
      filters.orderSource,
      filters.repairStatus,
      filters.isCrossDayNotification,
      filters.merchantOrderNo,
      filters.platformOrderId,
    ]);
  }

  private async captureFinanceEntries(
    transaction: PostgresTransaction,
    taskId: string,
    merchantId: string,
    asOf: Date,
    filters: MerchantFinanceExportFilters,
  ): Promise<void> {
    await transaction.query(`
      WITH source AS (
        SELECT merchant_finance_entry.id AS entry_id, merchant_finance_entry.entry_type,
               merchant_finance_entry.signed_amount_fen, merchant_finance_entry.balance_before_fen,
               merchant_finance_entry.balance_after_fen, merchant_finance_entry.reference_type,
               merchant_finance_entry.reference_id, merchant_finance_entry.reference_no,
               merchant_finance_entry.description, merchant_finance_entry.occurred_at,
               COALESCE(payment_order.merchant_order_no, refund_order.merchant_order_no) AS merchant_order_no,
               COALESCE(payment_order.id, refund_order.id) AS platform_order_id
        FROM merchant_finance_entry
        LEFT JOIN payment_order
          ON merchant_finance_entry.reference_type = 'payment_order'
         AND merchant_finance_entry.reference_id = payment_order.id
         AND payment_order.merchant_id = merchant_finance_entry.merchant_id
        LEFT JOIN collection_refund_record
          ON merchant_finance_entry.reference_type = 'collection_refund'
         AND merchant_finance_entry.reference_id = collection_refund_record.id
         AND collection_refund_record.merchant_id = merchant_finance_entry.merchant_id
        LEFT JOIN payment_order AS refund_order
          ON refund_order.id = collection_refund_record.order_id
         AND refund_order.merchant_id = merchant_finance_entry.merchant_id
        WHERE merchant_finance_entry.merchant_id = $2::integer
          AND merchant_finance_entry.occurred_at <= $3::timestamptz
          AND merchant_finance_entry.occurred_at >= $4::timestamptz
          AND merchant_finance_entry.occurred_at < $5::timestamptz
          AND ($6::varchar IS NULL OR merchant_finance_entry.entry_type = $6)
          AND ($7::varchar IS NULL
            OR payment_order.merchant_order_no = $7
            OR refund_order.merchant_order_no = $7
            OR merchant_finance_entry.reference_no = $7)
          AND ($8::uuid IS NULL OR payment_order.id = $8 OR refund_order.id = $8)
      )
      INSERT INTO merchant_export_task_row (task_id, row_index, row_data)
      SELECT $1::uuid, ROW_NUMBER() OVER (ORDER BY source.occurred_at DESC, source.entry_id DESC),
        jsonb_build_object(
          'balanceAfterFen', source.balance_after_fen,
          'balanceBeforeFen', source.balance_before_fen,
          'description', source.description,
          'entryId', source.entry_id,
          'entryType', source.entry_type,
          'merchantOrderNo', source.merchant_order_no,
          'occurredAt', source.occurred_at,
          'platformOrderId', source.platform_order_id,
          'referenceId', source.reference_id,
          'referenceNo', source.reference_no,
          'referenceType', source.reference_type,
          'signedAmountFen', source.signed_amount_fen
        )
      FROM source
    `, [
      taskId,
      merchantId,
      asOf,
      filters.occurredFrom,
      filters.occurredTo,
      filters.entryType,
      filters.orderNo,
      filters.platformOrderId,
    ]);
  }

  private async claimNextTask(): Promise<MerchantExportTaskRow | undefined> {
    return this.postgres.transaction(async (transaction) => {
      const candidates = await transaction.query<{ id: string }>(`
        SELECT id FROM merchant_export_task
        WHERE state = 'queued'
        ORDER BY created_at ASC, id ASC
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      `);
      const candidate = candidates[0];
      if (!candidate) return undefined;
      const rows = await transaction.query<MerchantExportTaskRow>(`
        UPDATE merchant_export_task SET state = 'processing', started_at = now()
        WHERE id = $1 AND state = 'queued'
        RETURNING id, merchant_id, created_by_user_id, export_type, state, data_scope, column_version,
          normalized_filters, as_of, snapshot_hash, snapshot_row_count, failure_code, failure_message,
          created_at, started_at, completed_at, cancelled_at, revoked_at
      `, [candidate.id]);
      const task = rows[0];
      if (!task) return undefined;
      await this.writeAudit(transaction, {
        action: 'merchant_export.processing',
        afterSummary: { snapshotHash: task.snapshot_hash, state: task.state },
        merchantId: task.merchant_id,
        requestId: task.id,
        resourceId: task.id,
      });
      return task;
    });
  }

  private async buildCsv(task: MerchantExportTaskRow, generatedAt: Date): Promise<Buffer> {
    const rows = await this.postgres.query<MerchantExportSnapshotRow>(`
      SELECT row_data FROM merchant_export_task_row
      WHERE task_id = $1 ORDER BY row_index ASC
    `, [task.id]);
    const metadata = [
      ['导出元数据', '值'],
      ['导出类型', task.export_type === 'orders' ? '支付订单' : '资金变动记录'],
      ['数据范围', task.data_scope],
      ['快照时间（UTC）', task.as_of.toISOString()],
      ['展示时区', 'Asia/Shanghai'],
      ['筛选摘要', JSON.stringify(canonicalValue(task.normalized_filters))],
      ['快照哈希', task.snapshot_hash],
      ['生成时间（UTC）', generatedAt.toISOString()],
      [],
    ].map(csvLine);
    const body = task.export_type === 'orders'
      ? this.orderCsvLines(rows)
      : this.financeCsvLines(rows);
    return Buffer.from(`\uFEFF${[...metadata, ...body].join('\r\n')}\r\n`, 'utf8');
  }

  private orderCsvLines(rows: readonly MerchantExportSnapshotRow[]): readonly string[] {
    const header = csvLine([
      '创建时间（UTC+8）', '支付时间（UTC+8）', '支付耗时', '平台订单号', '商户订单号', '产品',
      '通道', '来源', '金额', '订单状态', '通知/对账', '费率', '手续费',
    ]);
    return [header, ...rows.map(({ row_data: row }) => csvLine([
      formatShanghai(row.createdAt),
      row.paidAt === null ? '-' : formatShanghai(row.paidAt),
      formatDuration(row.paymentDurationSeconds),
      textValue(row.platformOrderId),
      textValue(row.merchantOrderNo),
      textValue(row.productCode),
      row.channelName ?? row.channelCode ?? '未知通道',
      textValue(row.orderSource),
      formatFen(row.amountFen, 'order amount'),
      statusLabels[textValue(row.orderStatus)] ?? textValue(row.orderStatus),
      `${statusLabels[textValue(row.notificationStatus)] ?? textValue(row.notificationStatus)} / ${statusLabels[textValue(row.reconciliationStatus)] ?? textValue(row.reconciliationStatus)}${row.isCrossDayNotification === true ? ' / 隔日' : ''}`,
      formatRate(row.merchantRateBps),
      formatFen(row.merchantFeeFen, 'merchant fee'),
    ]))];
  }

  private financeCsvLines(rows: readonly MerchantExportSnapshotRow[]): readonly string[] {
    const header = csvLine([
      '流水类型', '商户 / 平台订单号', '变动前余额', '调整金额', '更新后余额',
      '资金发生时间（UTC+8）', '备注', '关联对象',
    ]);
    return [header, ...rows.map(({ row_data: row }) => csvLine([
      financeEntryLabels[textValue(row.entryType)] ?? textValue(row.entryType),
      row.merchantOrderNo || row.platformOrderId ? `${textValue(row.merchantOrderNo)}\n${textValue(row.platformOrderId)}` : '-',
      formatFen(row.balanceBeforeFen, 'balance before'),
      `${typeof row.signedAmountFen === 'number' && row.signedAmountFen > 0 ? '+' : ''}${formatFen(row.signedAmountFen, 'signed amount')}`,
      formatFen(row.balanceAfterFen, 'balance after'),
      formatShanghai(row.occurredAt),
      textValue(row.description),
      `${textValue(row.referenceType)} / ${textValue(row.referenceNo ?? row.referenceId)}`,
    ]))];
  }

  private async completeTask(task: MerchantExportTaskRow, content: Buffer, generatedAt: Date): Promise<void> {
    await this.postgres.transaction(async (transaction) => {
      const locked = await this.lockTask(transaction, task.id);
      if (locked.state === 'cancelled') return;
      if (locked.state !== 'processing') return;
      const sha256 = createHash('sha256').update(content).digest('hex');
      const filename = `${task.export_type}-${task.id}.csv`;
      const expiresAt = new Date(generatedAt.getTime() + exportFileRetentionMs);
      await transaction.query(`
        INSERT INTO merchant_export_file (
          task_id, content, content_sha256, content_length_bytes, content_type, filename, created_at, expires_at
        ) VALUES ($1, $2, $3, $4, 'text/csv; charset=utf-8', $5, $6, $7)
      `, [task.id, content, sha256, content.length, filename, generatedAt, expiresAt]);
      const rows = await transaction.query<MerchantExportTaskRow>(`
        UPDATE merchant_export_task SET state = 'completed', completed_at = $2
        WHERE id = $1 AND state = 'processing'
        RETURNING id, merchant_id, created_by_user_id, export_type, state, data_scope, column_version,
          normalized_filters, as_of, snapshot_hash, snapshot_row_count, failure_code, failure_message,
          created_at, started_at, completed_at, cancelled_at, revoked_at
      `, [task.id, generatedAt]);
      const completed = rows[0];
      if (!completed) throw new Error('Merchant export task completion state was lost.');
      await this.writeAudit(transaction, {
        action: 'merchant_export.completed',
        afterSummary: {
          contentLengthBytes: content.length,
          contentSha256: sha256,
          expiresAt: expiresAt.toISOString(),
          rowCount: asSafeCount(completed.snapshot_row_count, 'merchant export row count'),
          snapshotHash: completed.snapshot_hash,
        },
        merchantId: completed.merchant_id,
        requestId: completed.id,
        resourceId: completed.id,
      });
    });
  }

  private async failTask(task: MerchantExportTaskRow): Promise<void> {
    await this.postgres.transaction(async (transaction) => {
      const locked = await this.lockTask(transaction, task.id);
      if (locked.state !== 'processing') return;
      const rows = await transaction.query<MerchantExportTaskRow>(`
        UPDATE merchant_export_task
        SET state = 'failed', failed_at = now(), failure_code = 'MERCHANT_EXPORT_GENERATION_FAILED',
            failure_message = '导出文件生成失败，未生成部分文件；请重新创建导出任务。'
        WHERE id = $1 AND state = 'processing'
        RETURNING id, merchant_id, created_by_user_id, export_type, state, data_scope, column_version,
          normalized_filters, as_of, snapshot_hash, snapshot_row_count, failure_code, failure_message,
          created_at, started_at, completed_at, cancelled_at, revoked_at
      `, [task.id]);
      const failed = rows[0];
      if (!failed) return;
      await this.writeAudit(transaction, {
        action: 'merchant_export.failed',
        afterSummary: { failureCode: failed.failure_code, snapshotHash: failed.snapshot_hash },
        merchantId: failed.merchant_id,
        reason: failed.failure_message ?? undefined,
        requestId: failed.id,
        resourceId: failed.id,
      });
    });
  }

  private async lockTask(transaction: PostgresTransaction, exportId: string): Promise<MerchantExportTaskRow> {
    const rows = await transaction.query<MerchantExportTaskRow>(`
      SELECT task.id, task.merchant_id, task.created_by_user_id, task.export_type, task.state, task.data_scope,
             task.column_version, task.normalized_filters, task.as_of, task.snapshot_hash, task.snapshot_row_count,
             task.failure_code, task.failure_message, task.created_at, task.started_at, task.completed_at,
             task.cancelled_at, task.revoked_at
      FROM merchant_export_task AS task WHERE task.id = $1 FOR UPDATE
    `, [exportId]);
    const task = rows[0];
    if (!task) throw new NotFoundException({ code: 'MERCHANT_EXPORT_NOT_FOUND' });
    return task;
  }

  private async requireActiveFile(transaction: PostgresTransaction, taskId: string): Promise<MerchantExportFileRow> {
    const rows = await transaction.query<MerchantExportFileRow>(`
      SELECT task.id, task.merchant_id, task.created_by_user_id, task.export_type, task.state, task.data_scope,
             task.column_version, task.normalized_filters, task.as_of, task.snapshot_hash, task.snapshot_row_count,
             task.failure_code, task.failure_message, task.created_at, task.started_at, task.completed_at,
             task.cancelled_at, task.revoked_at, file.content, file.content_sha256, file.content_length_bytes,
             file.content_type, file.filename, file.expires_at, file.deleted_at
      FROM merchant_export_task AS task
      INNER JOIN merchant_export_file AS file ON file.task_id = task.id
      WHERE task.id = $1 AND task.state = 'completed'
      FOR UPDATE OF task, file
    `, [taskId]);
    const file = rows[0];
    if (!file) throw new ConflictException({ code: 'MERCHANT_EXPORT_FILE_NOT_READY' });
    if (file.deleted_at !== null || file.expires_at <= new Date()) {
      throw new GoneException({ code: 'MERCHANT_EXPORT_FILE_EXPIRED_OR_REVOKED' });
    }
    return file;
  }

  private requireMerchantPrincipal(principal: ConsolePrincipal): string {
    if (principal.subjectType !== 'merchant' || !principal.merchantId) {
      throw new ForbiddenException({ code: 'MERCHANT_SCOPE_REQUIRED' });
    }
    return principal.merchantId;
  }

  private requireDataReadPermission(principal: ConsolePrincipal, type: MerchantExportType): void {
    const permission = type === 'orders' ? 'merchant:order:read' : 'merchant:finance:read';
    if (!hasPermission(principal, permission)) throw new ForbiddenException({ code: 'CONSOLE_PERMISSION_DENIED' });
  }

  private requireMerchantTaskOwner(principal: ConsolePrincipal, merchantId: string, task: MerchantExportTaskRow): void {
    if (String(task.merchant_id) !== merchantId || String(task.created_by_user_id) !== principal.userId) {
      throw new NotFoundException({ code: 'MERCHANT_EXPORT_NOT_FOUND' });
    }
  }

  private requirePlatformAuditPrincipal(principal: ConsolePrincipal): void {
    if (principal.subjectType !== 'platform' || !hasPermission(principal, 'audit:read')) {
      throw new ForbiddenException({ code: 'CONSOLE_PERMISSION_DENIED' });
    }
  }

  private requireDownloadAccess(principal: ConsolePrincipal, task: MerchantExportTaskRow, scope: 'merchant' | 'platform'): void {
    if (scope === 'merchant') {
      const merchantId = this.requireMerchantPrincipal(principal);
      this.requireMerchantTaskOwner(principal, merchantId, task);
      return;
    }
    this.requirePlatformAuditPrincipal(principal);
  }

  private async revokeUnusedTokens(transaction: PostgresTransaction, taskId: string): Promise<void> {
    await transaction.query(`
      UPDATE merchant_export_download_token
      SET revoked_at = now()
      WHERE task_id = $1 AND used_at IS NULL AND revoked_at IS NULL
    `, [taskId]);
  }

  private async writeAudit(transaction: PostgresTransaction, input: {
    action: string;
    actorUserId?: string;
    afterSummary: Record<string, unknown>;
    merchantId: string;
    reason?: string;
    requestId: string;
    resourceId: string;
    sourceIp?: string;
  }): Promise<void> {
    await transaction.query(`
      INSERT INTO audit_event (
        id, request_id, actor_user_id, merchant_id, action, resource_type, resource_id,
        source_ip, reason, after_summary, occurred_at
      ) VALUES ($1, $2::uuid, $3::integer, $4::integer, $5, 'merchant_export_task', $6::text,
        $7::inet, $8, $9::jsonb, now())
    `, [
      uuidv7(),
      input.requestId,
      input.actorUserId ?? null,
      input.merchantId,
      input.action,
      input.resourceId,
      input.sourceIp ?? null,
      input.reason ?? null,
      JSON.stringify(input.afterSummary),
    ]);
  }
}
