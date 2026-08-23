import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';

import { ConsolePrincipal } from '../console-access/console-principal';
import { PostgresService } from '../persistence/postgres.service';
import {
  ManageSupplierRepository,
  SupplierConnectionVersionRecord,
  SupplierRecord,
} from './manage-supplier.repository';

export interface SupplierManagementContext {
  requestId: string;
  sourceIp?: string;
  principal: ConsolePrincipal;
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
}

function profileChecksum(profile: Record<string, unknown>): string {
  return createHash('sha256').update(canonicalJson(profile)).digest('hex');
}

function connectionSummary(connection: SupplierConnectionVersionRecord): Record<string, unknown> {
  return {
    supplierId: connection.supplierId,
    version: connection.version,
    orderEndpoint: new URL(connection.orderEndpoint).origin,
    queryEndpoint: new URL(connection.queryEndpoint).origin,
    callbackSourceIps: connection.callbackSourceIps,
    profileChecksum: connection.profileChecksum,
    status: connection.status,
    createdByUserId: connection.createdByUserId,
    publishedByUserId: connection.publishedByUserId,
    rejectedByUserId: connection.rejectedByUserId,
  };
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === '23505';
}

@Injectable()
export class ManageSupplierService {
  constructor(
    private readonly postgres: PostgresService,
    private readonly repository: ManageSupplierRepository,
  ) {}

  listSuppliers(): Promise<readonly SupplierRecord[]> {
    return this.repository.listSuppliers();
  }

  async listConnectionVersions(supplierId: string): Promise<readonly SupplierConnectionVersionRecord[]> {
    return this.repository.listConnectionVersions(supplierId);
  }

  async createSupplier(input: { supplierCode: string; displayName: string; reason: string }, context: SupplierManagementContext): Promise<SupplierRecord> {
    try {
      return await this.postgres.transaction(async (transaction) => {
        const supplier = await this.repository.createSupplier(transaction, input);
        await this.repository.writeAudit(transaction, {
          requestId: context.requestId,
          actorUserId: context.principal.userId,
          action: 'supplier.created',
          resourceType: 'supplier',
          resourceId: supplier.id,
          sourceIp: context.sourceIp,
          reason: input.reason,
          afterSummary: { supplierCode: supplier.supplierCode, displayName: supplier.displayName, status: supplier.status },
        });
        return supplier;
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException({ code: 'SUPPLIER_CODE_ALREADY_EXISTS' });
      throw error;
    }
  }

  async createConnectionVersion(input: {
    supplierId: string;
    credentialRef: string;
    orderEndpoint: string;
    queryEndpoint: string;
    callbackSourceIps: readonly string[];
    integrationProfile: Record<string, unknown>;
    reason: string;
  }, context: SupplierManagementContext): Promise<SupplierConnectionVersionRecord> {
    return this.postgres.transaction(async (transaction) => {
      const supplier = await this.repository.lockSupplier(transaction, input.supplierId);
      if (!supplier) throw new NotFoundException({ code: 'SUPPLIER_NOT_FOUND' });
      if (supplier.status === 'archived') throw new ConflictException({ code: 'SUPPLIER_ARCHIVED' });
      const connection = await this.repository.createDraftConnectionVersion(transaction, {
        ...input,
        profileChecksum: profileChecksum(input.integrationProfile),
        createdByUserId: context.principal.userId,
      });
      await this.repository.writeAudit(transaction, {
        requestId: context.requestId,
        actorUserId: context.principal.userId,
        action: 'supplier_connection.drafted',
        resourceType: 'supplier_connection_version',
        resourceId: connection.id,
        sourceIp: context.sourceIp,
        reason: input.reason,
        afterSummary: connectionSummary(connection),
      });
      return connection;
    });
  }

  async activateConnectionVersion(
    supplierId: string,
    version: number,
    reason: string,
    context: SupplierManagementContext,
  ): Promise<SupplierConnectionVersionRecord> {
    return this.postgres.transaction(async (transaction) => {
      const connection = await this.repository.lockConnectionVersion(transaction, supplierId, version);
      if (!connection) throw new NotFoundException({ code: 'SUPPLIER_CONNECTION_VERSION_NOT_FOUND' });
      if (connection.status !== 'draft') throw new ConflictException({ code: 'SUPPLIER_CONNECTION_NOT_DRAFT' });
      if (connection.supplier_status === 'archived') throw new ConflictException({ code: 'SUPPLIER_ARCHIVED' });
      if (connection.callback_source_ips.length === 0) {
        throw new ConflictException({ code: 'SUPPLIER_CONNECTION_CALLBACK_IP_REQUIRED' });
      }
      const before = connectionSummary({
        id: connection.id,
        supplierId: connection.supplier_id,
        version: connection.version,
        orderEndpoint: connection.order_endpoint,
        queryEndpoint: connection.query_endpoint,
        callbackSourceIps: connection.callback_source_ips,
        profileChecksum: connection.profile_checksum,
        status: connection.status,
        createdByUserId: connection.created_by_user_id,
        publishedByUserId: connection.published_by_user_id,
        publishedAt: connection.published_at?.toISOString() ?? null,
        rejectedByUserId: connection.rejected_by_user_id,
        rejectedAt: connection.rejected_at?.toISOString() ?? null,
        rejectionReason: connection.rejection_reason,
        createdAt: connection.created_at.toISOString(),
      });
      const activated = await this.repository.activateConnectionVersion(
        transaction,
        connection.id,
        context.principal.userId,
      );
      const supplier = await this.repository.activateSupplier(transaction, supplierId);
      await this.repository.writeAudit(transaction, {
        requestId: context.requestId,
        actorUserId: context.principal.userId,
        action: 'supplier_connection.activated',
        resourceType: 'supplier_connection_version',
        resourceId: activated.id,
        sourceIp: context.sourceIp,
        reason,
        beforeSummary: before,
        afterSummary: { ...connectionSummary(activated), supplierStatus: supplier.status },
      });
      return activated;
    });
  }

  async suspendSupplier(
    supplierId: string,
    reason: string,
    context: SupplierManagementContext,
  ): Promise<SupplierRecord> {
    return this.postgres.transaction(async (transaction) => {
      const supplier = await this.repository.lockSupplier(transaction, supplierId);
      if (!supplier) throw new NotFoundException({ code: 'SUPPLIER_NOT_FOUND' });
      if (supplier.status !== 'active') throw new ConflictException({ code: 'SUPPLIER_NOT_ACTIVE' });
      const suspended = await this.repository.suspendSupplier(transaction, supplierId);
      if (!suspended) throw new Error('Supplier suspension returned no row.');
      await this.repository.writeAudit(transaction, {
        requestId: context.requestId,
        actorUserId: context.principal.userId,
        action: 'supplier.suspended',
        resourceType: 'supplier',
        resourceId: suspended.id,
        sourceIp: context.sourceIp,
        reason,
        beforeSummary: { status: supplier.status },
        afterSummary: { status: suspended.status },
      });
      return suspended;
    });
  }
}
