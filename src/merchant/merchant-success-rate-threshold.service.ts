import { Injectable } from '@nestjs/common';

import { ConsolePrincipal } from '../console-access/console-principal';
import { uuidv7 } from '../core/uuidv7';
import { PostgresService, PostgresTransaction } from '../persistence/postgres.service';

interface MerchantSuccessRateThresholdRow {
  critical_threshold_bps: number;
  good_threshold_bps: number;
  high_threshold_bps: number;
  low_threshold_bps: number;
  updated_at: Date;
  updated_by_user_id: number | null;
}

export type MerchantSuccessRateLevel =
  | 'critical'
  | 'good'
  | 'high'
  | 'low'
  | 'no_data'
  | 'normal';

export interface MerchantSuccessRateThresholds {
  criticalThresholdPercent: number;
  goodThresholdPercent: number;
  highThresholdPercent: number;
  lowThresholdPercent: number;
  updatedAt: string;
  updatedByUserId: string | null;
}

export interface MerchantSuccessRateThresholdUpdate {
  criticalThresholdPercent: number;
  goodThresholdPercent: number;
  highThresholdPercent: number;
  lowThresholdPercent: number;
}

function percentageToBps(value: number): number {
  return Math.round(value * 100);
}

function bpsToPercentage(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > 10_000) {
    throw new Error('Merchant success-rate threshold configuration is invalid.');
  }
  return value / 100;
}

@Injectable()
export class MerchantSuccessRateThresholdService {
  constructor(private readonly postgres: PostgresService) {}

  async read(): Promise<MerchantSuccessRateThresholds> {
    const rows = await this.postgres.query<MerchantSuccessRateThresholdRow>(`
      SELECT critical_threshold_bps, low_threshold_bps, good_threshold_bps, high_threshold_bps,
             updated_at, updated_by_user_id
      FROM merchant_success_rate_threshold_config
      WHERE singleton = true
    `);
    const row = rows[0];
    if (!row) throw new Error('Merchant success-rate threshold configuration is missing.');
    return this.toThresholds(row);
  }

  classify(
    successRate: null | number,
    thresholds: MerchantSuccessRateThresholds,
  ): MerchantSuccessRateLevel {
    if (successRate === null) return 'no_data';
    if (!Number.isFinite(successRate) || successRate < 0 || successRate > 1) {
      throw new Error('Merchant success rate is invalid.');
    }
    const percentage = successRate * 100;
    if (percentage < thresholds.criticalThresholdPercent) return 'critical';
    if (percentage < thresholds.lowThresholdPercent) return 'low';
    if (percentage < thresholds.goodThresholdPercent) return 'normal';
    if (percentage < thresholds.highThresholdPercent) return 'good';
    return 'high';
  }

  async update(
    principal: ConsolePrincipal,
    input: MerchantSuccessRateThresholdUpdate,
    context: { requestId: string; sourceIp?: string },
  ): Promise<MerchantSuccessRateThresholds> {
    const next = {
      criticalThresholdBps: percentageToBps(input.criticalThresholdPercent),
      lowThresholdBps: percentageToBps(input.lowThresholdPercent),
      goodThresholdBps: percentageToBps(input.goodThresholdPercent),
      highThresholdBps: percentageToBps(input.highThresholdPercent),
    };
    return this.postgres.transaction(async (transaction) => {
      const beforeRows = await transaction.query<MerchantSuccessRateThresholdRow>(`
        SELECT critical_threshold_bps, low_threshold_bps, good_threshold_bps, high_threshold_bps,
               updated_at, updated_by_user_id
        FROM merchant_success_rate_threshold_config
        WHERE singleton = true
        FOR UPDATE
      `);
      const before = beforeRows[0];
      if (!before) throw new Error('Merchant success-rate threshold configuration is missing.');
      const updatedRows = await transaction.query<MerchantSuccessRateThresholdRow>(`
        UPDATE merchant_success_rate_threshold_config
        SET critical_threshold_bps = $1::integer,
            low_threshold_bps = $2::integer,
            good_threshold_bps = $3::integer,
            high_threshold_bps = $4::integer,
            updated_by_user_id = $5::integer,
            updated_at = clock_timestamp()
        WHERE singleton = true
        RETURNING critical_threshold_bps, low_threshold_bps, good_threshold_bps, high_threshold_bps,
                  updated_at, updated_by_user_id
      `, [
        next.criticalThresholdBps,
        next.lowThresholdBps,
        next.goodThresholdBps,
        next.highThresholdBps,
        principal.userId,
      ]);
      const updated = updatedRows[0];
      if (!updated) throw new Error('Merchant success-rate threshold configuration update did not return a row.');
      await this.writeAudit(transaction, principal, context, before, updated);
      return this.toThresholds(updated);
    });
  }

  private toThresholds(row: MerchantSuccessRateThresholdRow): MerchantSuccessRateThresholds {
    return {
      criticalThresholdPercent: bpsToPercentage(row.critical_threshold_bps),
      lowThresholdPercent: bpsToPercentage(row.low_threshold_bps),
      goodThresholdPercent: bpsToPercentage(row.good_threshold_bps),
      highThresholdPercent: bpsToPercentage(row.high_threshold_bps),
      updatedAt: row.updated_at.toISOString(),
      updatedByUserId: row.updated_by_user_id === null ? null : String(row.updated_by_user_id),
    };
  }

  private async writeAudit(
    transaction: PostgresTransaction,
    principal: ConsolePrincipal,
    context: { requestId: string; sourceIp?: string },
    before: MerchantSuccessRateThresholdRow,
    after: MerchantSuccessRateThresholdRow,
  ): Promise<void> {
    await transaction.query(`
      INSERT INTO audit_event (
        id, request_id, actor_user_id, action, resource_type, resource_id,
        source_ip, before_summary, after_summary, occurred_at
      ) VALUES (
        $1::uuid, $2::uuid, $3::integer,
        'merchant.success_rate_threshold_config_updated',
        'merchant_success_rate_threshold_config', 'default',
        $4::inet, $5::jsonb, $6::jsonb, now()
      )
    `, [
      uuidv7(),
      context.requestId,
      principal.userId,
      context.sourceIp ?? null,
      JSON.stringify(this.toThresholds(before)),
      JSON.stringify(this.toThresholds(after)),
    ]);
  }
}
