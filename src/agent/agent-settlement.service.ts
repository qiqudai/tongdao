import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { ConsolePrincipal } from '../console-access/console-principal';
import { uuidv7 } from '../core/uuidv7';
import { PostgresService, PostgresTransaction } from '../persistence/postgres.service';

type AgentSettlementState = 'pending_confirmation' | 'confirmed';

export interface AgentSettlementRequestContext {
  requestId: string;
  sourceIp?: string;
  principal: ConsolePrincipal;
}

export interface AgentSettlementPolicy {
  minimumSettlementFen: number;
  updatedAt: string;
  updatedByUserId: string | null;
}

export interface AgentSettlementItem {
  agentDisplayName: string;
  agentId: string;
  agentNo: string;
  amountFen: string;
  businessDate: string;
  confirmedAt: string | null;
  confirmedByUserId: string | null;
  createdAt: string;
  currency: 'CNY';
  earningEntryCount: number;
  generatedAt: string;
  id: string;
  minimumSettlementFen: string;
  periodEndedAt: string;
  periodStartedAt: string;
  state: AgentSettlementState;
}

interface PolicyRow {
  minimum_settlement_fen: string;
  updated_at: Date;
  updated_by_user_id: number | null;
}

interface SettlementRow {
  id: string;
  agent_id: number;
  agent_no: string;
  agent_display_name: string;
  business_date: string;
  period_started_at: Date;
  period_ended_at: Date;
  amount_fen: string;
  earning_entry_count: number;
  minimum_settlement_fen: string;
  currency: 'CNY';
  state: AgentSettlementState;
  generated_at: Date;
  confirmed_at: Date | null;
  confirmed_by_user_id: number | null;
  created_at: Date;
}

interface UnsettledEarningRow {
  id: string;
  agent_id: number;
  amount_fen: string;
  occurred_at: Date;
}

function safeFen(value: string, field: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error(`Database returned an unsafe ${field}.`);
  return parsed;
}

function policyFromRow(row: PolicyRow): AgentSettlementPolicy {
  return {
    minimumSettlementFen: safeFen(row.minimum_settlement_fen, 'agent settlement minimum'),
    updatedAt: row.updated_at.toISOString(),
    updatedByUserId: row.updated_by_user_id === null ? null : String(row.updated_by_user_id),
  };
}

function settlementFromRow(row: SettlementRow): AgentSettlementItem {
  return {
    agentDisplayName: row.agent_display_name,
    agentId: String(row.agent_id),
    agentNo: row.agent_no,
    amountFen: row.amount_fen,
    businessDate: row.business_date,
    confirmedAt: row.confirmed_at?.toISOString() ?? null,
    confirmedByUserId: row.confirmed_by_user_id === null ? null : String(row.confirmed_by_user_id),
    createdAt: row.created_at.toISOString(),
    currency: row.currency,
    earningEntryCount: row.earning_entry_count,
    generatedAt: row.generated_at.toISOString(),
    id: row.id,
    minimumSettlementFen: row.minimum_settlement_fen,
    periodEndedAt: row.period_ended_at.toISOString(),
    periodStartedAt: row.period_started_at.toISOString(),
    state: row.state,
  };
}

function shanghaiStartOfDay(now: Date): { businessDate: string; start: Date } {
  const parts = new Intl.DateTimeFormat('en-US', {
    day: '2-digit',
    month: '2-digit',
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
  }).formatToParts(now);
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value;
  const year = Number(value('year'));
  const month = Number(value('month'));
  const day = Number(value('day'));
  if (![year, month, day].every(Number.isInteger)) throw new Error('Unable to determine the Asia/Shanghai business date.');
  return {
    businessDate: `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    start: new Date(Date.UTC(year, month - 1, day) - 8 * 60 * 60 * 1_000),
  };
}

function previousShanghaiBusinessDate(currentStart: Date): string {
  return shanghaiStartOfDay(new Date(currentStart.getTime() - 1)).businessDate;
}

@Injectable()
export class AgentSettlementService {
  constructor(private readonly postgres: PostgresService) {}

  async policy(): Promise<AgentSettlementPolicy> {
    const rows = await this.postgres.query<PolicyRow>(`
      SELECT minimum_settlement_fen, updated_at, updated_by_user_id
      FROM agent_settlement_policy
      WHERE singleton = true
    `);
    const row = rows[0];
    if (!row) throw new Error('Agent settlement policy is missing.');
    return policyFromRow(row);
  }

  async updatePolicy(minimumSettlementFen: number, context: AgentSettlementRequestContext): Promise<AgentSettlementPolicy> {
    return this.postgres.transaction(async (transaction) => {
      const beforeRows = await transaction.query<PolicyRow>(`
        SELECT minimum_settlement_fen, updated_at, updated_by_user_id
        FROM agent_settlement_policy
        WHERE singleton = true
        FOR UPDATE
      `);
      const before = beforeRows[0];
      if (!before) throw new Error('Agent settlement policy is missing.');
      const updatedRows = await transaction.query<PolicyRow>(`
        UPDATE agent_settlement_policy
        SET minimum_settlement_fen = $1, updated_by_user_id = $2, updated_at = clock_timestamp()
        WHERE singleton = true
        RETURNING minimum_settlement_fen, updated_at, updated_by_user_id
      `, [minimumSettlementFen, context.principal.userId]);
      const updated = updatedRows[0];
      if (!updated) throw new Error('Agent settlement policy update returned no row.');
      await this.writeAudit(transaction, context, {
        action: 'agent_settlement_policy.updated',
        resourceId: 'default',
        resourceType: 'agent_settlement_policy',
        beforeSummary: { minimumSettlementFen: safeFen(before.minimum_settlement_fen, 'agent settlement minimum') },
        afterSummary: { minimumSettlementFen },
        reason: 'Updated agent daily settlement minimum.',
      });
      return policyFromRow(updated);
    });
  }

  async listForPlatform(input: {
    agentNo?: string;
    businessDate?: string;
    limit: number;
    state?: AgentSettlementState;
  }): Promise<readonly AgentSettlementItem[]> {
    const rows = await this.postgres.query<SettlementRow>(`
      SELECT settlement.id, settlement.agent_id, agent.agent_no, agent.display_name AS agent_display_name,
             settlement.business_date::text AS business_date, settlement.period_started_at,
             settlement.period_ended_at, settlement.amount_fen, settlement.earning_entry_count,
             settlement.minimum_settlement_fen, settlement.currency, settlement.state,
             settlement.generated_at, settlement.confirmed_at, settlement.confirmed_by_user_id,
             settlement.created_at
      FROM agent_daily_settlement AS settlement
      INNER JOIN agent ON agent.id = settlement.agent_id
      WHERE ($1::varchar IS NULL OR agent.agent_no = $1)
        AND ($2::date IS NULL OR settlement.business_date = $2::date)
        AND ($3::varchar IS NULL OR settlement.state = $3)
      ORDER BY settlement.business_date DESC, settlement.generated_at DESC, settlement.id DESC
      LIMIT $4
    `, [input.agentNo ?? null, input.businessDate ?? null, input.state ?? null, input.limit]);
    return rows.map(settlementFromRow);
  }

  async listForAgent(principal: ConsolePrincipal, limit: number): Promise<readonly AgentSettlementItem[]> {
    const agentId = this.requireAgent(principal);
    const rows = await this.postgres.query<SettlementRow>(`
      SELECT settlement.id, settlement.agent_id, agent.agent_no, agent.display_name AS agent_display_name,
             settlement.business_date::text AS business_date, settlement.period_started_at,
             settlement.period_ended_at, settlement.amount_fen, settlement.earning_entry_count,
             settlement.minimum_settlement_fen, settlement.currency, settlement.state,
             settlement.generated_at, settlement.confirmed_at, settlement.confirmed_by_user_id,
             settlement.created_at
      FROM agent_daily_settlement AS settlement
      INNER JOIN agent ON agent.id = settlement.agent_id
      WHERE settlement.agent_id = $1
      ORDER BY settlement.business_date DESC, settlement.generated_at DESC, settlement.id DESC
      LIMIT $2
    `, [agentId, limit]);
    return rows.map(settlementFromRow);
  }

  async generateDueSettlements(now: Date = new Date(), context?: AgentSettlementRequestContext): Promise<{ businessDate: string; createdCount: number }> {
    const currentDay = shanghaiStartOfDay(now);
    const businessDate = previousShanghaiBusinessDate(currentDay.start);
    const result = await this.postgres.transaction(async (transaction) => {
      const policyRows = await transaction.query<PolicyRow>(`
        SELECT minimum_settlement_fen, updated_at, updated_by_user_id
        FROM agent_settlement_policy
        WHERE singleton = true
        FOR SHARE
      `);
      const policy = policyRows[0];
      if (!policy) throw new Error('Agent settlement policy is missing.');
      const minimumSettlementFen = safeFen(policy.minimum_settlement_fen, 'agent settlement minimum');
      const rows = await transaction.query<UnsettledEarningRow>(`
        SELECT earning.id, earning.agent_id, earning.amount_fen, earning.occurred_at
        FROM agent_earning_entry AS earning
        WHERE earning.occurred_at < $1
          AND NOT EXISTS (
            SELECT 1
            FROM agent_daily_settlement_entry AS link
            WHERE link.earning_entry_id = earning.id
          )
        ORDER BY earning.agent_id ASC, earning.occurred_at ASC, earning.id ASC
        FOR UPDATE OF earning SKIP LOCKED
      `, [currentDay.start]);
      const byAgent = new Map<number, UnsettledEarningRow[]>();
      for (const row of rows) {
        const entries = byAgent.get(row.agent_id) ?? [];
        entries.push(row);
        byAgent.set(row.agent_id, entries);
      }
      let createdCount = 0;
      for (const [agentId, entries] of byAgent) {
        const total = entries.reduce((sum, entry) => sum + BigInt(entry.amount_fen), 0n);
        if (total < BigInt(minimumSettlementFen)) continue;
        const settlementId = uuidv7();
        const periodStartedAt = entries[0]?.occurred_at;
        if (!periodStartedAt) continue;
        const inserted = await transaction.query<{ id: string }>(`
          INSERT INTO agent_daily_settlement (
            id, agent_id, business_date, period_started_at, period_ended_at,
            amount_fen, earning_entry_count, minimum_settlement_fen, currency,
            state, generated_at
          ) VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8, 'CNY', 'pending_confirmation', $9)
          ON CONFLICT (agent_id, business_date) DO NOTHING
          RETURNING id
        `, [
          settlementId,
          agentId,
          businessDate,
          periodStartedAt,
          currentDay.start,
          total.toString(),
          entries.length,
          minimumSettlementFen,
          now,
        ]);
        if (!inserted[0]) continue;
        await transaction.query(`
          INSERT INTO agent_daily_settlement_entry (settlement_id, earning_entry_id)
          SELECT $1, unnest($2::uuid[])
        `, [settlementId, entries.map((entry) => entry.id)]);
        createdCount += 1;
      }
      return { businessDate, createdCount };
    });
    if (context) {
      await this.postgres.transaction((transaction) => this.writeAudit(transaction, context, {
        action: 'agent_daily_settlement.run_due',
        resourceId: result.businessDate,
        resourceType: 'agent_daily_settlement',
        afterSummary: result,
        reason: 'Manually ran due Asia/Shanghai agent daily settlements.',
      }));
    }
    return result;
  }

  async confirm(settlementId: string, context: AgentSettlementRequestContext): Promise<AgentSettlementItem> {
    return this.postgres.transaction(async (transaction) => {
      const beforeRows = await transaction.query<SettlementRow>(`
        SELECT settlement.id, settlement.agent_id, agent.agent_no, agent.display_name AS agent_display_name,
               settlement.business_date::text AS business_date, settlement.period_started_at,
               settlement.period_ended_at, settlement.amount_fen, settlement.earning_entry_count,
               settlement.minimum_settlement_fen, settlement.currency, settlement.state,
               settlement.generated_at, settlement.confirmed_at, settlement.confirmed_by_user_id,
               settlement.created_at
        FROM agent_daily_settlement AS settlement
        INNER JOIN agent ON agent.id = settlement.agent_id
        WHERE settlement.id = $1
        FOR UPDATE OF settlement
      `, [settlementId]);
      const before = beforeRows[0];
      if (!before) throw new NotFoundException({ code: 'AGENT_DAILY_SETTLEMENT_NOT_FOUND' });
      if (before.state !== 'pending_confirmation') {
        throw new ConflictException({ code: 'AGENT_DAILY_SETTLEMENT_NOT_PENDING_CONFIRMATION' });
      }
      const updatedRows = await transaction.query<SettlementRow>(`
        UPDATE agent_daily_settlement
        SET state = 'confirmed', confirmed_at = clock_timestamp(), confirmed_by_user_id = $2
        WHERE id = $1
        RETURNING id, agent_id,
          (SELECT agent_no FROM agent WHERE agent.id = agent_daily_settlement.agent_id) AS agent_no,
          (SELECT display_name FROM agent WHERE agent.id = agent_daily_settlement.agent_id) AS agent_display_name,
          business_date::text AS business_date, period_started_at, period_ended_at, amount_fen,
          earning_entry_count, minimum_settlement_fen, currency, state, generated_at,
          confirmed_at, confirmed_by_user_id, created_at
      `, [settlementId, context.principal.userId]);
      const updated = updatedRows[0];
      if (!updated) throw new Error('Agent daily settlement confirmation returned no row.');
      await this.writeAudit(transaction, context, {
        action: 'agent_daily_settlement.confirmed',
        resourceId: settlementId,
        resourceType: 'agent_daily_settlement',
        beforeSummary: { state: before.state },
        afterSummary: {
          agentId: updated.agent_id,
          amountFen: updated.amount_fen,
          businessDate: updated.business_date,
          handlerUserId: context.principal.userId,
          state: updated.state,
        },
        reason: 'Human confirmed agent daily settlement without external proof attachment.',
      });
      return settlementFromRow(updated);
    });
  }

  private requireAgent(principal: ConsolePrincipal): string {
    if (principal.subjectType !== 'agent' || !principal.agentId) {
      throw new ForbiddenException({ code: 'AGENT_SCOPE_REQUIRED' });
    }
    return principal.agentId;
  }

  private async writeAudit(
    transaction: PostgresTransaction,
    context: AgentSettlementRequestContext,
    audit: {
      action: string;
      afterSummary?: Record<string, unknown>;
      beforeSummary?: Record<string, unknown>;
      reason: string;
      resourceId: string;
      resourceType: string;
    },
  ): Promise<void> {
    await transaction.query(`
      INSERT INTO audit_event (
        id, request_id, actor_user_id, action, resource_type, resource_id, source_ip,
        reason, before_summary, after_summary, occurred_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7::inet, $8, $9::jsonb, $10::jsonb, now())
    `, [
      uuidv7(), context.requestId, context.principal.userId, audit.action, audit.resourceType,
      audit.resourceId, context.sourceIp ?? null, audit.reason,
      JSON.stringify(audit.beforeSummary ?? null), JSON.stringify(audit.afterSummary ?? null),
    ]);
  }
}
