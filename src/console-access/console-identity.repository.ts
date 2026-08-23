import { Injectable } from '@nestjs/common';

import { uuidv7 } from '../core/uuidv7';
import { PostgresService, PostgresTransaction } from '../persistence/postgres.service';
import { ConsoleMfaStatus } from './console-principal';

export type PlatformUserStatus = 'active' | 'locked' | 'suspended';

export interface PlatformRole {
  code: string;
  displayName: string;
  id: string;
  permissionCodes: readonly string[];
}

export interface PlatformUser {
  createdAt: string;
  displayName: string | null;
  id: string;
  loginName: string;
  mfaRequired: boolean;
  mfaResetAt: string | null;
  mfaStatus: ConsoleMfaStatus;
  passwordChangedAt: string;
  roleCodes: readonly string[];
  status: PlatformUserStatus;
  updatedAt: string;
}

interface PlatformRoleRow {
  code: string;
  display_name: string;
  id: string;
  permission_codes: string[];
}

interface PlatformUserRow {
  created_at: Date;
  display_name: string | null;
  id: number;
  login_name: string;
  mfa_required: boolean;
  mfa_reset_at: Date | null;
  mfa_status: ConsoleMfaStatus;
  password_changed_at: Date;
  role_codes: string[];
  status: PlatformUserStatus;
  updated_at: Date;
}

interface PasswordCredentialRow {
  password_hash: string;
}

function platformUserFromRow(row: PlatformUserRow): PlatformUser {
  return {
    createdAt: row.created_at.toISOString(),
    displayName: row.display_name,
    id: String(row.id),
    loginName: row.login_name,
    mfaRequired: row.mfa_required,
    mfaResetAt: row.mfa_reset_at?.toISOString() ?? null,
    mfaStatus: row.mfa_status,
    passwordChangedAt: row.password_changed_at.toISOString(),
    roleCodes: row.role_codes,
    status: row.status,
    updatedAt: row.updated_at.toISOString(),
  };
}

const platformUserSelect = `
  SELECT console_user.id,
         console_user.login_name,
         console_user.display_name,
         console_user.status,
         console_user.mfa_required,
         console_user.mfa_status,
         console_user.mfa_reset_at,
         console_user.password_changed_at,
         console_user.created_at,
         console_user.updated_at,
         COALESCE(
           array_agg(DISTINCT role.code ORDER BY role.code) FILTER (WHERE role.code IS NOT NULL),
           ARRAY[]::text[]
         ) AS role_codes
  FROM console_user
  LEFT JOIN user_role ON user_role.user_id = console_user.id
  LEFT JOIN role ON role.id = user_role.role_id
  WHERE console_user.subject_type = 'platform'
`;

@Injectable()
export class ConsoleIdentityRepository {
  constructor(private readonly postgres: PostgresService) {}

  async listPlatformRoles(): Promise<readonly PlatformRole[]> {
    const rows = await this.postgres.query<PlatformRoleRow>(`
      SELECT role.id,
             role.code,
             role.display_name,
             COALESCE(
               array_agg(role_permission.permission_code ORDER BY role_permission.permission_code)
                 FILTER (WHERE role_permission.permission_code IS NOT NULL),
               ARRAY[]::text[]
             ) AS permission_codes
      FROM role
      LEFT JOIN role_permission ON role_permission.role_id = role.id
      WHERE role.subject_type = 'platform'
      GROUP BY role.id, role.code, role.display_name
      ORDER BY role.code ASC
    `);
    return rows.map((row) => ({
      code: row.code,
      displayName: row.display_name,
      id: row.id,
      permissionCodes: row.permission_codes,
    }));
  }

  async listPlatformUsers(input: {
    afterLoginName?: string;
    limit: number;
    status?: PlatformUserStatus;
  }): Promise<readonly PlatformUser[]> {
    const rows = await this.postgres.query<PlatformUserRow>(`
      ${platformUserSelect}
        AND ($1::text IS NULL OR console_user.login_name > $1::text)
        AND ($2::text IS NULL OR console_user.status = $2::text)
      GROUP BY console_user.id
      ORDER BY console_user.login_name ASC
      LIMIT $3::integer
    `, [input.afterLoginName ?? null, input.status ?? null, input.limit]);
    return rows.map(platformUserFromRow);
  }

  async findPlatformUser(userId: string): Promise<PlatformUser | undefined> {
    const rows = await this.postgres.query<PlatformUserRow>(`
      ${platformUserSelect}
        AND console_user.id = $1::integer
      GROUP BY console_user.id
    `, [userId]);
    const row = rows[0];
    return row ? platformUserFromRow(row) : undefined;
  }

  async findPlatformRolesByCodes(
    transaction: PostgresTransaction,
    roleCodes: readonly string[],
  ): Promise<readonly PlatformRole[]> {
    const rows = await transaction.query<PlatformRoleRow>(`
      SELECT role.id,
             role.code,
             role.display_name,
             COALESCE(
               array_agg(role_permission.permission_code ORDER BY role_permission.permission_code)
                 FILTER (WHERE role_permission.permission_code IS NOT NULL),
               ARRAY[]::text[]
             ) AS permission_codes
      FROM role
      LEFT JOIN role_permission ON role_permission.role_id = role.id
      WHERE role.subject_type = 'platform'
        AND role.code = ANY($1::text[])
      GROUP BY role.id, role.code, role.display_name
      ORDER BY role.code ASC
    `, [roleCodes]);
    return rows.map((row) => ({
      code: row.code,
      displayName: row.display_name,
      id: row.id,
      permissionCodes: row.permission_codes,
    }));
  }

  async createPlatformUser(transaction: PostgresTransaction, input: {
    actorUserId: string;
    displayName: string;
    loginName: string;
    passwordHash: string;
    requestId: string;
    roleIds: readonly string[];
    sourceIp?: string;
  }): Promise<PlatformUser | undefined> {
    const created = await transaction.query<{ id: number }>(`
      INSERT INTO console_user (
        login_name, display_name, subject_type, password_hash, status, mfa_required, password_changed_at
      ) VALUES ($1, $2, 'platform', $3, 'active', true, now())
      ON CONFLICT (login_name) DO NOTHING
      RETURNING id
    `, [input.loginName, input.displayName, input.passwordHash]);
    const createdUser = created[0];
    if (!createdUser) return undefined;
    const userId = String(createdUser.id);

    await transaction.query(`
      INSERT INTO user_role (user_id, role_id, granted_by)
      SELECT $1::integer, role_id, $2::integer
      FROM unnest($3::uuid[]) AS role_id
    `, [userId, input.actorUserId, input.roleIds]);
    await transaction.query(`
      INSERT INTO audit_event (
        id, request_id, actor_user_id, action, resource_type, resource_id, source_ip, after_summary, occurred_at
      ) VALUES (
        $1, $2, $3::integer, 'console.platform_user_created', 'console_user', $4::text, $5::inet,
        jsonb_build_object('loginName', $6::text, 'roleIds', to_jsonb($7::uuid[])), now()
      )
    `, [
      uuidv7(),
      input.requestId,
      input.actorUserId,
      userId,
      input.sourceIp ?? null,
      input.loginName,
      input.roleIds,
    ]);
    return this.findPlatformUserInTransaction(transaction, userId);
  }

  async updatePlatformUser(transaction: PostgresTransaction, input: {
    actorUserId: string;
    displayName: string;
    requestId: string;
    roleCodes: readonly string[];
    roleIds: readonly string[];
    sourceIp?: string;
    status: PlatformUserStatus;
    targetUserId: string;
  }): Promise<PlatformUser | undefined> {
    const lockedUser = await transaction.query<{
      display_name: string | null;
      status: PlatformUserStatus;
    }>(`
      SELECT console_user.display_name, console_user.status
      FROM console_user
      WHERE console_user.id = $1::integer
        AND console_user.subject_type = 'platform'
      FOR UPDATE
    `, [input.targetUserId]);
    const existing = lockedUser[0];
    if (!existing) return undefined;

    const existingRoles = await transaction.query<{ code: string }>(`
      SELECT role.code
      FROM user_role
      INNER JOIN role ON role.id = user_role.role_id
      WHERE user_role.user_id = $1::integer
      ORDER BY role.code ASC
    `, [input.targetUserId]);
    const existingRoleCodes = existingRoles.map((role) => role.code);

    await transaction.query(`
      UPDATE console_user
      SET display_name = $2,
          status = $3,
          updated_at = now()
      WHERE id = $1::integer
    `, [input.targetUserId, input.displayName, input.status]);
    await transaction.query('DELETE FROM user_role WHERE user_id = $1::integer', [input.targetUserId]);
    await transaction.query(`
      INSERT INTO user_role (user_id, role_id, granted_by)
      SELECT $1::integer, role_id, $2::integer
      FROM unnest($3::uuid[]) AS role_id
    `, [input.targetUserId, input.actorUserId, input.roleIds]);

    const rolesChanged = existingRoleCodes.length !== input.roleCodes.length
      || existingRoleCodes.some((roleCode, index) => roleCode !== input.roleCodes[index]);
    if (input.status !== 'active' || rolesChanged) {
      await transaction.query(`
        UPDATE console_session
        SET revoked_at = now()
        WHERE user_id = $1::integer
          AND revoked_at IS NULL
      `, [input.targetUserId]);
    }
    await transaction.query(`
      INSERT INTO audit_event (
        id, request_id, actor_user_id, action, resource_type, resource_id, source_ip,
        before_summary, after_summary, occurred_at
      ) VALUES (
        $1, $2, $3::integer, 'console.platform_user_updated', 'console_user', $4::text, $5::inet,
        jsonb_build_object('displayName', $6::text, 'roleCodes', to_jsonb($7::text[]), 'status', $8::text),
        jsonb_build_object('displayName', $9::text, 'roleIds', to_jsonb($10::uuid[]), 'status', $11::text), now()
      )
    `, [
      uuidv7(),
      input.requestId,
      input.actorUserId,
      input.targetUserId,
      input.sourceIp ?? null,
      existing.display_name ?? '',
      existingRoleCodes,
      existing.status,
      input.displayName,
      input.roleIds,
      input.status,
    ]);
    return this.findPlatformUserInTransaction(transaction, input.targetUserId);
  }

  async findPasswordCredentialForUpdate(
    transaction: PostgresTransaction,
    userId: string,
  ): Promise<string | undefined> {
    const rows = await transaction.query<PasswordCredentialRow>(`
      SELECT password_hash
      FROM console_user
      WHERE id = $1::integer
        AND subject_type = 'platform'
        AND status = 'active'
      FOR UPDATE
    `, [userId]);
    return rows[0]?.password_hash;
  }

  async updatePlatformUserPassword(transaction: PostgresTransaction, input: {
    action: 'console.password_changed' | 'console.password_reset';
    actorUserId: string;
    passwordHash: string;
    preserveSessionId?: string;
    reason?: string;
    requestId: string;
    sourceIp?: string;
    targetUserId: string;
  }): Promise<boolean> {
    const updated = await transaction.query<{ id: number }>(`
      UPDATE console_user
      SET password_hash = $2,
          password_changed_at = now(),
          updated_at = now()
      WHERE id = $1::integer
        AND subject_type = 'platform'
        AND status = 'active'
      RETURNING id
    `, [input.targetUserId, input.passwordHash]);
    if (!updated[0]) return false;

    await transaction.query(`
      UPDATE console_session
      SET revoked_at = now()
      WHERE user_id = $1::integer
        AND revoked_at IS NULL
        AND ($2::uuid IS NULL OR id <> $2::uuid)
    `, [input.targetUserId, input.preserveSessionId ?? null]);
    await transaction.query(`
      INSERT INTO audit_event (
        id, request_id, actor_user_id, action, resource_type, resource_id, source_ip, reason, after_summary, occurred_at
      ) VALUES (
        $1, $2, $3::integer, $4::text, 'console_user', $5::text, $6::inet, $7::text,
        jsonb_build_object('passwordChangedAt', now()), now()
      )
    `, [
      uuidv7(),
      input.requestId,
      input.actorUserId,
      input.action,
      input.targetUserId,
      input.sourceIp ?? null,
      input.reason ?? null,
    ]);
    return true;
  }

  private async findPlatformUserInTransaction(
    transaction: PostgresTransaction,
    userId: string,
  ): Promise<PlatformUser | undefined> {
    const rows = await transaction.query<PlatformUserRow>(`
      ${platformUserSelect}
        AND console_user.id = $1::integer
      GROUP BY console_user.id
    `, [userId]);
    const row = rows[0];
    return row ? platformUserFromRow(row) : undefined;
  }
}
