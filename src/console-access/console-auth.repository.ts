import { Injectable } from '@nestjs/common';

import { PostgresService, PostgresTransaction } from '../persistence/postgres.service';
import { uuidv7 } from '../core/uuidv7';
import { ConsoleMfaStatus, ConsolePrincipal, ConsoleSubjectType } from './console-principal';

export interface ConsoleUserCredential {
  id: string;
  loginName: string;
  subjectType: ConsoleSubjectType;
  merchantId: string | null;
  agentId: string | null;
  channelPartnerId: string | null;
  passwordHash: string;
  passwordChangedAt: Date;
  mfaSecretRef: string | null;
  mfaRequired: boolean;
  mfaStatus: ConsoleMfaStatus;
  mfaSecretCiphertext: Buffer | null;
  mfaSecretIv: Buffer | null;
  mfaSecretTag: Buffer | null;
  mfaEncryptionKeyId: string | null;
}

export interface ConsoleActiveSession {
  current: boolean;
  expiresAt: string;
  id: string;
  issuedAt: string;
  mfaVerifiedAt: string | null;
  sourceIp: string | null;
  userAgent: string | null;
}

interface ConsoleUserCredentialRow {
  id: number;
  login_name: string;
  subject_type: ConsoleSubjectType;
  merchant_id: number | null;
  agent_id: number | null;
  channel_partner_id: number | null;
  password_hash: string;
  password_changed_at: Date;
  mfa_secret_ref: string | null;
  mfa_required: boolean;
  mfa_status: ConsoleMfaStatus;
  mfa_secret_ciphertext: Buffer | null;
  mfa_secret_iv: Buffer | null;
  mfa_secret_tag: Buffer | null;
  mfa_encryption_key_id: string | null;
}

interface ConsoleSessionRow {
  session_id: string;
  user_id: number;
  login_name: string;
  subject_type: ConsoleSubjectType;
  merchant_id: number | null;
  agent_id: number | null;
  channel_partner_id: number | null;
  mfa_status: ConsoleMfaStatus;
  mfa_required: boolean;
  mfa_verified_at: Date | null;
  password_changed_at: Date;
}

interface ConsoleSecurityPolicyRow {
  max_concurrent_sessions: number;
  password_expiry_reminder_days: number;
  require_mfa_for_security_operations: boolean;
  require_mfa_for_network_allowlist: boolean;
  require_mfa_for_session_revocation: boolean;
}

interface ConsoleActiveSessionRow {
  expires_at: Date;
  id: string;
  issued_at: Date;
  mfa_verified_at: Date | null;
  source_ip: string | null;
  user_agent: string | null;
}

@Injectable()
export class ConsoleAuthRepository {
  constructor(private readonly postgres: PostgresService) {}

  async findActiveUserByLogin(loginName: string): Promise<ConsoleUserCredential | undefined> {
    const rows = await this.postgres.query<ConsoleUserCredentialRow>(`
      SELECT console_user.id, console_user.login_name, console_user.subject_type, console_user.merchant_id,
             console_user.agent_id, console_user.channel_partner_id, console_user.password_hash, console_user.password_changed_at,
             console_user.mfa_secret_ref, console_user.mfa_required, console_user.mfa_status,
             console_user.mfa_secret_ciphertext, console_user.mfa_secret_iv, console_user.mfa_secret_tag,
             console_user.mfa_encryption_key_id
      FROM console_user
      LEFT JOIN merchant ON merchant.id = console_user.merchant_id
      LEFT JOIN channel_partner ON channel_partner.id = console_user.channel_partner_id
      WHERE console_user.login_name = $1
        AND console_user.status = 'active'
        AND (console_user.subject_type <> 'merchant' OR merchant.status = 'active')
        AND (console_user.subject_type <> 'channel' OR channel_partner.status = 'active')
    `, [loginName]);
    const row = rows[0];
    return row ? {
      id: String(row.id),
      loginName: row.login_name,
      subjectType: row.subject_type,
      merchantId: row.merchant_id === null ? null : String(row.merchant_id),
      agentId: row.agent_id === null ? null : String(row.agent_id),
      channelPartnerId: row.channel_partner_id === null ? null : String(row.channel_partner_id),
      passwordHash: row.password_hash,
      passwordChangedAt: row.password_changed_at,
      mfaSecretRef: row.mfa_secret_ref,
      mfaRequired: row.mfa_required,
      mfaStatus: row.mfa_status,
      mfaSecretCiphertext: row.mfa_secret_ciphertext,
      mfaSecretIv: row.mfa_secret_iv,
      mfaSecretTag: row.mfa_secret_tag,
      mfaEncryptionKeyId: row.mfa_encryption_key_id,
    } : undefined;
  }

  async findActiveUserById(userId: string): Promise<ConsoleUserCredential | undefined> {
    const rows = await this.postgres.query<ConsoleUserCredentialRow>(`
      SELECT console_user.id, console_user.login_name, console_user.subject_type, console_user.merchant_id,
             console_user.agent_id, console_user.channel_partner_id, console_user.password_hash, console_user.password_changed_at,
             console_user.mfa_secret_ref, console_user.mfa_required, console_user.mfa_status,
             console_user.mfa_secret_ciphertext, console_user.mfa_secret_iv, console_user.mfa_secret_tag,
             console_user.mfa_encryption_key_id
      FROM console_user
      LEFT JOIN merchant ON merchant.id = console_user.merchant_id
      LEFT JOIN channel_partner ON channel_partner.id = console_user.channel_partner_id
      WHERE console_user.id = $1::integer
        AND console_user.status = 'active'
        AND (console_user.subject_type <> 'merchant' OR merchant.status = 'active')
        AND (console_user.subject_type <> 'channel' OR channel_partner.status = 'active')
    `, [userId]);
    const row = rows[0];
    return row ? {
      id: String(row.id),
      loginName: row.login_name,
      subjectType: row.subject_type,
      merchantId: row.merchant_id === null ? null : String(row.merchant_id),
      agentId: row.agent_id === null ? null : String(row.agent_id),
      channelPartnerId: row.channel_partner_id === null ? null : String(row.channel_partner_id),
      passwordHash: row.password_hash,
      passwordChangedAt: row.password_changed_at,
      mfaSecretRef: row.mfa_secret_ref,
      mfaRequired: row.mfa_required,
      mfaStatus: row.mfa_status,
      mfaSecretCiphertext: row.mfa_secret_ciphertext,
      mfaSecretIv: row.mfa_secret_iv,
      mfaSecretTag: row.mfa_secret_tag,
      mfaEncryptionKeyId: row.mfa_encryption_key_id,
    } : undefined;
  }

  async beginMfaEnrollment(transaction: PostgresTransaction, input: {
    userId: string;
    ciphertext: Buffer;
    initializationVector: Buffer;
    authenticationTag: Buffer;
    encryptionKeyId: string;
    requestId: string;
    sourceIp?: string;
  }): Promise<boolean> {
    const updated = await transaction.query<{ id: number }>(`
      UPDATE console_user
      SET mfa_status = 'enrollment_pending',
          mfa_secret_ciphertext = $2,
          mfa_secret_iv = $3,
          mfa_secret_tag = $4,
          mfa_encryption_key_id = $5,
          mfa_enabled_at = NULL,
          updated_at = now()
      WHERE id = $1::integer AND status = 'active' AND mfa_status <> 'enabled'
      RETURNING id
    `, [input.userId, input.ciphertext, input.initializationVector, input.authenticationTag, input.encryptionKeyId]);
    if (!updated[0]) return false;
    await transaction.query(`
      INSERT INTO audit_event (id, request_id, actor_user_id, action, resource_type, resource_id, source_ip, occurred_at)
      VALUES ($1, $2, $3::integer, 'console.mfa_enrollment_started', 'console_user', $3::text, $4::inet, now())
    `, [uuidv7(), input.requestId, input.userId, input.sourceIp ?? null]);
    return true;
  }

  async activateMfa(transaction: PostgresTransaction, input: {
    userId: string;
    requestId: string;
    sourceIp?: string;
  }): Promise<boolean> {
    const updated = await transaction.query<{ id: number }>(`
      UPDATE console_user
      SET mfa_status = 'enabled', mfa_enabled_at = now(), updated_at = now()
      WHERE id = $1::integer AND status = 'active' AND mfa_status = 'enrollment_pending'
      RETURNING id
    `, [input.userId]);
    if (!updated[0]) return false;
    await transaction.query(`
      INSERT INTO audit_event (id, request_id, actor_user_id, action, resource_type, resource_id, source_ip, occurred_at)
      VALUES ($1, $2, $3::integer, 'console.mfa_enabled', 'console_user', $3::text, $4::inet, now())
    `, [uuidv7(), input.requestId, input.userId, input.sourceIp ?? null]);
    return true;
  }

  async createSession(
    transaction: PostgresTransaction,
    params: {
      sessionId: string;
      userId: string;
      tokenHash: string;
      expiresAt: Date;
      sourceIp?: string;
      userAgent?: string;
      requestId: string;
      mfaVerifiedAt?: Date;
      maxConcurrentSessions: number;
    },
  ): Promise<void> {
    await transaction.query(`
      INSERT INTO console_session (id, user_id, token_hash, expires_at, source_ip, user_agent, mfa_verified_at)
      VALUES ($1::uuid, $2::integer, $3, $4, $5::inet, $6, $7)
    `, [params.sessionId, params.userId, params.tokenHash, params.expiresAt, params.sourceIp ?? null, params.userAgent ?? null, params.mfaVerifiedAt ?? null]);
    await transaction.query(`
      INSERT INTO audit_event (id, request_id, actor_user_id, action, resource_type, resource_id, source_ip, occurred_at)
      VALUES ($1, $2, $3::integer, 'console.login_succeeded', 'console_session', $4::text, $5::inet, now())
    `, [uuidv7(), params.requestId, params.userId, params.sessionId, params.sourceIp ?? null]);
    if (params.maxConcurrentSessions > 0) {
      const revoked = await transaction.query<{ id: string }>(`
        WITH retained_sessions AS (
          SELECT id
          FROM console_session
          WHERE user_id = $1::integer
            AND revoked_at IS NULL
            AND expires_at > now()
          ORDER BY issued_at DESC, id DESC
          LIMIT $2
        )
        UPDATE console_session
        SET revoked_at = now()
        WHERE user_id = $1::integer
          AND revoked_at IS NULL
          AND expires_at > now()
          AND id NOT IN (SELECT id FROM retained_sessions)
        RETURNING id
      `, [params.userId, params.maxConcurrentSessions]);
      if (revoked.length > 0) {
        await transaction.query(`
          INSERT INTO audit_event (
            id, request_id, actor_user_id, action, resource_type, resource_id, source_ip, after_summary, occurred_at
          ) VALUES (
            $1, $2, $3::integer, 'console.concurrent_sessions_revoked', 'console_user', $3::text, $4::inet,
            jsonb_build_object('revokedSessionCount', $5::integer, 'maxConcurrentSessions', $6::integer), now()
          )
        `, [
          uuidv7(),
          params.requestId,
          params.userId,
          params.sourceIp ?? null,
          revoked.length,
          params.maxConcurrentSessions,
        ]);
      }
    }
  }

  async hasPriorDifferentSourceIp(userId: string, sourceIp: string | undefined): Promise<boolean> {
    if (!sourceIp) return false;
    const rows = await this.postgres.query<{ exists: boolean }>(`
      SELECT EXISTS (
        SELECT 1
        FROM console_session
        WHERE user_id = $1::integer
          AND source_ip IS NOT NULL
          AND source_ip <> $2::inet
      ) AS exists
    `, [userId, sourceIp]);
    return rows[0]?.exists === true;
  }

  async findSecurityPolicy(): Promise<{
    maxConcurrentSessions: number;
    passwordExpiryReminderDays: number;
    requireMfaForSecurityOperations: boolean;
    requireMfaForNetworkAllowlist: boolean;
    requireMfaForSessionRevocation: boolean;
  }> {
    const rows = await this.postgres.query<ConsoleSecurityPolicyRow>(`
      SELECT max_concurrent_sessions, password_expiry_reminder_days,
             require_mfa_for_security_operations, require_mfa_for_network_allowlist,
             require_mfa_for_session_revocation
      FROM console_security_policy
      WHERE policy_key = 'default'
    `);
    const row = rows[0];
    if (!row) throw new Error('Console security policy is missing.');
    return {
      maxConcurrentSessions: row.max_concurrent_sessions,
      passwordExpiryReminderDays: row.password_expiry_reminder_days,
      requireMfaForSecurityOperations: row.require_mfa_for_security_operations,
      requireMfaForNetworkAllowlist: row.require_mfa_for_network_allowlist,
      requireMfaForSessionRevocation: row.require_mfa_for_session_revocation,
    };
  }

  async updateSecurityPolicy(transaction: PostgresTransaction, input: {
    actorUserId: string;
    maxConcurrentSessions: number;
    passwordExpiryReminderDays: number;
    requireMfaForSecurityOperations: boolean;
    requireMfaForNetworkAllowlist: boolean;
    requireMfaForSessionRevocation: boolean;
    requestId: string;
    sourceIp?: string;
  }): Promise<{
    maxConcurrentSessions: number;
    passwordExpiryReminderDays: number;
    requireMfaForSecurityOperations: boolean;
    requireMfaForNetworkAllowlist: boolean;
    requireMfaForSessionRevocation: boolean;
  }> {
    const updated = await transaction.query<ConsoleSecurityPolicyRow>(`
      UPDATE console_security_policy
      SET password_expiry_reminder_days = $1,
          max_concurrent_sessions = $2,
          require_mfa_for_security_operations = $3,
          require_mfa_for_network_allowlist = $4,
          require_mfa_for_session_revocation = $5,
          updated_by_user_id = $6::integer,
          updated_at = now()
      WHERE policy_key = 'default'
      RETURNING max_concurrent_sessions, password_expiry_reminder_days,
                require_mfa_for_security_operations, require_mfa_for_network_allowlist,
                require_mfa_for_session_revocation
    `, [
      input.passwordExpiryReminderDays,
      input.maxConcurrentSessions,
      input.requireMfaForSecurityOperations,
      input.requireMfaForNetworkAllowlist,
      input.requireMfaForSessionRevocation,
      input.actorUserId,
    ]);
    const row = updated[0];
    if (!row) throw new Error('Console security policy is missing.');
    await transaction.query(`
      INSERT INTO audit_event (
        id, request_id, actor_user_id, action, resource_type, source_ip, after_summary, occurred_at
      ) VALUES (
        $1, $2, $3::integer, 'console.security_policy_updated', 'console_security_policy', $4::inet,
        jsonb_build_object(
          'passwordExpiryReminderDays', $5::integer,
          'maxConcurrentSessions', $6::integer,
          'requireMfaForSecurityOperations', $7::boolean,
          'requireMfaForNetworkAllowlist', $8::boolean,
          'requireMfaForSessionRevocation', $9::boolean
        ), now()
      )
    `, [
      uuidv7(),
      input.requestId,
      input.actorUserId,
      input.sourceIp ?? null,
      row.password_expiry_reminder_days,
      row.max_concurrent_sessions,
      row.require_mfa_for_security_operations,
      row.require_mfa_for_network_allowlist,
      row.require_mfa_for_session_revocation,
    ]);
    return {
      maxConcurrentSessions: row.max_concurrent_sessions,
      passwordExpiryReminderDays: row.password_expiry_reminder_days,
      requireMfaForSecurityOperations: row.require_mfa_for_security_operations,
      requireMfaForNetworkAllowlist: row.require_mfa_for_network_allowlist,
      requireMfaForSessionRevocation: row.require_mfa_for_session_revocation,
    };
  }

  async resetMfa(transaction: PostgresTransaction, input: {
    actorUserId: string;
    preserveSessionId?: string;
    reason: string;
    requestId: string;
    sourceIp?: string;
    targetUserId: string;
  }): Promise<boolean> {
    const existing = await transaction.query<{
      mfa_required: boolean;
      mfa_status: ConsoleMfaStatus;
    }>(`
      SELECT mfa_required, mfa_status
      FROM console_user
      WHERE id = $1::integer AND status = 'active'
      FOR UPDATE
    `, [input.targetUserId]);
    const prior = existing[0];
    if (!prior) return false;
    await transaction.query(`
      UPDATE console_user
      SET mfa_secret_ref = NULL,
          mfa_status = 'disabled',
          mfa_secret_ciphertext = NULL,
          mfa_secret_iv = NULL,
          mfa_secret_tag = NULL,
          mfa_encryption_key_id = NULL,
          mfa_enabled_at = NULL,
          mfa_required = true,
          mfa_reset_at = now(),
          updated_at = now()
      WHERE id = $1::integer
    `, [input.targetUserId]);
    await transaction.query(`
      UPDATE console_session
      SET revoked_at = now()
      WHERE user_id = $1::integer
        AND revoked_at IS NULL
        AND ($2::uuid IS NULL OR id <> $2::uuid)
    `, [input.targetUserId, input.preserveSessionId ?? null]);
    await transaction.query(`
      INSERT INTO audit_event (
        id, request_id, actor_user_id, action, resource_type, resource_id, source_ip,
        reason, before_summary, after_summary, occurred_at
      ) VALUES (
        $1, $2, $3::integer, 'console.mfa_reset', 'console_user', $4::text, $5::inet, $6,
        jsonb_build_object('mfaStatus', $7::text, 'mfaRequired', $8::boolean),
        jsonb_build_object('mfaStatus', 'disabled', 'mfaRequired', true), now()
      )
    `, [
      uuidv7(),
      input.requestId,
      input.actorUserId,
      input.targetUserId,
      input.sourceIp ?? null,
      input.reason,
      prior.mfa_status,
      prior.mfa_required,
    ]);
    return true;
  }

  async findPrincipalByTokenHash(tokenHash: string): Promise<ConsolePrincipal | undefined> {
    const sessions = await this.postgres.query<ConsoleSessionRow>(`
      SELECT console_session.id AS session_id,
             console_user.id AS user_id,
             console_user.login_name,
             console_user.subject_type,
             console_user.merchant_id,
             console_user.agent_id,
             console_user.channel_partner_id,
             console_user.mfa_status,
             console_user.mfa_required,
             console_user.password_changed_at,
             console_session.mfa_verified_at
      FROM console_session
      INNER JOIN console_user ON console_user.id = console_session.user_id
      LEFT JOIN merchant ON merchant.id = console_user.merchant_id
      LEFT JOIN channel_partner ON channel_partner.id = console_user.channel_partner_id
      WHERE console_session.token_hash = $1
        AND console_session.revoked_at IS NULL
        AND console_session.expires_at > now()
        AND console_user.status = 'active'
        AND (console_user.subject_type <> 'merchant' OR merchant.status = 'active')
        AND (console_user.subject_type <> 'channel' OR channel_partner.status = 'active')
    `, [tokenHash]);
    const session = sessions[0];
    if (!session) {
      return undefined;
    }

    const permissions = await this.findPermissionsByUserId(String(session.user_id));
    return {
      userId: String(session.user_id),
      loginName: session.login_name,
      subjectType: session.subject_type,
      merchantId: session.merchant_id === null ? undefined : String(session.merchant_id),
      agentId: session.agent_id === null ? undefined : String(session.agent_id),
      channelPartnerId: session.channel_partner_id === null ? undefined : String(session.channel_partner_id),
      mfaStatus: session.mfa_status,
      mfaRequired: session.mfa_required,
      mfaVerifiedAt: session.mfa_verified_at?.toISOString(),
      passwordChangedAt: session.password_changed_at.toISOString(),
      permissionCodes: permissions,
      sessionId: session.session_id,
    };
  }

  async findPermissionsByUserId(userId: string): Promise<readonly string[]> {
    const permissions = await this.postgres.query<{ code: string }>(`
      SELECT DISTINCT permission.code
      FROM user_role
      INNER JOIN role_permission ON role_permission.role_id = user_role.role_id
      INNER JOIN permission ON permission.code = role_permission.permission_code
      WHERE user_role.user_id = $1::integer
      ORDER BY permission.code ASC
    `, [userId]);
    return permissions.map((permission) => permission.code);
  }

  async listActiveSessions(userId: string, currentSessionId: string): Promise<readonly ConsoleActiveSession[]> {
    const rows = await this.postgres.query<ConsoleActiveSessionRow>(`
      SELECT id, issued_at, expires_at, mfa_verified_at, host(source_ip) AS source_ip, user_agent
      FROM console_session
      WHERE user_id = $1::integer
        AND revoked_at IS NULL
        AND expires_at > now()
      ORDER BY issued_at DESC, id DESC
    `, [userId]);
    return rows.map((row) => ({
      current: row.id === currentSessionId,
      expiresAt: row.expires_at.toISOString(),
      id: row.id,
      issuedAt: row.issued_at.toISOString(),
      mfaVerifiedAt: row.mfa_verified_at?.toISOString() ?? null,
      sourceIp: row.source_ip,
      userAgent: row.user_agent,
    }));
  }

  async revokeOtherActiveSession(transaction: PostgresTransaction, input: {
    actorUserId: string;
    requestId: string;
    sessionId: string;
    sourceIp?: string;
  }): Promise<boolean> {
    const revoked = await transaction.query<{ id: string }>(`
      UPDATE console_session
      SET revoked_at = now()
      WHERE id = $1::uuid
        AND user_id = $2::integer
        AND revoked_at IS NULL
        AND expires_at > now()
      RETURNING id
    `, [input.sessionId, input.actorUserId]);
    if (!revoked[0]) return false;
    await transaction.query(`
      INSERT INTO audit_event (
        id, request_id, actor_user_id, action, resource_type, resource_id, source_ip, occurred_at
      ) VALUES ($1, $2, $3::integer, 'console.session_revoked_by_owner', 'console_session', $4::text, $5::inet, now())
    `, [uuidv7(), input.requestId, input.actorUserId, input.sessionId, input.sourceIp ?? null]);
    return true;
  }

  async revokeSession(transaction: PostgresTransaction, params: { sessionId: string; userId: string; requestId: string }): Promise<void> {
    await transaction.query(
      'UPDATE console_session SET revoked_at = now() WHERE id = $1::uuid AND user_id = $2::integer AND revoked_at IS NULL',
      [params.sessionId, params.userId],
    );
    await transaction.query(`
      INSERT INTO audit_event (id, request_id, actor_user_id, action, resource_type, resource_id, occurred_at)
      VALUES ($1, $2, $3::integer, 'console.logout', 'console_session', $4::text, now())
    `, [uuidv7(), params.requestId, params.userId, params.sessionId]);
  }

  async recordMfaAssertion(transaction: PostgresTransaction, input: {
    sessionId: string;
    userId: string;
    requestId: string;
    sourceIp?: string;
  }): Promise<boolean> {
    const updated = await transaction.query<{ id: string }>(`
      UPDATE console_session
      SET mfa_verified_at = now()
      WHERE id = $1::uuid AND user_id = $2::integer AND revoked_at IS NULL AND expires_at > now()
      RETURNING id
    `, [input.sessionId, input.userId]);
    if (!updated[0]) return false;
    await transaction.query(`
      INSERT INTO audit_event (id, request_id, actor_user_id, action, resource_type, resource_id, source_ip, occurred_at)
      VALUES ($1, $2, $3::integer, 'console.mfa_asserted', 'console_session', $4::text, $5::inet, now())
    `, [uuidv7(), input.requestId, input.userId, input.sessionId, input.sourceIp ?? null]);
    return true;
  }
}
