import 'dotenv/config';

import { randomUUID } from 'node:crypto';
import { Pool, PoolClient } from 'pg';
import { z } from 'zod';

import { digestApiKey } from '../src/access/merchant-credential.repository';
import { hashConsolePassword } from '../src/console-access/console-password';
import { migrateDatabase } from './migrate';

const credentialSchema = z.object({
  apiKey: z.string().min(32).max(256),
  merchantId: z.string().trim().min(1).max(64),
});
const loginNameSchema = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{2,95}$/);
const consoleSeedSchema = z.object({
  agentLogin: loginNameSchema,
  agentPassword: z.string().min(12).max(256),
  merchantLogin: loginNameSchema,
  merchantPassword: z.string().min(12).max(256),
  platformLogin: loginNameSchema,
  platformPassword: z.string().min(12).max(256),
});

interface SeedUser {
  agentId?: number;
  displayName: string;
  loginName: string;
  merchantId?: number;
  passwordHash: string;
  subjectType: 'agent' | 'merchant' | 'platform';
}

interface SeedMerchant {
  agentId?: number;
  displayName: string;
  id: number;
  payoutEnabled: boolean;
  status: 'active' | 'archived' | 'pending' | 'suspended';
}

function assertLocalDevelopmentDatabase(databaseUrl: string): void {
  const parsed = new URL(databaseUrl);
  const databaseName = parsed.pathname.replace(/^\//, '');
  if (!['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname) || !databaseName.endsWith('_dev')) {
    throw new Error('Development seeding is restricted to a local PostgreSQL database whose name ends in _dev.');
  }
}

async function resetDevelopmentSchema(databaseUrl: string): Promise<void> {
  if (process.env.DEVELOPMENT_RESET_CONFIRMATION !== 'DELETE_AND_RESEED') {
    return;
  }
  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  try {
    const client = await pool.connect();
    try {
      await client.query('DROP SCHEMA IF EXISTS cold_data CASCADE');
      await client.query('DROP SCHEMA IF EXISTS public CASCADE');
      await client.query('CREATE SCHEMA public');
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

async function roleId(client: PoolClient, roleCode: string): Promise<string> {
  const rows = await client.query<{ id: string }>('SELECT id FROM role WHERE code = $1 LIMIT 1', [roleCode]);
  const id = rows.rows[0]?.id;
  if (!id) throw new Error(`Required development role ${roleCode} is missing; run all migrations first.`);
  return id;
}

async function upsertSeedUser(client: PoolClient, input: SeedUser): Promise<number> {
  const rows = await client.query<{ id: number }>(`
    INSERT INTO console_user (
      login_name, display_name, subject_type, merchant_id, agent_id, password_hash,
      status, mfa_required, mfa_status, password_changed_at
    ) VALUES (
      $1::varchar, $2::varchar, $3::varchar, $4::integer, $5::integer, $6::text,
      'active', true, 'disabled', now()
    )
    ON CONFLICT (login_name) DO UPDATE
    SET display_name = EXCLUDED.display_name,
        password_hash = EXCLUDED.password_hash,
        status = 'active',
        mfa_required = true,
        mfa_status = 'disabled',
        mfa_secret_ref = NULL,
        mfa_secret_ciphertext = NULL,
        mfa_secret_iv = NULL,
        mfa_secret_tag = NULL,
        mfa_encryption_key_id = NULL,
        mfa_enabled_at = NULL,
        mfa_reset_at = now(),
        password_changed_at = now(),
        updated_at = now()
    WHERE console_user.subject_type = EXCLUDED.subject_type
      AND console_user.merchant_id IS NOT DISTINCT FROM EXCLUDED.merchant_id
      AND console_user.agent_id IS NOT DISTINCT FROM EXCLUDED.agent_id
    RETURNING id
  `, [
    input.loginName,
    input.displayName,
    input.subjectType,
    input.merchantId ?? null,
    input.agentId ?? null,
    input.passwordHash,
  ]);
  const userId = rows.rows[0]?.id;
  if (!userId) throw new Error(`Development login ${input.loginName} already belongs to a different subject or tenant.`);
  await client.query(`
    UPDATE console_session
    SET revoked_at = COALESCE(revoked_at, now())
    WHERE user_id = $1::integer
  `, [userId]);
  return userId;
}

async function replaceSeedUserRole(client: PoolClient, input: {
  actorUserId: number;
  roleId: string;
  userId: number;
}): Promise<void> {
  await client.query('DELETE FROM user_role WHERE user_id = $1::integer', [input.userId]);
  await client.query(`
    INSERT INTO user_role (user_id, role_id, granted_by)
    VALUES ($1::integer, $2::uuid, $3::integer)
  `, [input.userId, input.roleId, input.actorUserId]);
}

async function recordSeedAudit(client: PoolClient, input: {
  actorUserId: number;
  loginName: string;
  resourceId: number;
  subjectType: SeedUser['subjectType'];
}): Promise<void> {
  await client.query(`
    INSERT INTO audit_event (
      id, request_id, actor_user_id, action, resource_type, resource_id, after_summary, occurred_at
    ) VALUES (
      $1::uuid, $2::uuid, $3::integer, 'development.seed_user_provisioned', 'console_user', $4::text,
      jsonb_build_object('loginName', $5::text, 'subjectType', $6::text, 'mfaStatus', 'disabled'), now()
    )
  `, [randomUUID(), randomUUID(), input.actorUserId, input.resourceId, input.loginName, input.subjectType]);
}

async function insertSeedMerchant(client: PoolClient, merchant: SeedMerchant): Promise<void> {
  await client.query(`
    INSERT INTO merchant (id, merchant_no, display_name, status, payout_enabled, agent_id)
    VALUES ($1::integer, $1::text, $2::varchar, $3::varchar, $4::boolean, $5::integer)
  `, [merchant.id, merchant.displayName, merchant.status, merchant.payoutEnabled, merchant.agentId ?? null]);
}

async function insertBalanceAdjustment(client: PoolClient, input: {
  actorUserId: number;
  amountFen: number;
  merchantId: number;
  reason: string;
}): Promise<void> {
  await client.query(`
    INSERT INTO merchant_manual_adjustment (
      id, merchant_id, idempotency_key, signed_amount_fen, reason, created_by_user_id, created_at
    ) VALUES ($1::uuid, $2::integer, $3::varchar, $4::bigint, $5::varchar, $6::integer, now())
  `, [randomUUID(), input.merchantId, `development-seed:${input.merchantId}`, input.amountFen, input.reason, input.actorUserId]);
  await client.query(`
    INSERT INTO merchant_withdrawable_balance (merchant_id, available_amount_fen, updated_at)
    VALUES ($1::integer, $2::bigint, now())
  `, [input.merchantId, input.amountFen]);
}

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  const rawCredentials = process.env.MERCHANT_API_KEYS_JSON;
  if (!databaseUrl || !rawCredentials) {
    throw new Error('DATABASE_URL and MERCHANT_API_KEYS_JSON are required for development seeding.');
  }
  assertLocalDevelopmentDatabase(databaseUrl);
  const credentials = z.array(credentialSchema).min(1).parse(JSON.parse(rawCredentials));
  const consoleSeed = consoleSeedSchema.parse({
    agentLogin: process.env.DEVELOPMENT_SEED_AGENT_LOGIN,
    agentPassword: process.env.DEVELOPMENT_SEED_AGENT_PASSWORD,
    merchantLogin: process.env.DEVELOPMENT_SEED_MERCHANT_LOGIN,
    merchantPassword: process.env.DEVELOPMENT_SEED_MERCHANT_PASSWORD,
    platformLogin: process.env.DEVELOPMENT_SEED_PLATFORM_LOGIN,
    platformPassword: process.env.DEVELOPMENT_SEED_PLATFORM_PASSWORD,
  });
  await resetDevelopmentSchema(databaseUrl);
  await migrateDatabase(databaseUrl);

  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  const client = await pool.connect();
  try {
    const primaryCredential = credentials[0]!;
    const [platformPasswordHash, merchantPasswordHash, agentPasswordHash] = await Promise.all([
      hashConsolePassword(consoleSeed.platformPassword),
      hashConsolePassword(consoleSeed.merchantPassword),
      hashConsolePassword(consoleSeed.agentPassword),
    ]);
    await client.query('BEGIN');
    try {
      const activeAgent = await client.query<{ id: number }>(`
        INSERT INTO agent (agent_no, display_name, parent_agent_id, status)
        VALUES ('agt_dev_primary', '开发测试主代理', NULL, 'active')
        RETURNING id
      `);
      const activeAgentId = activeAgent.rows[0]?.id;
      if (!activeAgentId) throw new Error('Development active agent could not be provisioned.');
      await client.query(`
        INSERT INTO agent (agent_no, display_name, parent_agent_id, status)
        VALUES
          ('agt_dev_suspended', '开发测试停用代理', NULL, 'suspended'),
          ('agt_dev_archived', '开发测试归档代理', NULL, 'archived')
      `);

      await insertSeedMerchant(client, { id: 10001, displayName: '开发测试商户（正常且可代付）', status: 'active', payoutEnabled: true, agentId: activeAgentId });
      await insertSeedMerchant(client, { id: 10002, displayName: '开发测试商户（正常且禁用代付）', status: 'active', payoutEnabled: false, agentId: activeAgentId });
      await insertSeedMerchant(client, { id: 10003, displayName: '开发测试商户（已暂停）', status: 'suspended', payoutEnabled: false, agentId: activeAgentId });
      await insertSeedMerchant(client, { id: 10004, displayName: '开发测试商户（待启用）', status: 'pending', payoutEnabled: false });
      await insertSeedMerchant(client, { id: 10005, displayName: '开发测试商户（已归档）', status: 'archived', payoutEnabled: false });

      const product = await client.query<{ id: string }>(`
        INSERT INTO product (id, product_code, display_name, payment_method, status)
        VALUES ($1::uuid, 'dev_cny_qr', '开发测试二维码收款', 'qr', 'active')
        RETURNING id
      `, [randomUUID()]);
      const productId = product.rows[0]?.id;
      if (!productId) throw new Error('Development product could not be provisioned.');
      await client.query(`
        INSERT INTO product (id, product_code, display_name, payment_method, status)
        VALUES ($1::uuid, 'dev_disabled_qr', '开发测试停用产品', 'qr', 'suspended')
      `, [randomUUID()]);
      await client.query(`
        INSERT INTO merchant_product (id, merchant_id, product_id, min_amount_fen, max_amount_fen, status)
        VALUES ($1::uuid, 10001, $2::uuid, 100, 100000000, 'active')
      `, [randomUUID(), productId]);

      await client.query(`
        INSERT INTO merchant_app (id, merchant_id, app_id, display_name, api_key_hash, signing_key_version, status)
        VALUES ($1::uuid, 10001, 'dev_10001', '开发测试商户应用', $2::text, 'md5-v1', 'active')
      `, [randomUUID(), digestApiKey(primaryCredential.apiKey)]);

      const platformUserId = await upsertSeedUser(client, {
        displayName: '开发测试超级管理员',
        loginName: consoleSeed.platformLogin,
        passwordHash: platformPasswordHash,
        subjectType: 'platform',
      });
      const merchantUserId = await upsertSeedUser(client, {
        displayName: '开发测试商户管理员',
        loginName: consoleSeed.merchantLogin,
        merchantId: 10001,
        passwordHash: merchantPasswordHash,
        subjectType: 'merchant',
      });
      const agentUserId = await upsertSeedUser(client, {
        agentId: activeAgentId,
        displayName: '开发测试主代理管理员',
        loginName: consoleSeed.agentLogin,
        passwordHash: agentPasswordHash,
        subjectType: 'agent',
      });

      const superAdminRoleId = await roleId(client, 'platform.super_admin');
      const merchantOwnerRoleId = await roleId(client, 'merchant.owner');
      const agentOwnerRoleId = await roleId(client, 'agent.owner');
      await replaceSeedUserRole(client, { actorUserId: platformUserId, roleId: superAdminRoleId, userId: platformUserId });
      await replaceSeedUserRole(client, { actorUserId: platformUserId, roleId: merchantOwnerRoleId, userId: merchantUserId });
      await replaceSeedUserRole(client, { actorUserId: platformUserId, roleId: agentOwnerRoleId, userId: agentUserId });

      await insertBalanceAdjustment(client, { actorUserId: platformUserId, merchantId: 10001, amountFen: 256_800, reason: '开发测试初始余额入账' });
      await insertBalanceAdjustment(client, { actorUserId: platformUserId, merchantId: 10002, amountFen: 88_000, reason: '开发测试初始余额入账' });
      await insertBalanceAdjustment(client, { actorUserId: platformUserId, merchantId: 10003, amountFen: -12_500, reason: '开发测试负余额场景' });

      await recordSeedAudit(client, { actorUserId: platformUserId, loginName: consoleSeed.platformLogin, resourceId: platformUserId, subjectType: 'platform' });
      await recordSeedAudit(client, { actorUserId: platformUserId, loginName: consoleSeed.merchantLogin, resourceId: merchantUserId, subjectType: 'merchant' });
      await recordSeedAudit(client, { actorUserId: platformUserId, loginName: consoleSeed.agentLogin, resourceId: agentUserId, subjectType: 'agent' });
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  } finally {
    client.release();
    await pool.end();
  }

  process.stdout.write('Development schema reset and seeded: 5 merchants across four states, 3 agents across three states, balances with immutable adjustment flows, and MFA-unbound platform/merchant/agent accounts.\n');
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.stack ?? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
