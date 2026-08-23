import { Injectable } from '@nestjs/common';

import { uuidv7 } from '../core/uuidv7';
import { PostgresService, PostgresTransaction } from '../persistence/postgres.service';

export type ManageMerchantStatus = 'active' | 'archived' | 'pending' | 'suspended';
export type ManageMerchantApplicationStatus = 'active' | 'revoked' | 'suspended';
export type ManageMerchantProductStatus = 'active' | 'archived' | 'suspended';

export interface ManageMerchantCatalogItem {
  id: string;
  merchantNo: string;
  displayName: string;
  availableAmountFen: number;
  status: ManageMerchantStatus;
  payoutEnabled: boolean;
  agentNo?: string;
  agentDisplayName?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ManageMerchantApplicationCatalogItem {
  credentialVersion: number;
  id: string;
  appId: string;
  displayName: string;
  signingKeyVersion: string;
  status: ManageMerchantApplicationStatus;
  createdAt: string;
  updatedAt: string;
}

export interface ManageMerchantProductCatalogItem {
  id: string;
  productCode: string;
  displayName: string;
  paymentMethod: string;
  status: ManageMerchantProductStatus;
  minAmountFen: number;
  maxAmountFen?: number;
  pricing?: {
    version: number;
    merchantRateBps: number;
    merchantFixedFeeFen: number;
    roundingMode: 'ceiling' | 'floor' | 'half_up';
    effectiveFrom: string;
  };
}

interface ManageMerchantCatalogRow {
  id: number;
  merchant_no: string;
  display_name: string;
  available_amount_fen: string;
  status: ManageMerchantStatus;
  payout_enabled: boolean;
  agent_no: string | null;
  agent_display_name: string | null;
  created_at: Date;
  updated_at: Date;
}

interface ManageMerchantApplicationCatalogRow {
  credential_version: number;
  id: string;
  app_id: string;
  display_name: string;
  signing_key_version: string;
  status: ManageMerchantApplicationStatus;
  created_at: Date;
  updated_at: Date;
}

interface ManageMerchantProductCatalogRow {
  id: string;
  product_code: string;
  display_name: string;
  payment_method: string;
  status: ManageMerchantProductStatus;
  min_amount_fen: string;
  max_amount_fen: string | null;
  pricing_version: number | null;
  merchant_rate_bps: number | null;
  merchant_fixed_fee_fen: string | null;
  rounding_mode: 'ceiling' | 'floor' | 'half_up' | null;
  effective_from: Date | null;
}

export interface ManageMerchantPrimaryUser {
  id: string;
  loginName: string;
  mfaRequired: boolean;
}

export interface ManageMerchantOnboardingResult {
  application: ManageMerchantApplicationCatalogItem;
  merchant: ManageMerchantCatalogItem;
  primaryUser: ManageMerchantPrimaryUser;
}

export class MerchantOnboardingConflictError extends Error {
  constructor(readonly code: 'CONSOLE_LOGIN_NAME_ALREADY_EXISTS' | 'MERCHANT_ONBOARDING_IDENTIFIER_CONFLICT') {
    super(code);
    this.name = 'MerchantOnboardingConflictError';
  }
}

export interface MerchantApplicationCredentialRecord {
  apiKeyCiphertext: Buffer | null;
  apiKeyEncryptionKeyId: string | null;
  apiKeyInitializationVector: Buffer | null;
  apiKeyAuthenticationTag: Buffer | null;
  application: ManageMerchantApplicationCatalogItem;
  signingKeyCiphertext: Buffer | null;
  signingKeyEncryptionKeyId: string | null;
  signingKeyInitializationVector: Buffer | null;
  signingKeyAuthenticationTag: Buffer | null;
}

interface MerchantApplicationCredentialRow extends ManageMerchantApplicationCatalogRow {
  api_key_ciphertext: Buffer | null;
  api_key_encryption_key_id: string | null;
  api_key_iv: Buffer | null;
  api_key_tag: Buffer | null;
  signing_key_ciphertext: Buffer | null;
  signing_key_encryption_key_id: string | null;
  signing_key_iv: Buffer | null;
  signing_key_tag: Buffer | null;
}

function asSafeFen(value: string, allowNegative = false): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || (!allowNegative && parsed < 0)) {
    throw new Error('Database returned an unsafe fen amount.');
  }
  return parsed;
}

function merchantFromRow(row: ManageMerchantCatalogRow): ManageMerchantCatalogItem {
  return {
    id: String(row.id),
    merchantNo: row.merchant_no,
    displayName: row.display_name,
    availableAmountFen: asSafeFen(row.available_amount_fen, true),
    status: row.status,
    payoutEnabled: row.payout_enabled,
    ...(row.agent_no && row.agent_display_name ? {
      agentNo: row.agent_no,
      agentDisplayName: row.agent_display_name,
    } : {}),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function applicationFromRow(row: ManageMerchantApplicationCatalogRow): ManageMerchantApplicationCatalogItem {
  return {
    credentialVersion: row.credential_version,
    id: row.id,
    appId: row.app_id,
    displayName: row.display_name,
    signingKeyVersion: row.signing_key_version,
    status: row.status,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function credentialFromRow(row: MerchantApplicationCredentialRow): MerchantApplicationCredentialRecord {
  return {
    apiKeyCiphertext: row.api_key_ciphertext,
    apiKeyEncryptionKeyId: row.api_key_encryption_key_id,
    apiKeyInitializationVector: row.api_key_iv,
    apiKeyAuthenticationTag: row.api_key_tag,
    application: applicationFromRow(row),
    signingKeyCiphertext: row.signing_key_ciphertext,
    signingKeyEncryptionKeyId: row.signing_key_encryption_key_id,
    signingKeyInitializationVector: row.signing_key_iv,
    signingKeyAuthenticationTag: row.signing_key_tag,
  };
}

function productFromRow(row: ManageMerchantProductCatalogRow): ManageMerchantProductCatalogItem {
  const hasPricing = row.pricing_version !== null
    && row.merchant_rate_bps !== null
    && row.merchant_fixed_fee_fen !== null
    && row.rounding_mode !== null
    && row.effective_from !== null;
  return {
    id: row.id,
    productCode: row.product_code,
    displayName: row.display_name,
    paymentMethod: row.payment_method,
    status: row.status,
    minAmountFen: asSafeFen(row.min_amount_fen),
    maxAmountFen: row.max_amount_fen === null ? undefined : asSafeFen(row.max_amount_fen),
    ...(hasPricing ? {
      pricing: {
        version: row.pricing_version!,
        merchantRateBps: row.merchant_rate_bps!,
        merchantFixedFeeFen: asSafeFen(row.merchant_fixed_fee_fen!),
        roundingMode: row.rounding_mode!,
        effectiveFrom: row.effective_from!.toISOString(),
      },
    } : {}),
  };
}

@Injectable()
export class ManageMerchantCatalogRepository {
  constructor(private readonly postgres: PostgresService) {}

  async list(input: {
    afterMerchantNo?: string;
    limit: number;
    merchantNo?: string;
    status?: ManageMerchantStatus;
  }): Promise<readonly ManageMerchantCatalogItem[]> {
    const rows = await this.postgres.query<ManageMerchantCatalogRow>(`
      SELECT merchant.id, merchant.merchant_no, merchant.display_name, merchant.status,
             merchant.payout_enabled, merchant.created_at, merchant.updated_at,
             agent.agent_no, agent.display_name AS agent_display_name,
             COALESCE(merchant_withdrawable_balance.available_amount_fen, 0)::text AS available_amount_fen
      FROM merchant
      LEFT JOIN agent ON agent.id = merchant.agent_id
      LEFT JOIN merchant_withdrawable_balance ON merchant_withdrawable_balance.merchant_id = merchant.id
      WHERE ($1::varchar IS NULL OR merchant.status = $1)
        AND ($2::varchar IS NULL OR merchant.merchant_no = $2)
        AND ($3::integer IS NULL OR merchant.id > $3::integer)
      ORDER BY merchant.id ASC
      LIMIT $4
    `, [input.status ?? null, input.merchantNo ?? null, input.afterMerchantNo ?? null, input.limit]);
    return rows.map(merchantFromRow);
  }

  async find(merchantId: string): Promise<ManageMerchantCatalogItem | undefined> {
    const rows = await this.postgres.query<ManageMerchantCatalogRow>(`
      SELECT merchant.id, merchant.merchant_no, merchant.display_name, merchant.status,
             merchant.payout_enabled, merchant.created_at, merchant.updated_at,
             agent.agent_no, agent.display_name AS agent_display_name,
             COALESCE(merchant_withdrawable_balance.available_amount_fen, 0)::text AS available_amount_fen
      FROM merchant
      LEFT JOIN agent ON agent.id = merchant.agent_id
      LEFT JOIN merchant_withdrawable_balance ON merchant_withdrawable_balance.merchant_id = merchant.id
      WHERE merchant.id = $1::integer
      LIMIT 1
    `, [merchantId]);
    const row = rows[0];
    return row ? merchantFromRow(row) : undefined;
  }

  async lockMerchant(merchantId: string, transaction: PostgresTransaction): Promise<ManageMerchantCatalogItem | undefined> {
    const rows = await transaction.query<ManageMerchantCatalogRow>(`
      SELECT merchant.id, merchant.merchant_no, merchant.display_name, merchant.status,
             merchant.payout_enabled, merchant.created_at, merchant.updated_at,
             agent.agent_no, agent.display_name AS agent_display_name,
             COALESCE(merchant_withdrawable_balance.available_amount_fen, 0)::text AS available_amount_fen
      FROM merchant
      LEFT JOIN agent ON agent.id = merchant.agent_id
      LEFT JOIN merchant_withdrawable_balance ON merchant_withdrawable_balance.merchant_id = merchant.id
      WHERE merchant.id = $1::integer
      FOR UPDATE OF merchant
    `, [merchantId]);
    const row = rows[0];
    return row ? merchantFromRow(row) : undefined;
  }

  async hasActiveAgent(transaction: PostgresTransaction, agentId: string): Promise<boolean> {
    const rows = await transaction.query<{ id: number }>(`
      SELECT id
      FROM agent
      WHERE id = $1::integer AND status = 'active'
      FOR KEY SHARE
    `, [agentId]);
    return rows[0] !== undefined;
  }

  async updateMerchant(
    transaction: PostgresTransaction,
    input: {
      agentId?: string | null;
      displayName?: string;
      merchantId: string;
      payoutEnabled?: boolean;
      status?: Extract<ManageMerchantStatus, 'active' | 'suspended'>;
    },
  ): Promise<ManageMerchantCatalogItem | undefined> {
    const rows = await transaction.query<ManageMerchantCatalogRow>(`
      UPDATE merchant
      SET display_name = COALESCE($2::varchar, display_name),
          status = COALESCE($3::varchar, status),
          payout_enabled = COALESCE($4::boolean, payout_enabled),
          agent_id = CASE WHEN $5::boolean THEN $6::integer ELSE agent_id END,
          updated_at = now()
      WHERE id = $1::integer
      RETURNING id, merchant_no, display_name, status, payout_enabled, created_at, updated_at,
                NULL::varchar AS agent_no, NULL::varchar AS agent_display_name, '0'::text AS available_amount_fen
    `, [
      input.merchantId,
      input.displayName ?? null,
      input.status ?? null,
      input.payoutEnabled ?? null,
      input.agentId !== undefined,
      input.agentId ?? null,
    ]);
    const updated = rows[0];
    if (!updated) return undefined;
    const merchant = await this.lockMerchant(String(updated.id), transaction);
    return merchant;
  }

  async revokeMerchantSessions(transaction: PostgresTransaction, merchantId: string): Promise<void> {
    await transaction.query(`
      UPDATE console_session
      SET revoked_at = now()
      FROM console_user
      WHERE console_session.user_id = console_user.id
        AND console_user.subject_type = 'merchant'
        AND console_user.merchant_id = $1::integer
        AND console_session.revoked_at IS NULL
    `, [merchantId]);
  }

  async recordMerchantUpdate(transaction: PostgresTransaction, input: {
    actorUserId: string;
    afterSummary: Record<string, unknown>;
    beforeSummary: Record<string, unknown>;
    merchantId: string;
    requestId: string;
    sourceIp?: string;
  }): Promise<void> {
    await transaction.query(`
      INSERT INTO audit_event (
        id, request_id, actor_user_id, merchant_id, action, resource_type, resource_id, source_ip,
        before_summary, after_summary, occurred_at
      ) VALUES (
        $1::uuid, $2::uuid, $3::integer, $4::integer, 'merchant.configuration_updated', 'merchant', $4::text,
        $5::inet, $6::jsonb, $7::jsonb, now()
      )
    `, [
      uuidv7(),
      input.requestId,
      input.actorUserId,
      input.merchantId,
      input.sourceIp ?? null,
      JSON.stringify(input.beforeSummary),
      JSON.stringify(input.afterSummary),
    ]);
  }

  async listApplications(input: {
    afterAppId?: string;
    limit: number;
    merchantId: string;
    status?: ManageMerchantApplicationStatus;
  }): Promise<readonly ManageMerchantApplicationCatalogItem[]> {
    const rows = await this.postgres.query<ManageMerchantApplicationCatalogRow>(`
      SELECT id, app_id, display_name, signing_key_version, credential_version, status, created_at, updated_at
      FROM merchant_app
      WHERE merchant_id = $1
        AND ($2::varchar IS NULL OR status = $2)
        AND ($3::varchar IS NULL OR app_id > $3)
      ORDER BY app_id ASC
      LIMIT $4
    `, [input.merchantId, input.status ?? null, input.afterAppId ?? null, input.limit]);
    return rows.map(applicationFromRow);
  }

  async createOnboardedMerchant(
    transaction: PostgresTransaction,
    input: {
      actorUserId: string;
      apiKeyCiphertext: Buffer;
      apiKeyEncryptionKeyId: string;
      apiKeyHash: string;
      apiKeyInitializationVector: Buffer;
      apiKeyAuthenticationTag: Buffer;
      applicationId: string;
      applicationIdValue: string;
      applicationName: string;
      displayName: string;
      loginName: string;
      merchantId: string;
      merchantNo: string;
      merchantOwnerRoleId: string;
      passwordHash: string;
      requestId: string;
      signingKeyCiphertext: Buffer;
      signingKeyEncryptionKeyId: string;
      signingKeyInitializationVector: Buffer;
      signingKeyAuthenticationTag: Buffer;
      sourceIp?: string;
    },
  ): Promise<ManageMerchantOnboardingResult> {
    const merchant = await transaction.query<ManageMerchantCatalogRow>(`
      INSERT INTO merchant (id, merchant_no, display_name, status, payout_enabled)
      VALUES ($1::integer, $2::varchar, $3::varchar, 'active', false)
      ON CONFLICT (id) DO NOTHING
      RETURNING id, merchant_no, display_name, status, payout_enabled, created_at, updated_at,
                NULL::varchar AS agent_no, NULL::varchar AS agent_display_name, '0'::text AS available_amount_fen
    `, [input.merchantId, input.merchantNo, input.displayName]);
    if (!merchant[0]) throw new MerchantOnboardingConflictError('MERCHANT_ONBOARDING_IDENTIFIER_CONFLICT');

    const application = await transaction.query<ManageMerchantApplicationCatalogRow>(`
      INSERT INTO merchant_app (
        id, merchant_id, app_id, display_name, api_key_hash, api_key_ciphertext, api_key_iv, api_key_tag,
        api_key_encryption_key_id, signing_key_ciphertext, signing_key_iv, signing_key_tag,
        signing_key_encryption_key_id, signing_key_version, credential_version, credentials_rotated_at, status
      ) VALUES (
        $1::uuid, $2::integer, $3::varchar, $4::varchar, $5::text, $6::bytea, $7::bytea, $8::bytea,
        $9::varchar, $10::bytea, $11::bytea, $12::bytea, $13::varchar, 'md5-v1', 1, now(), 'active'
      )
      RETURNING id, app_id, display_name, signing_key_version, credential_version, status, created_at, updated_at
    `, [
      input.applicationId,
      input.merchantId,
      input.applicationIdValue,
      input.applicationName,
      input.apiKeyHash,
      input.apiKeyCiphertext,
      input.apiKeyInitializationVector,
      input.apiKeyAuthenticationTag,
      input.apiKeyEncryptionKeyId,
      input.signingKeyCiphertext,
      input.signingKeyInitializationVector,
      input.signingKeyAuthenticationTag,
      input.signingKeyEncryptionKeyId,
    ]);
    if (!application[0]) throw new MerchantOnboardingConflictError('MERCHANT_ONBOARDING_IDENTIFIER_CONFLICT');

    const primaryUser = await transaction.query<{ id: number; login_name: string; mfa_required: boolean }>(`
      INSERT INTO console_user (
        login_name, display_name, subject_type, merchant_id, password_hash, status, mfa_required, password_changed_at
      ) VALUES ($1::varchar, $2::varchar, 'merchant', $3::integer, $4::text, 'active', true, now())
      ON CONFLICT (login_name) DO NOTHING
      RETURNING id, login_name, mfa_required
    `, [input.loginName, input.displayName, input.merchantId, input.passwordHash]);
    if (!primaryUser[0]) throw new MerchantOnboardingConflictError('CONSOLE_LOGIN_NAME_ALREADY_EXISTS');

    await transaction.query(`
      INSERT INTO user_role (user_id, role_id, granted_by)
      VALUES ($1::integer, $2::uuid, $3::integer)
    `, [primaryUser[0].id, input.merchantOwnerRoleId, input.actorUserId]);
    await transaction.query(`
      INSERT INTO audit_event (
        id, request_id, actor_user_id, merchant_id, action, resource_type, resource_id, source_ip, after_summary, occurred_at
      ) VALUES (
        $1::uuid, $2::uuid, $3::integer, $4::integer, 'merchant.onboarded', 'merchant', $4::text, $5::inet,
        jsonb_build_object(
          'merchantNo', $6::text,
          'applicationId', $7::uuid,
          'appId', $8::text,
          'primaryLoginName', $9::text,
          'credentialVersion', 1,
          'signingAlgorithm', 'md5'
        ), now()
      )
    `, [
      uuidv7(),
      input.requestId,
      input.actorUserId,
      input.merchantId,
      input.sourceIp ?? null,
      input.merchantNo,
      input.applicationId,
      input.applicationIdValue,
      input.loginName,
    ]);
    await transaction.query(`
      INSERT INTO audit_event (
        id, request_id, actor_user_id, merchant_id, action, resource_type, resource_id, source_ip, after_summary, occurred_at
      ) VALUES (
        $1::uuid, $2::uuid, $3::integer, $4::integer, 'merchant.app_credentials_provisioned', 'merchant_app', $5::text, $6::inet,
        jsonb_build_object('credentialVersion', 1, 'signingKeyVersion', 'md5-v1'), now()
      )
    `, [uuidv7(), input.requestId, input.actorUserId, input.merchantId, input.applicationId, input.sourceIp ?? null]);

    return {
      application: applicationFromRow(application[0]),
      merchant: merchantFromRow(merchant[0]),
      primaryUser: {
        id: String(primaryUser[0].id),
        loginName: primaryUser[0].login_name,
        mfaRequired: primaryUser[0].mfa_required,
      },
    };
  }

  async findMerchantOwnerRoleId(transaction: PostgresTransaction): Promise<string | undefined> {
    const rows = await transaction.query<{ id: string }>(`
      SELECT id
      FROM role
      WHERE code = 'merchant.owner' AND subject_type = 'merchant'
      LIMIT 1
    `);
    return rows[0]?.id;
  }

  async findApplicationCredentials(
    transaction: PostgresTransaction,
    input: { applicationId: string; merchantId: string; lock: boolean },
  ): Promise<MerchantApplicationCredentialRecord | undefined> {
    const rows = await transaction.query<MerchantApplicationCredentialRow>(`
      SELECT merchant_app.id, merchant_app.app_id, merchant_app.display_name, merchant_app.signing_key_version,
             merchant_app.credential_version, merchant_app.status, merchant_app.created_at, merchant_app.updated_at,
             merchant_app.api_key_ciphertext, merchant_app.api_key_iv, merchant_app.api_key_tag,
             merchant_app.api_key_encryption_key_id, merchant_app.signing_key_ciphertext, merchant_app.signing_key_iv,
             merchant_app.signing_key_tag, merchant_app.signing_key_encryption_key_id
      FROM merchant_app
      WHERE merchant_app.id = $1::uuid AND merchant_app.merchant_id = $2::integer
      ${input.lock ? 'FOR UPDATE' : ''}
    `, [input.applicationId, input.merchantId]);
    const row = rows[0];
    return row ? credentialFromRow(row) : undefined;
  }

  async rotateApplicationCredentials(
    transaction: PostgresTransaction,
    input: {
      actorUserId: string;
      apiKeyCiphertext: Buffer;
      apiKeyEncryptionKeyId: string;
      apiKeyHash: string;
      apiKeyInitializationVector: Buffer;
      apiKeyAuthenticationTag: Buffer;
      applicationId: string;
      credentialVersion: number;
      merchantId: string;
      requestId: string;
      signingKeyCiphertext: Buffer;
      signingKeyEncryptionKeyId: string;
      signingKeyInitializationVector: Buffer;
      signingKeyAuthenticationTag: Buffer;
      sourceIp?: string;
    },
  ): Promise<ManageMerchantApplicationCatalogItem | undefined> {
    const rows = await transaction.query<ManageMerchantApplicationCatalogRow>(`
      UPDATE merchant_app
      SET api_key_hash = $3::text,
          api_key_ciphertext = $4::bytea,
          api_key_iv = $5::bytea,
          api_key_tag = $6::bytea,
          api_key_encryption_key_id = $7::varchar,
          signing_key_ciphertext = $8::bytea,
          signing_key_iv = $9::bytea,
          signing_key_tag = $10::bytea,
          signing_key_encryption_key_id = $11::varchar,
          signing_key_version = $12::varchar,
          credential_version = $13::integer,
          credentials_rotated_at = now(),
          updated_at = now()
      WHERE id = $1::uuid AND merchant_id = $2::integer AND status = 'active'
      RETURNING id, app_id, display_name, signing_key_version, credential_version, status, created_at, updated_at
    `, [
      input.applicationId,
      input.merchantId,
      input.apiKeyHash,
      input.apiKeyCiphertext,
      input.apiKeyInitializationVector,
      input.apiKeyAuthenticationTag,
      input.apiKeyEncryptionKeyId,
      input.signingKeyCiphertext,
      input.signingKeyInitializationVector,
      input.signingKeyAuthenticationTag,
      input.signingKeyEncryptionKeyId,
      `md5-v${input.credentialVersion}`,
      input.credentialVersion,
    ]);
    const application = rows[0];
    if (!application) return undefined;
    await transaction.query(`
      INSERT INTO audit_event (
        id, request_id, actor_user_id, merchant_id, action, resource_type, resource_id, source_ip, after_summary, occurred_at
      ) VALUES (
        $1::uuid, $2::uuid, $3::integer, $4::integer, 'merchant.app_credentials_rotated', 'merchant_app', $5::text, $6::inet,
        jsonb_build_object('credentialVersion', $7::integer, 'signingKeyVersion', $8::text), now()
      )
    `, [
      uuidv7(),
      input.requestId,
      input.actorUserId,
      input.merchantId,
      input.applicationId,
      input.sourceIp ?? null,
      application.credential_version,
      application.signing_key_version,
    ]);
    return applicationFromRow(application);
  }

  async recordCredentialReveal(
    transaction: PostgresTransaction,
    input: {
      actorUserId: string;
      applicationId: string;
      credentialVersion: number;
      merchantId: string;
      requestId: string;
      sourceIp?: string;
    },
  ): Promise<void> {
    await transaction.query(`
      INSERT INTO audit_event (
        id, request_id, actor_user_id, merchant_id, action, resource_type, resource_id, source_ip, after_summary, occurred_at
      ) VALUES (
        $1::uuid, $2::uuid, $3::integer, $4::integer, 'merchant.app_credentials_revealed', 'merchant_app', $5::text, $6::inet,
        jsonb_build_object('credentialVersion', $7::integer), now()
      )
    `, [
      uuidv7(),
      input.requestId,
      input.actorUserId,
      input.merchantId,
      input.applicationId,
      input.sourceIp ?? null,
      input.credentialVersion,
    ]);
  }

  async listProducts(input: {
    afterProductCode?: string;
    limit: number;
    merchantId: string;
    status?: ManageMerchantProductStatus;
  }): Promise<readonly ManageMerchantProductCatalogItem[]> {
    const rows = await this.postgres.query<ManageMerchantProductCatalogRow>(`
      SELECT merchant_product.id, product.product_code, product.display_name, product.payment_method,
             merchant_product.status, merchant_product.min_amount_fen, merchant_product.max_amount_fen,
             pricing.version AS pricing_version, pricing.merchant_rate_bps,
             pricing.merchant_fixed_fee_fen, pricing.rounding_mode, pricing.effective_from
      FROM merchant_product
      INNER JOIN product ON product.id = merchant_product.product_id
      LEFT JOIN LATERAL (
        SELECT version, merchant_rate_bps, merchant_fixed_fee_fen, rounding_mode, effective_from
        FROM merchant_product_pricing_version
        WHERE merchant_product_id = merchant_product.id AND status = 'published'
        ORDER BY effective_from DESC, version DESC
        LIMIT 1
      ) AS pricing ON true
      WHERE merchant_product.merchant_id = $1
        AND ($2::varchar IS NULL OR merchant_product.status = $2)
        AND ($3::varchar IS NULL OR product.product_code > $3)
      ORDER BY product.product_code ASC
      LIMIT $4
    `, [input.merchantId, input.status ?? null, input.afterProductCode ?? null, input.limit]);
    return rows.map(productFromRow);
  }

  async allocateMerchantId(transaction: PostgresTransaction): Promise<string | undefined> {
    await transaction.query('SELECT pg_advisory_xact_lock(53010001)');
    const rows = await transaction.query<{ id: number }>(`
      WITH five_digit_candidate AS (
        SELECT candidate AS id
        FROM generate_series(10000, 19999) AS candidate
        WHERE NOT EXISTS (SELECT 1 FROM merchant WHERE merchant.id = candidate)
        ORDER BY random()
        LIMIT 1
      ),
      six_digit_candidate AS (
        SELECT candidate AS id
        FROM generate_series(100000, 199999) AS candidate
        WHERE NOT EXISTS (SELECT 1 FROM five_digit_candidate)
          AND NOT EXISTS (SELECT 1 FROM merchant WHERE merchant.id = candidate)
        ORDER BY random()
        LIMIT 1
      )
      SELECT id FROM five_digit_candidate
      UNION ALL
      SELECT id FROM six_digit_candidate
      LIMIT 1
    `);
    return rows[0] ? String(rows[0].id) : undefined;
  }
}
