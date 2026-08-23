import { Injectable } from '@nestjs/common';

import { uuidv7 } from '../core/uuidv7';
import { PostgresService, PostgresTransaction } from '../persistence/postgres.service';

export type SupplierStatus = 'active' | 'suspended' | 'archived';
export type SupplierConnectionStatus = 'draft' | 'published' | 'rejected';

export interface SupplierRecord {
  id: string;
  supplierCode: string;
  displayName: string;
  status: SupplierStatus;
  createdAt: string;
  updatedAt: string;
}

export interface SupplierConnectionVersionRecord {
  id: string;
  supplierId: string;
  version: number;
  orderEndpoint: string;
  queryEndpoint: string;
  callbackSourceIps: string[];
  profileChecksum: string;
  status: SupplierConnectionStatus;
  createdByUserId: string;
  publishedByUserId: string | null;
  publishedAt: string | null;
  rejectedByUserId: string | null;
  rejectedAt: string | null;
  rejectionReason: string | null;
  createdAt: string;
}

interface SupplierRow {
  id: string;
  supplier_code: string;
  display_name: string;
  status: SupplierStatus;
  created_at: Date;
  updated_at: Date;
}

interface ConnectionRow {
  id: string;
  supplier_id: string;
  version: number;
  order_endpoint: string;
  query_endpoint: string;
  callback_source_ips: string[];
  profile_checksum: string;
  status: SupplierConnectionStatus;
  created_by_user_id: string;
  published_by_user_id: string | null;
  published_at: Date | null;
  rejected_by_user_id: string | null;
  rejected_at: Date | null;
  rejection_reason: string | null;
  created_at: Date;
}

export interface SupplierConnectionLock extends ConnectionRow {
  supplier_status: SupplierStatus;
}

function supplierFromRow(row: SupplierRow): SupplierRecord {
  return {
    id: row.id,
    supplierCode: row.supplier_code,
    displayName: row.display_name,
    status: row.status,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function connectionFromRow(row: ConnectionRow): SupplierConnectionVersionRecord {
  return {
    id: row.id,
    supplierId: row.supplier_id,
    version: row.version,
    orderEndpoint: row.order_endpoint,
    queryEndpoint: row.query_endpoint,
    callbackSourceIps: row.callback_source_ips,
    profileChecksum: row.profile_checksum,
    status: row.status,
    createdByUserId: row.created_by_user_id,
    publishedByUserId: row.published_by_user_id,
    publishedAt: row.published_at?.toISOString() ?? null,
    rejectedByUserId: row.rejected_by_user_id,
    rejectedAt: row.rejected_at?.toISOString() ?? null,
    rejectionReason: row.rejection_reason,
    createdAt: row.created_at.toISOString(),
  };
}

@Injectable()
export class ManageSupplierRepository {
  constructor(private readonly postgres: PostgresService) {}

  async listSuppliers(): Promise<readonly SupplierRecord[]> {
    const rows = await this.postgres.query<SupplierRow>(`
      SELECT id, supplier_code, display_name, status, created_at, updated_at
      FROM supplier
      ORDER BY supplier_code ASC
    `);
    return rows.map(supplierFromRow);
  }

  async listConnectionVersions(supplierId: string): Promise<readonly SupplierConnectionVersionRecord[]> {
    const rows = await this.postgres.query<ConnectionRow>(`
      SELECT id, supplier_id, version, order_endpoint, query_endpoint, callback_source_ips, profile_checksum, status,
        created_by_user_id, published_by_user_id, published_at, rejected_by_user_id,
        rejected_at, rejection_reason, created_at
      FROM supplier_connection_version
      WHERE supplier_id = $1
      ORDER BY version DESC
    `, [supplierId]);
    return rows.map(connectionFromRow);
  }

  async createSupplier(
    transaction: PostgresTransaction,
    input: { supplierCode: string; displayName: string },
  ): Promise<SupplierRecord> {
    const rows = await transaction.query<SupplierRow>(`
      INSERT INTO supplier (id, supplier_code, display_name, status)
      VALUES ($1, $2, $3, 'suspended')
      RETURNING id, supplier_code, display_name, status, created_at, updated_at
    `, [uuidv7(), input.supplierCode, input.displayName]);
    const row = rows[0];
    if (!row) throw new Error('Supplier insert returned no row.');
    return supplierFromRow(row);
  }

  async lockSupplier(transaction: PostgresTransaction, supplierId: string): Promise<SupplierRow | undefined> {
    const rows = await transaction.query<SupplierRow>(`
      SELECT id, supplier_code, display_name, status, created_at, updated_at
      FROM supplier WHERE id = $1 FOR UPDATE
    `, [supplierId]);
    return rows[0];
  }

  async createDraftConnectionVersion(
    transaction: PostgresTransaction,
    input: {
      supplierId: string;
      credentialRef: string;
      orderEndpoint: string;
      queryEndpoint: string;
      callbackSourceIps: readonly string[];
      integrationProfile: Record<string, unknown>;
      profileChecksum: string;
      createdByUserId: string;
    },
  ): Promise<SupplierConnectionVersionRecord> {
    const rows = await transaction.query<ConnectionRow>(`
      INSERT INTO supplier_connection_version (
        id, supplier_id, version, credential_ref, order_endpoint, query_endpoint,
        integration_profile, callback_source_ips, profile_checksum, status, created_by_user_id
      )
      SELECT $1, $2, COALESCE(MAX(version), 0) + 1, $3, $4, $5, $6::jsonb, $7::inet[], $8,
        'draft', $9
      FROM supplier_connection_version
      WHERE supplier_id = $2
      RETURNING id, supplier_id, version, order_endpoint, query_endpoint, callback_source_ips, profile_checksum, status,
        created_by_user_id, published_by_user_id, published_at, rejected_by_user_id,
        rejected_at, rejection_reason, created_at
    `, [
      uuidv7(), input.supplierId, input.credentialRef, input.orderEndpoint, input.queryEndpoint,
      JSON.stringify(input.integrationProfile), input.callbackSourceIps, input.profileChecksum, input.createdByUserId,
    ]);
    const row = rows[0];
    if (!row) throw new Error('Draft supplier connection version insert returned no row.');
    return connectionFromRow(row);
  }

  async lockConnectionVersion(
    transaction: PostgresTransaction,
    supplierId: string,
    version: number,
  ): Promise<SupplierConnectionLock | undefined> {
    const rows = await transaction.query<SupplierConnectionLock>(`
      SELECT connection.id, connection.supplier_id, connection.version, connection.order_endpoint,
        connection.query_endpoint, connection.callback_source_ips, connection.profile_checksum, connection.status,
        connection.created_by_user_id, connection.published_by_user_id, connection.published_at,
        connection.rejected_by_user_id, connection.rejected_at, connection.rejection_reason,
        connection.created_at, supplier.status AS supplier_status
      FROM supplier_connection_version AS connection
      INNER JOIN supplier ON supplier.id = connection.supplier_id
      WHERE connection.supplier_id = $1 AND connection.version = $2
      FOR UPDATE OF connection, supplier
    `, [supplierId, version]);
    return rows[0];
  }

  async activateConnectionVersion(
    transaction: PostgresTransaction,
    connectionId: string,
    actorUserId: string,
  ): Promise<SupplierConnectionVersionRecord> {
    const rows = await transaction.query<ConnectionRow>(`
      UPDATE supplier_connection_version
      SET status = 'published', published_by_user_id = $2, published_at = clock_timestamp()
      WHERE id = $1 AND status = 'draft'
      RETURNING id, supplier_id, version, order_endpoint, query_endpoint, callback_source_ips, profile_checksum, status,
        created_by_user_id, published_by_user_id, published_at, rejected_by_user_id,
        rejected_at, rejection_reason, created_at
    `, [connectionId, actorUserId]);
    const row = rows[0];
    if (!row) throw new Error('Supplier connection activation returned no row.');
    return connectionFromRow(row);
  }

  async activateSupplier(transaction: PostgresTransaction, supplierId: string): Promise<SupplierRecord> {
    const rows = await transaction.query<SupplierRow>(`
      UPDATE supplier
      SET status = 'active', updated_at = clock_timestamp()
      WHERE id = $1 AND status IN ('active', 'suspended')
      RETURNING id, supplier_code, display_name, status, created_at, updated_at
    `, [supplierId]);
    const row = rows[0];
    if (!row) throw new Error('Supplier activation returned no row.');
    return supplierFromRow(row);
  }

  async suspendSupplier(transaction: PostgresTransaction, supplierId: string): Promise<SupplierRecord | undefined> {
    const rows = await transaction.query<SupplierRow>(`
      UPDATE supplier
      SET status = 'suspended', updated_at = clock_timestamp()
      WHERE id = $1 AND status = 'active'
      RETURNING id, supplier_code, display_name, status, created_at, updated_at
    `, [supplierId]);
    return rows[0] ? supplierFromRow(rows[0]) : undefined;
  }

  async writeAudit(transaction: PostgresTransaction, audit: {
    requestId: string;
    actorUserId: string;
    action: string;
    resourceType: string;
    resourceId: string;
    sourceIp?: string;
    reason: string;
    beforeSummary?: Record<string, unknown>;
    afterSummary?: Record<string, unknown>;
  }): Promise<void> {
    await transaction.query(`
      INSERT INTO audit_event (
        id, request_id, actor_user_id, action, resource_type, resource_id, source_ip,
        reason, before_summary, after_summary, occurred_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7::inet, $8, $9::jsonb, $10::jsonb, now())
    `, [
      uuidv7(), audit.requestId, audit.actorUserId, audit.action, audit.resourceType, audit.resourceId,
      audit.sourceIp ?? null, audit.reason, JSON.stringify(audit.beforeSummary ?? null), JSON.stringify(audit.afterSummary ?? null),
    ]);
  }
}
