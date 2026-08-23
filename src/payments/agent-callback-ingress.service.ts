import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { isIP } from 'node:net';

import { PostgresService } from '../persistence/postgres.service';
import { CollectionCallbackSettlementResult, PaymentCallbackSettlementService } from './payment-callback-settlement.service';

interface CallbackAcknowledgement {
  body: string;
  contentType: 'application/json' | 'text/plain';
  httpStatus: number;
}

interface CallbackEventProfile {
  amountFenField: string;
  currencyField: string;
  occurredAtField: string;
  orderIdField: string;
  paidValues: string[];
  providerEventIdField: string;
  providerTransactionIdField: string;
  statusField: string;
}

interface AgentCallbackProfile {
  acknowledgement: CallbackAcknowledgement;
  event: CallbackEventProfile;
}

interface TrustedConnectionRow {
  integration_profile: unknown;
}

export interface AgentCallbackAccepted {
  acknowledgement: CallbackAcknowledgement;
  result: CollectionCallbackSettlementResult;
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function asProfile(value: unknown): AgentCallbackProfile | undefined {
  const profile = asRecord(value);
  const callback = asRecord(profile?.callback);
  const event = asRecord(callback?.event);
  const acknowledgement = asRecord(callback?.acknowledgement);
  if (profile?.version !== 4
    || !event
    || !acknowledgement
    || !Array.isArray(event.paidValues)
    || !event.paidValues.every((item) => typeof item === 'string')) {
    return undefined;
  }
  const amountFenField = asString(event.amountFenField);
  const currencyField = asString(event.currencyField);
  const occurredAtField = asString(event.occurredAtField);
  const orderIdField = asString(event.orderIdField);
  const providerEventIdField = asString(event.providerEventIdField);
  const providerTransactionIdField = asString(event.providerTransactionIdField);
  const statusField = asString(event.statusField);
  const acknowledgementBody = acknowledgement.body;
  const acknowledgementContentType = acknowledgement.contentType;
  const acknowledgementHttpStatus = acknowledgement.httpStatus;
  if (!amountFenField || !currencyField || !occurredAtField || !orderIdField
    || !providerEventIdField || !providerTransactionIdField || !statusField
    || typeof acknowledgementBody !== 'string'
    || (acknowledgementContentType !== 'application/json' && acknowledgementContentType !== 'text/plain')
    || typeof acknowledgementHttpStatus !== 'number'
    || !Number.isInteger(acknowledgementHttpStatus)
    || acknowledgementHttpStatus < 200
    || acknowledgementHttpStatus > 299) {
    return undefined;
  }
  return {
    acknowledgement: {
      body: acknowledgementBody,
      contentType: acknowledgementContentType,
      httpStatus: acknowledgementHttpStatus,
    },
    event: {
      amountFenField,
      currencyField,
      occurredAtField,
      orderIdField,
      paidValues: event.paidValues,
      providerEventIdField,
      providerTransactionIdField,
      statusField,
    },
  };
}

function readCallbackField(body: Record<string, unknown>, field: string): unknown {
  const parts = field.split('.');
  if (parts[0] !== 'callback' || parts.length < 2) return undefined;
  let current: unknown = body;
  for (const part of parts.slice(1)) {
    const record = asRecord(current);
    if (!record || !Object.hasOwn(record, part)) return undefined;
    current = record[part];
  }
  return current;
}

function asPositiveSafeInteger(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0 ? value : undefined;
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return undefined;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function asDate(value: unknown): Date | undefined {
  const candidate = typeof value === 'number' || typeof value === 'string' ? new Date(value) : undefined;
  return candidate && !Number.isNaN(candidate.valueOf()) ? candidate : undefined;
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

@Injectable()
export class AgentCallbackIngressService {
  constructor(
    private readonly postgres: PostgresService,
    private readonly settlement: PaymentCallbackSettlementService,
  ) {}

  async accept(
    supplierConnectionVersionId: string,
    sourceIp: string,
    body: unknown,
  ): Promise<AgentCallbackAccepted> {
    const trusted = await this.loadTrustedConnection(supplierConnectionVersionId, sourceIp);
    const profile = asProfile(trusted.integration_profile);
    const callback = asRecord(body);
    if (!profile || !callback) {
      throw new BadRequestException({ code: 'CHANNEL_CALLBACK_PAYLOAD_INVALID' });
    }
    const input = this.parsePaidCallback(profile.event, callback);
    const result = await this.settlement.recordVerifiedPaidCallback({
      ...input,
      supplierConnectionVersionId,
      payloadSha256: createHash('sha256').update(canonicalJson(callback)).digest('hex'),
      sourceIp,
    });
    return { acknowledgement: profile.acknowledgement, result };
  }

  private async loadTrustedConnection(
    supplierConnectionVersionId: string,
    sourceIp: string,
  ): Promise<TrustedConnectionRow> {
    // Reject malformed public input before PostgreSQL casts it. This keeps an
    // untrusted route parameter from leaking a database validation error.
    if (!isUuid(supplierConnectionVersionId) || isIP(sourceIp) === 0) {
      throw new UnauthorizedException({ code: 'CHANNEL_CALLBACK_REJECTED' });
    }
    const rows = await this.postgres.query<TrustedConnectionRow>(`
      SELECT connection.integration_profile
      FROM supplier_connection_version AS connection
      INNER JOIN supplier ON supplier.id = connection.supplier_id
      WHERE connection.id = $1
        AND connection.status = 'published'
        AND supplier.status = 'active'
        AND $2::inet = ANY(connection.callback_source_ips)
    `, [supplierConnectionVersionId, sourceIp]);
    const row = rows[0];
    if (!row) throw new UnauthorizedException({ code: 'CHANNEL_CALLBACK_REJECTED' });
    return row;
  }

  private parsePaidCallback(
    profile: CallbackEventProfile,
    body: Record<string, unknown>,
  ): Omit<Parameters<PaymentCallbackSettlementService['recordVerifiedPaidCallback']>[0], 'payloadSha256' | 'supplierConnectionVersionId'> {
    const status = asString(readCallbackField(body, profile.statusField));
    const orderId = asString(readCallbackField(body, profile.orderIdField));
    const providerEventId = asString(readCallbackField(body, profile.providerEventIdField));
    const providerTransactionId = asString(readCallbackField(body, profile.providerTransactionIdField));
    const amountFen = asPositiveSafeInteger(readCallbackField(body, profile.amountFenField));
    const currency = asString(readCallbackField(body, profile.currencyField));
    const providerOccurredAt = asDate(readCallbackField(body, profile.occurredAtField));
    if (!status || !profile.paidValues.includes(status)
      || !orderId || !providerEventId || !providerTransactionId
      || amountFen === undefined || currency !== 'CNY' || !providerOccurredAt) {
      throw new BadRequestException({ code: 'CHANNEL_CALLBACK_PAYLOAD_INVALID' });
    }
    return { orderId, providerEventId, providerTransactionId, amountFen, currency, providerOccurredAt };
  }
}
