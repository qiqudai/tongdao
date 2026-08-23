import { Injectable } from '@nestjs/common';

import { uuidv7 } from '../core/uuidv7';
import { PostgresService, PostgresTransaction } from '../persistence/postgres.service';

export type ManageAgentStatus = 'active' | 'archived' | 'suspended';

export interface ManageAgentCatalogItem {
  createdAt: string;
  displayName: string;
  id: string;
  agentNo: string;
  primaryLoginName: string | null;
  status: ManageAgentStatus;
  updatedAt: string;
}

export interface ManageAgentOnboardingResult {
  agent: ManageAgentCatalogItem;
  primaryUser: {
    id: string;
    loginName: string;
    mfaRequired: boolean;
  };
}

export class AgentOnboardingConflictError extends Error {
  constructor(readonly code: 'AGENT_ONBOARDING_IDENTIFIER_CONFLICT' | 'CONSOLE_LOGIN_NAME_ALREADY_EXISTS') {
    super(code);
  }
}

interface ManageAgentCatalogRow {
  agent_no: string;
  created_at: Date;
  display_name: string;
  id: number;
  primary_login_name: string | null;
  status: ManageAgentStatus;
  updated_at: Date;
}

function agentFromRow(row: ManageAgentCatalogRow): ManageAgentCatalogItem {
  return {
    agentNo: row.agent_no,
    createdAt: row.created_at.toISOString(),
    displayName: row.display_name,
    id: String(row.id),
    primaryLoginName: row.primary_login_name,
    status: row.status,
    updatedAt: row.updated_at.toISOString(),
  };
}

@Injectable()
export class ManageAgentCatalogRepository {
  constructor(private readonly postgres: PostgresService) {}

  async list(input: {
    afterAgentNo?: string;
    agentNo?: string;
    limit: number;
    status?: ManageAgentStatus;
  }): Promise<readonly ManageAgentCatalogItem[]> {
    const rows = await this.postgres.query<ManageAgentCatalogRow>(`
      SELECT agent.id, agent.agent_no, agent.display_name, agent.status, agent.created_at, agent.updated_at,
             (
               SELECT console_user.login_name
               FROM console_user
               WHERE console_user.agent_id = agent.id
                 AND console_user.subject_type = 'agent'
               ORDER BY console_user.created_at ASC, console_user.id ASC
               LIMIT 1
             ) AS primary_login_name
      FROM agent
      WHERE ($1::varchar IS NULL OR agent.status = $1::varchar)
        AND ($2::varchar IS NULL OR agent.agent_no = $2::varchar)
        AND ($3::varchar IS NULL OR agent.agent_no > $3::varchar)
      ORDER BY agent.agent_no ASC
      LIMIT $4::integer
    `, [input.status ?? null, input.agentNo ?? null, input.afterAgentNo ?? null, input.limit]);
    return rows.map(agentFromRow);
  }

  async findAgentOwnerRoleId(transaction: PostgresTransaction): Promise<string | undefined> {
    const rows = await transaction.query<{ id: string }>(`
      SELECT id
      FROM role
      WHERE code = 'agent.owner' AND subject_type = 'agent'
      LIMIT 1
    `);
    return rows[0]?.id;
  }

  async createOnboardedAgent(
    transaction: PostgresTransaction,
    input: {
      actorUserId: string;
      agentNo: string;
      agentOwnerRoleId: string;
      displayName: string;
      loginName: string;
      passwordHash: string;
      requestId: string;
      sourceIp?: string;
    },
  ): Promise<ManageAgentOnboardingResult> {
    const agent = await transaction.query<ManageAgentCatalogRow>(`
      INSERT INTO agent (agent_no, display_name, parent_agent_id, status)
      VALUES ($1::varchar, $2::varchar, NULL, 'active')
      ON CONFLICT (agent_no) DO NOTHING
      RETURNING id, agent_no, display_name, status, created_at, updated_at, NULL::varchar AS primary_login_name
    `, [input.agentNo, input.displayName]);
    if (!agent[0]) throw new AgentOnboardingConflictError('AGENT_ONBOARDING_IDENTIFIER_CONFLICT');

    const primaryUser = await transaction.query<{ id: number; login_name: string; mfa_required: boolean }>(`
      INSERT INTO console_user (
        login_name, display_name, subject_type, agent_id, password_hash, status, mfa_required, password_changed_at
      ) VALUES ($1::varchar, $2::varchar, 'agent', $3::integer, $4::text, 'active', true, now())
      ON CONFLICT (login_name) DO NOTHING
      RETURNING id, login_name, mfa_required
    `, [input.loginName, input.displayName, agent[0].id, input.passwordHash]);
    if (!primaryUser[0]) throw new AgentOnboardingConflictError('CONSOLE_LOGIN_NAME_ALREADY_EXISTS');

    await transaction.query(`
      INSERT INTO user_role (user_id, role_id, granted_by)
      VALUES ($1::integer, $2::uuid, $3::integer)
    `, [primaryUser[0].id, input.agentOwnerRoleId, input.actorUserId]);
    await transaction.query(`
      INSERT INTO audit_event (
        id, request_id, actor_user_id, action, resource_type, resource_id, source_ip, after_summary, occurred_at
      ) VALUES (
        $1::uuid, $2::uuid, $3::integer, 'agent.onboarded', 'agent', $4::text, $5::inet,
        jsonb_build_object('agentNo', $6::text, 'primaryLoginName', $7::text, 'parentAgentId', NULL), now()
      )
    `, [
      uuidv7(),
      input.requestId,
      input.actorUserId,
      agent[0].id,
      input.sourceIp ?? null,
      input.agentNo,
      input.loginName,
    ]);

    return {
      agent: agentFromRow({ ...agent[0], primary_login_name: primaryUser[0].login_name }),
      primaryUser: {
        id: String(primaryUser[0].id),
        loginName: primaryUser[0].login_name,
        mfaRequired: primaryUser[0].mfa_required,
      },
    };
  }
}
