import { Injectable } from '@nestjs/common';

import { ApplicationConfigService } from '../config/application-config';
import { ConsolePrincipal } from '../console-access/console-principal';
import { uuidv7 } from '../core/uuidv7';
import { PostgresService, PostgresTransaction } from '../persistence/postgres.service';

interface MerchantIntegrationEndpointConfigRow {
  public_base_url: string | null;
  updated_at: Date;
  updated_by_user_id: number | null;
}

export interface MerchantIntegrationEndpoints {
  balanceUrl: string;
  documentationUrl: string;
  paymentUrl: string;
  publicBaseUrl: string;
  queryUrl: string;
  updatedAt: string;
  updatedByUserId: string | null;
  usesRuntimeDefault: boolean;
}

function formatRuntimeHost(host: string): string {
  return host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
}

export function normalizeMerchantPublicBaseUrl(value: string): string {
  const url = new URL(value);
  if (
    url.protocol !== 'https:'
    || url.username
    || url.password
    || url.pathname !== '/'
    || url.search
    || url.hash
  ) {
    throw new Error('Merchant public base URL must be an HTTPS origin without a path, query, fragment, or credentials.');
  }
  return url.origin;
}

@Injectable()
export class MerchantIntegrationEndpointService {
  constructor(
    private readonly config: ApplicationConfigService,
    private readonly postgres: PostgresService,
  ) {}

  async read(): Promise<MerchantIntegrationEndpoints> {
    const rows = await this.postgres.query<MerchantIntegrationEndpointConfigRow>(`
      SELECT public_base_url, updated_at, updated_by_user_id
      FROM merchant_integration_endpoint_config
      WHERE singleton = true
    `);
    const row = rows[0];
    if (!row) throw new Error('Merchant integration endpoint configuration is missing.');
    return this.toEndpoints(row);
  }

  async update(
    principal: ConsolePrincipal,
    publicBaseUrl: string,
    context: { requestId: string; sourceIp?: string },
  ): Promise<MerchantIntegrationEndpoints> {
    const normalizedBaseUrl = normalizeMerchantPublicBaseUrl(publicBaseUrl);
    return this.postgres.transaction(async (transaction) => {
      const beforeRows = await transaction.query<MerchantIntegrationEndpointConfigRow>(`
        SELECT public_base_url, updated_at, updated_by_user_id
        FROM merchant_integration_endpoint_config
        WHERE singleton = true
        FOR UPDATE
      `);
      const before = beforeRows[0];
      if (!before) throw new Error('Merchant integration endpoint configuration is missing.');
      const updatedRows = await transaction.query<MerchantIntegrationEndpointConfigRow>(`
        UPDATE merchant_integration_endpoint_config
        SET public_base_url = $1,
            updated_by_user_id = $2::integer,
            updated_at = clock_timestamp()
        WHERE singleton = true
        RETURNING public_base_url, updated_at, updated_by_user_id
      `, [normalizedBaseUrl, principal.userId]);
      const updated = updatedRows[0];
      if (!updated) throw new Error('Merchant integration endpoint configuration update did not return a row.');
      await this.writeAudit(transaction, principal, context, before, updated);
      return this.toEndpoints(updated);
    });
  }

  private runtimeDefaultBaseUrl(): string {
    const { host, port } = this.config.value;
    return `https://${formatRuntimeHost(host)}${port === 443 ? '' : `:${port}`}`;
  }

  private toEndpoints(row: MerchantIntegrationEndpointConfigRow): MerchantIntegrationEndpoints {
    const usesRuntimeDefault = row.public_base_url === null;
    const publicBaseUrl = row.public_base_url === null
      ? this.runtimeDefaultBaseUrl()
      : normalizeMerchantPublicBaseUrl(row.public_base_url);
    return {
      paymentUrl: `${publicBaseUrl}/merchant/pay`,
      queryUrl: `${publicBaseUrl}/merchant/query`,
      balanceUrl: `${publicBaseUrl}/merchant/balance`,
      documentationUrl: `${publicBaseUrl}/docs/index.html`,
      publicBaseUrl,
      updatedAt: row.updated_at.toISOString(),
      updatedByUserId: row.updated_by_user_id === null ? null : String(row.updated_by_user_id),
      usesRuntimeDefault,
    };
  }

  private async writeAudit(
    transaction: PostgresTransaction,
    principal: ConsolePrincipal,
    context: { requestId: string; sourceIp?: string },
    before: MerchantIntegrationEndpointConfigRow,
    after: MerchantIntegrationEndpointConfigRow,
  ): Promise<void> {
    await transaction.query(`
      INSERT INTO audit_event (
        id, request_id, actor_user_id, action, resource_type, resource_id,
        source_ip, before_summary, after_summary, occurred_at
      ) VALUES (
        $1::uuid, $2::uuid, $3::integer,
        'merchant.integration_endpoint_config_updated',
        'merchant_integration_endpoint_config', 'default',
        $4::inet, $5::jsonb, $6::jsonb, now()
      )
    `, [
      uuidv7(),
      context.requestId,
      principal.userId,
      context.sourceIp ?? null,
      JSON.stringify({ publicBaseUrl: this.toEndpoints(before).publicBaseUrl }),
      JSON.stringify({ publicBaseUrl: this.toEndpoints(after).publicBaseUrl }),
    ]);
  }
}
