import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';

import { PostgresService } from '../persistence/postgres.service';
import { MerchantPrincipal } from './merchant-principal';

interface MerchantCredentialRow {
  merchant_id: string;
  app_id: string;
}

export function digestApiKey(apiKey: string): string {
  return createHash('sha256').update(apiKey).digest('hex');
}

@Injectable()
export class MerchantCredentialRepository {
  constructor(private readonly postgres: PostgresService) {}

  isConfigured(): boolean {
    return this.postgres.isConfigured();
  }

  async findPrincipalByApiKey(apiKey: string): Promise<MerchantPrincipal | undefined> {
    const rows = await this.postgres.query<MerchantCredentialRow>(`
      SELECT merchant.id AS merchant_id, merchant_app.id AS app_id
      FROM merchant_app
      INNER JOIN merchant ON merchant.id = merchant_app.merchant_id
      WHERE merchant_app.api_key_hash = $1
        AND merchant_app.status = 'active'
        AND merchant.status = 'active'
    `, [digestApiKey(apiKey)]);

    const row = rows[0];
    return row ? { merchantId: row.merchant_id, appId: row.app_id } : undefined;
  }

  async isSourceIpAllowed(appId: string, sourceIp: string | undefined): Promise<boolean> {
    const rows = await this.postgres.query<{ allowed: boolean; restricted: boolean }>(`
      SELECT
        EXISTS (
          SELECT 1
          FROM merchant_app_network_allowlist
          WHERE app_id = $1::uuid AND entry_kind = 'source_ip'
        ) AS restricted,
        EXISTS (
          SELECT 1
          FROM merchant_app_network_allowlist
          WHERE app_id = $1::uuid
            AND entry_kind = 'source_ip'
            AND source_ip = $2::inet
        ) AS allowed
    `, [appId, sourceIp ?? null]);
    const row = rows[0];
    return !row?.restricted || row.allowed;
  }

  async isCallbackTargetAllowed(appId: string, targetUrl: string): Promise<boolean> {
    const target = new URL(targetUrl);
    const hostname = target.hostname.toLowerCase();
    const port = target.port === '' ? 443 : Number(target.port);
    const rows = await this.postgres.query<{ allowed: boolean; restricted: boolean }>(`
      SELECT
        EXISTS (
          SELECT 1
          FROM merchant_app_network_allowlist
          WHERE app_id = $1::uuid AND entry_kind = 'callback_host_port'
        ) AS restricted,
        EXISTS (
          SELECT 1
          FROM merchant_app_network_allowlist
          WHERE app_id = $1::uuid
            AND entry_kind = 'callback_host_port'
            AND hostname = $2::varchar
            AND port = $3::integer
        ) AS allowed
    `, [appId, hostname, port]);
    const row = rows[0];
    return !row?.restricted || row.allowed;
  }
}
