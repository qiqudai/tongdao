import 'dotenv/config';

import { ConflictException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Pool } from 'pg';

import { createApplication } from '../src/app.factory';
import { ApplicationConfigService } from '../src/config/application-config';
import { hashConsolePassword } from '../src/console-access/console-password';
import { PostgresService } from '../src/persistence/postgres.service';
import { SettlementRequestContext, SettlementService } from '../src/settlement/settlement.service';
import { migrateDatabase } from '../scripts/migrate';
import { clearTestConsoleMfa, configureTestConsoleMfa, testMfaCode, testMfaKeyId, testMfaMaterial } from './console-mfa.fixture';

function testDatabaseUrl(): string {
  const databaseUrl = process.env.TEST_DATABASE_URL;
  if (!databaseUrl) throw new Error('TEST_DATABASE_URL is required for settlement tests.');
  const parsed = new URL(databaseUrl);
  if (!['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname) || !parsed.pathname.endsWith('_test')) {
    throw new Error('TEST_DATABASE_URL must target a local database whose name ends in _test.');
  }
  return databaseUrl;
}

describe('merchant withdrawal, manual refund, and Telegram settlement contract', () => {
  const databaseUrl = testDatabaseUrl();
  const pool = new Pool({ connectionString: databaseUrl, max: 4 });
  const postgres = new PostgresService({ value: { databaseUrl } } as ApplicationConfigService);
  const settlements = new SettlementService(postgres);
  const password = 'settlement-integration-password';
  let app: Awaited<ReturnType<typeof createApplication>>;
  let merchantId: string;
  let merchantUserId: string;
  let destinationCreatorId: string;
  let destinationApproverId: string;
  let transferRecorderId: string;
  let transferOperatorId: string;
  let refundOperatorId: string;
  let orderId: string;

  function context(userId: string, subjectType: 'merchant' | 'platform', merchantScope?: string): SettlementRequestContext {
    return {
      requestId: randomUUID(),
      sourceIp: '127.0.0.1',
      principal: {
        userId,
        loginName: `test_${userId.slice(0, 8)}`,
        subjectType,
        merchantId: merchantScope,
        permissionCodes: [],
        sessionId: randomUUID(),
        mfaVerifiedAt: new Date().toISOString(),
      },
    };
  }

  async function createPublishedDestination() {
    return settlements.configurePayoutDestination({
      merchantId,
      destinationRef: 'vault://settlement-test/merchant-destination',
      destinationFingerprint: 'a'.repeat(64),
      displayName: 'Merchant settlement destination',
      reason: 'Configure verified merchant settlement destination',
    }, context(destinationCreatorId, 'platform'));
  }

  async function login(loginName: string, subjectType: 'merchant' | 'platform'): Promise<string> {
    const prefix = subjectType === 'merchant' ? 'merchant' : 'manage';
    const response = await app.inject({
      method: 'POST',
      url: `/api/v1/${prefix}/auth/login`,
      payload: subjectType === 'merchant'
        ? { loginName, password, mfaCode: testMfaCode() }
        : { loginName, password, subjectType, mfaCode: testMfaCode() },
    });
    expect(response.statusCode).toBe(201);
    return (response.json() as { accessToken: string }).accessToken;
  }

  async function assertRecentMfa(accessToken: string): Promise<void> {
    await pool.query(
      'UPDATE console_session SET mfa_verified_at = now() WHERE token_hash = $1',
      [createHash('sha256').update(accessToken).digest('hex')],
    );
  }

  beforeAll(async () => {
    await migrateDatabase(databaseUrl);
    await pool.query(`
      TRUNCATE cold_data.order_event, cold_data.payment_order,
        console_user, merchant, agent RESTART IDENTITY CASCADE
    `);
  });

  beforeEach(async () => {
    await pool.query(`
      TRUNCATE archive_manifest, outbox_event, merchant_finance_entry, external_payout_record, settlement_application,
        merchant_manual_adjustment,
        merchant_payout_destination, collection_refund_record, merchant_withdrawable_balance,
        merchant_position_entry, channel_callback_event, order_event, payment_order_registry,
        payment_order, merchant_product_pricing_version, merchant_product, product,
        console_session, audit_event, role_permission, user_role, permission, role,
        merchant_app, console_user, merchant, agent RESTART IDENTITY CASCADE
    `);
    merchantId = '10001';
    merchantUserId = '1';
    destinationCreatorId = '2';
    destinationApproverId = '3';
    transferRecorderId = '4';
    transferOperatorId = '5';
    refundOperatorId = '6';
    const appId = randomUUID();
    const productId = randomUUID();
    const merchantProductId = randomUUID();
    const pricingId = randomUUID();
    orderId = randomUUID();
    const eventId = randomUUID();
    const now = new Date();
    const mfaMaterial = testMfaMaterial();
    await pool.query(`
      INSERT INTO merchant (id, merchant_no, display_name, status, payout_enabled)
      VALUES ($1, $2, 'Settlement test merchant', 'active', true)
    `, [merchantId, merchantId]);
    const passwordHash = await hashConsolePassword(password);
    await pool.query(`
      INSERT INTO console_user (
        id, login_name, subject_type, merchant_id, password_hash, status, mfa_status,
        mfa_secret_ciphertext, mfa_secret_iv, mfa_secret_tag, mfa_encryption_key_id, mfa_enabled_at
      )
      VALUES
        ($1, 'settlement_merchant', 'merchant', $7, $8, 'active', 'enabled', $9, $10, $11, $12, now()),
        ($2, 'destination_creator', 'platform', NULL, $8, 'active', 'enabled', $9, $10, $11, $12, now()),
        ($3, 'destination_approver', 'platform', NULL, $8, 'active', 'enabled', $9, $10, $11, $12, now()),
        ($4, 'transfer_recorder', 'platform', NULL, $8, 'active', 'enabled', $9, $10, $11, $12, now()),
        ($5, 'transfer_operator', 'platform', NULL, $8, 'active', 'enabled', $9, $10, $11, $12, now()),
        ($6, 'refund_operator', 'platform', NULL, $8, 'active', 'enabled', $9, $10, $11, $12, now())
    `, [
      merchantUserId,
      destinationCreatorId,
      destinationApproverId,
      transferRecorderId,
      transferOperatorId,
      refundOperatorId,
      merchantId,
      passwordHash,
      mfaMaterial.ciphertext,
      mfaMaterial.initializationVector,
      mfaMaterial.authenticationTag,
      testMfaKeyId,
    ]);
    const merchantRoleId = randomUUID();
    const creatorRoleId = randomUUID();
    const approverRoleId = randomUUID();
    const transferRecorderRoleId = randomUUID();
    const transferRoleId = randomUUID();
    const refundRoleId = randomUUID();
    await pool.query(`
      INSERT INTO role (id, code, display_name, subject_type) VALUES
        ($1, 'merchant.settlement', 'Merchant settlement', 'merchant'),
        ($2, 'platform.destination_creator', 'Payout destination creator', 'platform'),
        ($3, 'platform.destination_approver', 'Payout destination approver', 'platform'),
        ($4, 'platform.transfer_recorder', 'Transfer recorder', 'platform'),
        ($5, 'platform.transfer_confirmer', 'Transfer confirmer', 'platform'),
        ($6, 'platform.refund_operator', 'Refund operator', 'platform')
    `, [merchantRoleId, creatorRoleId, approverRoleId, transferRecorderRoleId, transferRoleId, refundRoleId]);
    await pool.query(`INSERT INTO permission (code, display_name) VALUES
      ('merchant:payout:read', 'Read merchant payout balance'),
      ('merchant:payout:withdraw', 'Request merchant withdrawal'),
      ('settlement:application:approve', 'Approve settlement applications'),
      ('settlement:application:cancel', 'Cancel settlement applications'),
      ('settlement:application:reject', 'Reject settlement applications'),
      ('settlement:destination:configure', 'Configure payout destination'),
      ('settlement:read', 'Read settlement operations'),
      ('settlement:transfer:record', 'Record external transfer'),
      ('settlement:transfer:confirm', 'Confirm external transfer'),
      ('settlement:refund:write', 'Record collection refund'),
      ('settlement:adjustment:write', 'Record merchant manual adjustment')`);
    await pool.query(`
      INSERT INTO user_role (user_id, role_id) VALUES
        ($1, $7), ($2, $8), ($3, $9), ($4, $10), ($5, $11), ($6, $12)
    `, [merchantUserId, destinationCreatorId, destinationApproverId, transferRecorderId, transferOperatorId, refundOperatorId,
      merchantRoleId, creatorRoleId, approverRoleId, transferRecorderRoleId, transferRoleId, refundRoleId]);
    await pool.query(`
      INSERT INTO role_permission (role_id, permission_code) VALUES
        ($1, 'merchant:payout:read'), ($1, 'merchant:payout:withdraw'),
        ($2, 'settlement:destination:configure'),
        ($3, 'settlement:transfer:record'),
        ($4, 'settlement:read'), ($4, 'settlement:application:approve'),
        ($4, 'settlement:application:cancel'), ($4, 'settlement:application:reject'),
        ($4, 'settlement:transfer:confirm'),
        ($5, 'settlement:refund:write'), ($5, 'settlement:adjustment:write')
    `, [merchantRoleId, creatorRoleId, transferRecorderRoleId, transferRoleId, refundRoleId]);
    await pool.query(`
      INSERT INTO merchant_app (id, merchant_id, app_id, display_name, api_key_hash, signing_key_version, status)
      VALUES ($1, $2, 'settlement-app', 'Settlement test application', repeat('a', 64), 'v1', 'active')
    `, [appId, merchantId]);
    await pool.query(`
      INSERT INTO product (id, product_code, display_name, payment_method, status)
      VALUES ($1, 'settlement-test-product', 'Settlement test product', 'scan', 'active')
    `, [productId]);
    await pool.query(`
      INSERT INTO merchant_product (id, merchant_id, product_id, min_amount_fen, max_amount_fen, status)
      VALUES ($1, $2, $3, 1, 1000000, 'active')
    `, [merchantProductId, merchantId, productId]);
    await pool.query(`
      INSERT INTO merchant_product_pricing_version (
        id, merchant_product_id, version, merchant_rate_bps, merchant_fixed_fee_fen,
        rounding_mode, effective_from, status, created_by_user_id, published_by_user_id, published_at
      ) VALUES ($1, $2, 1, 1500, 0, 'half_up', $3, 'published', $4, $5, $3)
    `, [pricingId, merchantProductId, now, destinationCreatorId, destinationApproverId]);
    await pool.query(`
      INSERT INTO payment_order_registry (order_id, merchant_id, app_id, merchant_order_no, request_fingerprint)
      VALUES ($1, $2, $3, 'settlement-order-001', repeat('b', 64))
    `, [orderId, merchantId, appId]);
    await pool.query(`
      INSERT INTO payment_order (
        id, created_at, merchant_id, app_id, merchant_order_no, product_code, amount_fen, currency,
        notify_url, order_status, notification_status, reconciliation_status, repair_status, updated_at,
        product_id, merchant_pricing_version_id, merchant_rate_bps, merchant_fixed_fee_fen,
        merchant_rounding_mode, merchant_fee_fen, merchant_settlement_fen
      ) VALUES (
        $1, $2, $3, $4, 'settlement-order-001', 'settlement-test-product', 10000, 'CNY',
        'https://merchant.example.test/notify', 'paid', 'pending', 'not_started', 'none', $2,
        $5, $6, 1500, 0, 'half_up', 1500, 8500
      )
    `, [orderId, now, merchantId, appId, productId, pricingId]);
    await pool.query(`
      INSERT INTO order_event (id, order_id, merchant_id, event_type, from_status, to_status, source, payload, occurred_at)
      VALUES ($1, $2, $3, 'channel_callback_paid', 'awaiting_payment', 'paid', 'test_fixture', '{}'::jsonb, $4)
    `, [eventId, orderId, merchantId, now]);
    await pool.query(`
      INSERT INTO merchant_position_entry (
        id, merchant_id, source_order_type, source_order_id, position_side,
        entry_type, signed_amount_fen, source_event_id, occurred_at, created_at
      ) VALUES ($1, $2, 'collection', $3, 'platform_owes_merchant', 'collection_settlement', 8500, $4, $5, $5)
    `, [randomUUID(), merchantId, orderId, eventId, now]);
    await pool.query(`
      INSERT INTO merchant_withdrawable_balance (merchant_id, available_amount_fen, updated_at)
      VALUES ($1, 8500, $2)
    `, [merchantId, now]);
    process.env.NODE_ENV = 'test';
    process.env.APP_MODE = 'all';
    process.env.METRICS_TOKEN = 'settlement-integration-metrics-token-long-enough';
    configureTestConsoleMfa();
    process.env.MERCHANT_API_KEYS_JSON = JSON.stringify([{
      merchantId: `settlement-${merchantId}`,
      apiKey: 'settlement-integration-api-key-long-enough',
    }]);
    app = await createApplication(false, 'all');
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    delete process.env.APP_MODE;
    delete process.env.MERCHANT_API_KEYS_JSON;
    clearTestConsoleMfa();
  });

  afterAll(async () => {
    await postgres.onApplicationShutdown();
    await pool.end();
  });

  it('reserves a settlement request, requires approval, then permits one manual confirmation without voucher input', async () => {
    const destination = await createPublishedDestination();
    const withdrawal = await settlements.requestWithdrawal({
      withdrawalNo: 'withdrawal-001', payoutDestinationId: destination.id, amountFen: 6000,
      reason: 'Merchant requests a settlement withdrawal',
    }, context(merchantUserId, 'merchant', merchantId));
    expect(withdrawal).toMatchObject({ state: 'pending_approval', amountFen: 6000, approvedAt: null, idempotentReplay: false });
    await expect(settlements.requestWithdrawal({
      withdrawalNo: 'withdrawal-001', payoutDestinationId: destination.id, amountFen: 6000,
      reason: 'Merchant safely retries the same withdrawal',
    }, context(merchantUserId, 'merchant', merchantId))).resolves.toMatchObject({ id: withdrawal.id, idempotentReplay: true });
    expect(await settlements.availableBalanceForMerchant(context(merchantUserId, 'merchant', merchantId).principal))
      .toEqual({ merchantId, availableAmountFen: 2500 });
    const reserveEntries = await pool.query<{
      entry_type: string;
      signed_amount_fen: string;
      balance_before_fen: string;
      balance_after_fen: string;
      reference_type: string;
      reference_id: string;
      reference_no: string;
    }>(`
      SELECT entry_type, signed_amount_fen, balance_before_fen, balance_after_fen,
             reference_type, reference_id, reference_no
      FROM merchant_finance_entry
      WHERE reference_id = $1
    `, [withdrawal.id]);
    expect(reserveEntries.rows).toEqual([{
      entry_type: 'withdrawal_reserve_debit',
      signed_amount_fen: '-6000',
      balance_before_fen: '8500',
      balance_after_fen: '2500',
      reference_type: 'settlement_application',
      reference_id: withdrawal.id,
      reference_no: 'withdrawal-001',
    }]);

    await expect(settlements.confirmManualTransfer(withdrawal.id, context(transferOperatorId, 'platform'))).rejects.toMatchObject({
      response: { code: 'SETTLEMENT_APPLICATION_TRANSFER_STATE_INVALID' },
    });
    const approved = await settlements.approveWithdrawal(withdrawal.id, context(transferOperatorId, 'platform'));
    expect(approved).toMatchObject({ id: withdrawal.id, state: 'approved', idempotentReplay: false });
    const confirmation = await settlements.confirmManualTransfer(withdrawal.id, context(transferOperatorId, 'platform'));
    expect(confirmation).toEqual({
      applicationId: withdrawal.id,
      state: 'manual_transfer_confirmed',
      idempotentReplay: false,
    });
    await expect(settlements.confirmManualTransfer(withdrawal.id, context(transferOperatorId, 'platform')))
      .resolves.toMatchObject({ idempotentReplay: true });
    await expect(settlements.cancelWithdrawal(withdrawal.id, 'Withdrawal is already confirmed externally.', context(transferOperatorId, 'platform'))).rejects.toMatchObject({
      response: { code: 'SETTLEMENT_APPLICATION_CANCELLATION_STATE_INVALID' },
    });
  });

  it('releases a reserved settlement balance on cancellation and enforces the 12-hour approved cancellation window', async () => {
    const destination = await createPublishedDestination();
    const pending = await settlements.requestWithdrawal({
      withdrawalNo: 'withdrawal-pending-cancel', payoutDestinationId: destination.id, amountFen: 2000,
      reason: 'Merchant requests a cancellation test settlement',
    }, context(merchantUserId, 'merchant', merchantId));
    const pendingCancellationReason = 'Merchant requested withdrawal cancellation before approval.';
    await expect(settlements.cancelWithdrawal(pending.id, pendingCancellationReason, context(transferOperatorId, 'platform')))
      .resolves.toMatchObject({ state: 'cancelled', idempotentReplay: false });
    expect((await pool.query<{ cancellation_reason: string }>(
      'SELECT cancellation_reason FROM settlement_application WHERE id = $1',
      [pending.id],
    )).rows).toEqual([{ cancellation_reason: pendingCancellationReason }]);
    await expect(settlements.cancelWithdrawal(pending.id, 'A replay must not overwrite the recorded cancellation reason.', context(transferOperatorId, 'platform')))
      .resolves.toMatchObject({ state: 'cancelled', idempotentReplay: true });
    expect((await pool.query<{ cancellation_reason: string }>(
      'SELECT cancellation_reason FROM settlement_application WHERE id = $1',
      [pending.id],
    )).rows).toEqual([{ cancellation_reason: pendingCancellationReason }]);
    expect(await settlements.availableBalanceForMerchant(context(merchantUserId, 'merchant', merchantId).principal))
      .toEqual({ merchantId, availableAmountFen: 8500 });
    const pendingEntries = await pool.query<{
      entry_type: string;
      signed_amount_fen: string;
      balance_before_fen: string;
      balance_after_fen: string;
      reference_no: string;
    }>(`
      SELECT entry_type, signed_amount_fen, balance_before_fen, balance_after_fen, reference_no
      FROM merchant_finance_entry
      WHERE reference_id = $1
      ORDER BY created_at ASC, id ASC
    `, [pending.id]);
    expect(pendingEntries.rows).toEqual([
      {
        entry_type: 'withdrawal_reserve_debit',
        signed_amount_fen: '-2000',
        balance_before_fen: '8500',
        balance_after_fen: '6500',
        reference_no: 'withdrawal-pending-cancel',
      },
      {
        entry_type: 'withdrawal_release_credit',
        signed_amount_fen: '2000',
        balance_before_fen: '6500',
        balance_after_fen: '8500',
        reference_no: 'withdrawal-pending-cancel',
      },
    ]);

    const expired = await settlements.requestWithdrawal({
      withdrawalNo: 'withdrawal-expired-cancel', payoutDestinationId: destination.id, amountFen: 2000,
      reason: 'Merchant requests an approval window test settlement',
    }, context(merchantUserId, 'merchant', merchantId));
    await settlements.approveWithdrawal(expired.id, context(transferOperatorId, 'platform'));
    await pool.query(`UPDATE settlement_application SET approved_at = now() - interval '12 hours 1 second' WHERE id = $1`, [expired.id]);
    await expect(settlements.cancelWithdrawal(expired.id, 'Approved cancellation is outside the allowed time window.', context(transferOperatorId, 'platform'))).rejects.toMatchObject({
      response: { code: 'SETTLEMENT_APPLICATION_CANCELLATION_WINDOW_EXPIRED' },
    });

    const cancellable = await settlements.requestWithdrawal({
      withdrawalNo: 'withdrawal-approved-cancel', payoutDestinationId: destination.id, amountFen: 1000,
      reason: 'Merchant requests a cancellable approved settlement',
    }, context(merchantUserId, 'merchant', merchantId));
    await settlements.approveWithdrawal(cancellable.id, context(transferOperatorId, 'platform'));
    await expect(settlements.cancelWithdrawal(cancellable.id, 'Approved settlement must be cancelled before external payout.', context(transferOperatorId, 'platform')))
      .resolves.toMatchObject({ state: 'cancelled', idempotentReplay: false });
  });

  it('rejects a pending withdrawal exactly once, releases its reserve, and keeps platform-only notes out of merchant reads', async () => {
    const destination = await createPublishedDestination();
    const withdrawal = await settlements.requestWithdrawal({
      withdrawalNo: 'withdrawal-pending-rejection', payoutDestinationId: destination.id, amountFen: 2000,
      reason: 'Merchant requests a rejection state test settlement',
    }, context(merchantUserId, 'merchant', merchantId));
    const attempts = [
      {
        internalNote: 'Internal verification record A is for platform finance only.',
        reason: 'The submitted beneficiary verification is incomplete.',
      },
      {
        internalNote: 'Internal verification record B must not replace the first decision.',
        reason: 'A concurrent rejection must not replace the first reason.',
      },
    ];
    const results = await Promise.all(attempts.map((input) => settlements.rejectWithdrawal(
      withdrawal.id,
      input,
      context(transferOperatorId, 'platform'),
    )));
    expect(results.map((result) => result.idempotentReplay).sort()).toEqual([false, true]);
    const winningInput = attempts[results.findIndex((result) => !result.idempotentReplay)]!;

    const rejected = await pool.query<{
      rejected_at: Date | null;
      rejected_by_user_id: number;
      rejection_internal_note: string | null;
      rejection_reason: string;
      state: string;
    }>(`
      SELECT state, rejected_at, rejected_by_user_id, rejection_reason, rejection_internal_note
      FROM settlement_application WHERE id = $1
    `, [withdrawal.id]);
    expect(rejected.rows).toEqual([{
      state: 'rejected',
      rejected_at: expect.any(Date),
      rejected_by_user_id: Number(transferOperatorId),
      rejection_reason: winningInput.reason,
      rejection_internal_note: winningInput.internalNote,
    }]);
    expect(await settlements.availableBalanceForMerchant(context(merchantUserId, 'merchant', merchantId).principal))
      .toEqual({ merchantId, availableAmountFen: 8500 });

    const entries = await pool.query<{
      entry_type: string;
      id: string;
      idempotency_key: string;
      signed_amount_fen: string;
    }>(`
      SELECT id, entry_type, signed_amount_fen, idempotency_key
      FROM merchant_finance_entry
      WHERE reference_id = $1
      ORDER BY created_at ASC, id ASC
    `, [withdrawal.id]);
    expect(entries.rows).toHaveLength(2);
    expect(entries.rows.map(({ entry_type, signed_amount_fen }) => ({ entry_type, signed_amount_fen }))).toEqual([
      { entry_type: 'withdrawal_reserve_debit', signed_amount_fen: '-2000' },
      { entry_type: 'withdrawal_release_credit', signed_amount_fen: '2000' },
    ]);
    const releaseEntry = entries.rows.find((entry) => entry.entry_type === 'withdrawal_release_credit');
    expect(releaseEntry).toMatchObject({ idempotency_key: `withdrawal-release:${withdrawal.id}` });

    const audit = await pool.query<{
      after_summary: { releaseLedgerEntryId: string };
      reason: string;
      source_ip: string;
    }>(`
      SELECT reason, source_ip::text AS source_ip, after_summary
      FROM audit_event
      WHERE action = 'settlement.withdrawal_rejected' AND resource_id = $1
    `, [withdrawal.id]);
    expect(audit.rows).toEqual([{
      reason: winningInput.reason,
      source_ip: expect.stringMatching(/^127\.0\.0\.1/),
      after_summary: expect.objectContaining({ releaseLedgerEntryId: releaseEntry?.id }),
    }]);

    const merchantRead = await settlements.withdrawalsForMerchant({
      limit: 20,
      principal: context(merchantUserId, 'merchant', merchantId).principal,
      state: 'rejected',
    });
    expect(merchantRead.items).toMatchObject([{
      id: withdrawal.id,
      rejectedAt: expect.any(String),
      rejectionReason: winningInput.reason,
      state: 'rejected',
    }]);
    expect(merchantRead.items[0]).not.toHaveProperty('rejectionInternalNote');
    const platformRead = await settlements.settlementsForPlatform({ limit: 20, state: 'rejected' });
    expect(platformRead).toMatchObject([{
      id: withdrawal.id,
      rejectedAt: expect.any(String),
      rejectionInternalNote: winningInput.internalNote,
      rejectionReason: winningInput.reason,
      state: 'rejected',
    }]);

    await expect(settlements.approveWithdrawal(withdrawal.id, context(transferOperatorId, 'platform')))
      .rejects.toMatchObject({ response: { code: 'SETTLEMENT_APPLICATION_APPROVAL_STATE_INVALID' } });
    await expect(settlements.cancelWithdrawal(withdrawal.id, 'A rejected withdrawal cannot be cancelled again.', context(transferOperatorId, 'platform')))
      .rejects.toMatchObject({ response: { code: 'SETTLEMENT_APPLICATION_CANCELLATION_STATE_INVALID' } });
    await expect(pool.query(`
      UPDATE settlement_application SET rejection_reason = 'Attempted mutation' WHERE id = $1
    `, [withdrawal.id])).rejects.toThrow(/rejected settlement applications are immutable/);

    await expect(settlements.requestWithdrawal({
      withdrawalNo: 'withdrawal-after-rejection', payoutDestinationId: destination.id, amountFen: 1500,
      reason: 'Merchant submits a new application after balance release',
    }, context(merchantUserId, 'merchant', merchantId))).resolves.toMatchObject({
      idempotentReplay: false,
      state: 'pending_approval',
    });

    const externallyRecorded = await settlements.requestWithdrawal({
      withdrawalNo: 'withdrawal-rejection-external-record', payoutDestinationId: destination.id, amountFen: 500,
      reason: 'An external-record guard must reject this pending application',
    }, context(merchantUserId, 'merchant', merchantId));
    await pool.query(`
      INSERT INTO external_payout_record (
        id, application_id, recording_source, source_event_id, external_reference, amount_fen, currency,
        state, recorded_by_user_id, recorded_at, human_confirmed_by_user_id, human_confirmed_at, created_at
      ) VALUES ($1, $2, 'manual', NULL, $3, $4, 'CNY', 'recorded', $5, now(), NULL, NULL, now())
    `, [randomUUID(), externallyRecorded.id, 'test-external-record', 500, transferOperatorId]);
    await expect(settlements.rejectWithdrawal(externallyRecorded.id, {
      reason: 'A payout record already exists and requires a separate dispute flow.',
    }, context(transferOperatorId, 'platform'))).rejects.toMatchObject({
      response: { code: 'SETTLEMENT_APPLICATION_REJECTION_EXTERNAL_RECORD_EXISTS' },
    });
  });

  it('records a manual refund as an immutable negative balance entry and allows the available balance to become negative', async () => {
    const destination = await createPublishedDestination();
    await settlements.requestWithdrawal({
      withdrawalNo: 'withdrawal-before-refund', payoutDestinationId: destination.id, amountFen: 6000,
      reason: 'Merchant withdraws before a later refund is recorded',
    }, context(merchantUserId, 'merchant', merchantId));
    const result = await settlements.recordManualRefund({
      orderId,
      refundReference: 'refund-001',
      refundAmountFen: 10000,
      merchantDebitFen: 8500,
      reason: 'Backoffice recorded the full collection refund',
    }, context(refundOperatorId, 'platform'));
    expect(result).toMatchObject({ orderId, idempotentReplay: false });
    expect(await settlements.availableBalanceForMerchant(context(merchantUserId, 'merchant', merchantId).principal))
      .toEqual({ merchantId, availableAmountFen: -6000 });
    const entries = await pool.query<{ entry_type: string; signed_amount_fen: string }>(`
      SELECT entry_type, signed_amount_fen FROM merchant_position_entry WHERE source_order_id = $1 ORDER BY created_at ASC
    `, [orderId]);
    expect(entries.rows).toContainEqual({ entry_type: 'collection_refund', signed_amount_fen: '-8500' });
    const financeEntries = await pool.query<{
      entry_type: string;
      signed_amount_fen: string;
      balance_before_fen: string;
      balance_after_fen: string;
      reference_type: string;
      reference_id: string;
      reference_no: string;
      source_event_id: string;
    }>(`
      SELECT entry_type, signed_amount_fen, balance_before_fen, balance_after_fen,
             reference_type, reference_id, reference_no, source_event_id
      FROM merchant_finance_entry
      WHERE reference_id = $1
    `, [result.refundId]);
    expect(financeEntries.rows).toEqual([{
      entry_type: 'collection_refund_debit',
      signed_amount_fen: '-8500',
      balance_before_fen: '2500',
      balance_after_fen: '-6000',
      reference_type: 'collection_refund',
      reference_id: result.refundId,
      reference_no: 'refund-001',
      source_event_id: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
    }]);
    await expect(settlements.recordManualRefund({
      orderId,
      refundReference: 'refund-over-limit',
      refundAmountFen: 1,
      merchantDebitFen: 1,
      reason: 'This must exceed the original refund cap',
    }, context(refundOperatorId, 'platform'))).rejects.toMatchObject({ response: { code: 'MANUAL_REFUND_EXCEEDS_ORDER_SETTLEMENT' } });
  });

  it('records a positive or negative manual adjustment as an immutable, idempotent balance fact', async () => {
    const input = {
      merchantId,
      idempotencyKey: 'manual-adjustment-001',
      signedAmountFen: -1250,
      reason: 'Correct an externally verified settlement discrepancy',
    };
    const adjustment = await settlements.recordManualAdjustment(input, context(refundOperatorId, 'platform'));
    expect(adjustment).toMatchObject({ merchantId, signedAmountFen: -1250, idempotentReplay: false });
    expect(await settlements.availableBalanceForMerchant(context(merchantUserId, 'merchant', merchantId).principal))
      .toEqual({ merchantId, availableAmountFen: 7250 });
    await expect(settlements.recordManualAdjustment(input, context(refundOperatorId, 'platform')))
      .resolves.toMatchObject({ idempotentReplay: true });
    await expect(settlements.recordManualAdjustment({ ...input, signedAmountFen: -1251 }, context(refundOperatorId, 'platform')))
      .rejects.toMatchObject({ response: { code: 'MANUAL_ADJUSTMENT_IDEMPOTENCY_CONFLICT' } });
    const adjustments = await pool.query<{ signed_amount_fen: string }>(`
      SELECT signed_amount_fen FROM merchant_manual_adjustment WHERE idempotency_key = $1
    `, [input.idempotencyKey]);
    expect(adjustments.rows).toEqual([{ signed_amount_fen: '-1250' }]);
    const adjustmentEntries = await pool.query<{
      entry_type: string;
      signed_amount_fen: string;
      balance_before_fen: string;
      balance_after_fen: string;
      reference_type: string;
      reference_id: string;
      reference_no: string;
    }>(`
      SELECT entry_type, signed_amount_fen, balance_before_fen, balance_after_fen,
             reference_type, reference_id, reference_no
      FROM merchant_finance_entry
      WHERE reference_id = $1
    `, [adjustment.adjustmentId]);
    expect(adjustmentEntries.rows).toEqual([{
      entry_type: 'manual_debit',
      signed_amount_fen: '-1250',
      balance_before_fen: '8500',
      balance_after_fen: '7250',
      reference_type: 'merchant_manual_adjustment',
      reference_id: adjustment.adjustmentId,
      reference_no: input.idempotencyKey,
    }]);
    await expect(pool.query(`
      UPDATE merchant_manual_adjustment SET reason = 'mutated' WHERE idempotency_key = $1
    `, [input.idempotencyKey])).rejects.toThrow(/immutable/);
    await expect(pool.query(`
      UPDATE merchant_finance_entry SET description = 'mutated' WHERE reference_id = $1
    `, [adjustment.adjustmentId])).rejects.toThrow(/immutable/);
  });

  it('keeps Telegram bookkeeping internal, idempotent, and pending human confirmation', async () => {
    const destination = await createPublishedDestination();
    const withdrawal = await settlements.requestWithdrawal({
      withdrawalNo: 'withdrawal-telegram-001', payoutDestinationId: destination.id, amountFen: 3000,
      reason: 'Merchant requests a Telegram-recorded withdrawal',
    }, context(merchantUserId, 'merchant', merchantId));
    await settlements.approveWithdrawal(withdrawal.id, context(transferOperatorId, 'platform'));
    await expect(settlements.recordTelegramPayout({
      applicationId: withdrawal.id,
      sourceEventId: 'telegram-update-1001',
      externalReference: 'telegram-transfer-001',
      recordedAt: new Date(),
    })).resolves.toEqual({ applicationId: withdrawal.id, state: 'recorded', idempotentReplay: false });
    await expect(settlements.recordTelegramPayout({
      applicationId: withdrawal.id,
      sourceEventId: 'telegram-update-1001',
      externalReference: 'telegram-transfer-001',
      recordedAt: new Date(),
    })).resolves.toEqual({ applicationId: withdrawal.id, state: 'recorded', idempotentReplay: true });
    const otherWithdrawal = await settlements.requestWithdrawal({
      withdrawalNo: 'withdrawal-telegram-002', payoutDestinationId: destination.id, amountFen: 1000,
      reason: 'A separate withdrawal must not reuse a Telegram update',
    }, context(merchantUserId, 'merchant', merchantId));
    await settlements.approveWithdrawal(otherWithdrawal.id, context(transferOperatorId, 'platform'));
    await expect(settlements.recordTelegramPayout({
      applicationId: otherWithdrawal.id,
      sourceEventId: 'telegram-update-1001',
      externalReference: 'telegram-transfer-001',
      recordedAt: new Date(),
    })).rejects.toMatchObject({ response: { code: 'TELEGRAM_PAYOUT_IDEMPOTENCY_CONFLICT' } });
    const pending = await pool.query<{ state: string; recording_source: string }>(`
      SELECT state, recording_source FROM external_payout_record WHERE application_id = $1
    `, [withdrawal.id]);
    expect(pending.rows).toEqual([{ state: 'recorded', recording_source: 'telegram' }]);
    await expect(settlements.confirmManualTransfer(withdrawal.id, context(transferOperatorId, 'platform')))
      .resolves.toMatchObject({ state: 'manual_transfer_confirmed' });
  });

  it('does not permit concurrent withdrawals to exceed the same available balance', async () => {
    const destination = await createPublishedDestination();
    const attempts = await Promise.allSettled([
      settlements.requestWithdrawal({
        withdrawalNo: 'withdrawal-concurrent-a', payoutDestinationId: destination.id, amountFen: 5000,
        reason: 'Concurrent withdrawal A',
      }, context(merchantUserId, 'merchant', merchantId)),
      settlements.requestWithdrawal({
        withdrawalNo: 'withdrawal-concurrent-b', payoutDestinationId: destination.id, amountFen: 5000,
        reason: 'Concurrent withdrawal B',
      }, context(merchantUserId, 'merchant', merchantId)),
    ]);
    expect(attempts.filter((attempt) => attempt.status === 'fulfilled')).toHaveLength(1);
    const rejected = attempts.find((attempt) => attempt.status === 'rejected');
    expect(rejected?.status === 'rejected' && rejected.reason).toBeInstanceOf(ConflictException);
    expect(await settlements.availableBalanceForMerchant(context(merchantUserId, 'merchant', merchantId).principal))
      .toEqual({ merchantId, availableAmountFen: 3500 });
  });

  it('enforces authenticated MFA-backed merchant and platform settlement endpoints', async () => {
    const merchantToken = await login('settlement_merchant', 'merchant');
    const creatorToken = await login('destination_creator', 'platform');
    const transferToken = await login('transfer_operator', 'platform');
    const refundToken = await login('refund_operator', 'platform');
    await Promise.all([creatorToken, transferToken, refundToken, merchantToken].map(assertRecentMfa));

    const configured = await app.inject({
      method: 'POST', url: `/api/v1/manage/merchants/${merchantId}/payout-destinations`,
      headers: { authorization: `Bearer ${creatorToken}` },
      payload: {
        destinationRef: 'vault://settlement-test/endpoint-destination', destinationFingerprint: 'b'.repeat(64),
        displayName: 'Endpoint payout destination', reason: 'Configure endpoint payout destination',
      },
    });
    expect(configured.statusCode).toBe(201);
    expect(configured.json()).toMatchObject({ status: 'published' });
    const destinationId = (configured.json() as { id: string }).id;
    const retiredPublishEndpoint = await app.inject({
      method: 'POST', url: `/api/v1/manage/payout-destinations/${destinationId}/publish`,
      headers: { authorization: `Bearer ${creatorToken}` },
      payload: { reason: 'A retired review endpoint must not activate configuration' },
    });
    expect(retiredPublishEndpoint.statusCode).toBe(404);
    const merchantDestinations = await app.inject({
      method: 'GET', url: '/api/v1/merchant/withdrawals/payout-destinations',
      headers: { authorization: `Bearer ${merchantToken}` },
    });
    expect(merchantDestinations.statusCode).toBe(200);
    expect(merchantDestinations.json()).toMatchObject({
      items: [{ id: destinationId, displayName: 'Endpoint payout destination', status: 'published' }],
    });

    const merchantWithoutRecentMfa = await login('settlement_merchant', 'merchant');
    await pool.query(
      'UPDATE console_session SET mfa_verified_at = NULL WHERE token_hash = $1',
      [createHash('sha256').update(merchantWithoutRecentMfa).digest('hex')],
    );
    const missingRecentMfa = await app.inject({
      method: 'POST', url: '/api/v1/merchant/withdrawals',
      headers: { authorization: `Bearer ${merchantWithoutRecentMfa}` },
      payload: {
        withdrawalNo: 'endpoint-withdrawal-mfa-required', payoutDestinationId: destinationId, amountFen: 3000,
        reason: 'This request must require a recent MFA assertion.',
      },
    });
    expect(missingRecentMfa.statusCode).toBe(428);
    expect(missingRecentMfa.json().error.code).toBe('CONSOLE_MFA_RECENT_ASSERTION_REQUIRED');

    const withdrawal = await app.inject({
      method: 'POST', url: '/api/v1/merchant/withdrawals',
      headers: { authorization: `Bearer ${merchantToken}` },
      payload: {
        withdrawalNo: 'endpoint-withdrawal-001', payoutDestinationId: destinationId, amountFen: 3000,
        reason: 'Merchant requests withdrawal through endpoint',
      },
    });
    expect(withdrawal.statusCode).toBe(201);
    const withdrawalId = (withdrawal.json() as { id: string }).id;
    const withdrawalList = await app.inject({
      method: 'GET', url: '/api/v1/merchant/withdrawals?limit=20',
      headers: { authorization: `Bearer ${merchantToken}` },
    });
    expect(withdrawalList.statusCode).toBe(200);
    expect(withdrawalList.json()).toMatchObject({
      items: [{
        id: withdrawalId,
        withdrawalNo: 'endpoint-withdrawal-001',
        amountFen: 3000,
        payoutDestinationDisplayName: 'Endpoint payout destination',
        state: 'pending_approval',
        externalPayoutState: null,
      }],
      nextCursor: null,
    });
    expect(withdrawalList.json().items[0]).not.toHaveProperty('externalReference');
    const withdrawalRangeTo = new Date();
    const withdrawalRangeFrom = new Date(withdrawalRangeTo.getTime() - 60_000);
    const pagedWithdrawalList = await app.inject({
      method: 'GET',
      url: `/api/v1/merchant/withdrawals?page=1&pageSize=20&withdrawalNo=endpoint-withdrawal-001&state=pending_approval&createdFrom=${encodeURIComponent(withdrawalRangeFrom.toISOString())}&createdTo=${encodeURIComponent(withdrawalRangeTo.toISOString())}`,
      headers: { authorization: `Bearer ${merchantToken}` },
    });
    expect(pagedWithdrawalList.statusCode).toBe(200);
    expect(pagedWithdrawalList.json()).toMatchObject({
      items: [{
        id: withdrawalId,
        withdrawalNo: 'endpoint-withdrawal-001',
        state: 'pending_approval',
        cancelledAt: null,
        cancellationReason: null,
      }],
      nextCursor: null,
      pagination: { page: 1, pageSize: 20, total: 1 },
    });
    const malformedCursor = await app.inject({
      method: 'GET', url: '/api/v1/merchant/withdrawals?afterCreatedAt=2026-07-24T00:00:00.000Z',
      headers: { authorization: `Bearer ${merchantToken}` },
    });
    expect(malformedCursor.statusCode).toBe(400);
    expect(malformedCursor.json().error.code).toBe('INVALID_MERCHANT_WITHDRAWAL_LIST_REQUEST');
    const invalidWithdrawalRange = await app.inject({
      method: 'GET',
      url: '/api/v1/merchant/withdrawals?createdFrom=2026-07-25T00:00:00.000Z&createdTo=2026-07-24T00:00:00.000Z',
      headers: { authorization: `Bearer ${merchantToken}` },
    });
    expect(invalidWithdrawalRange.statusCode).toBe(400);
    expect(invalidWithdrawalRange.json().error.code).toBe('INVALID_MERCHANT_WITHDRAWAL_TIME_RANGE');
    const platformSettlements = await app.inject({
      method: 'GET', url: '/api/v1/manage/settlements?limit=20',
      headers: { authorization: `Bearer ${transferToken}` },
    });
    expect(platformSettlements.statusCode).toBe(200);
    expect(platformSettlements.json()).toMatchObject({
      items: [{
        id: withdrawalId,
        withdrawalNo: 'endpoint-withdrawal-001',
        merchantDisplayName: 'Settlement test merchant',
        state: 'pending_approval',
        externalPayoutState: null,
      }],
    });
    expect(platformSettlements.json().items[0]).not.toHaveProperty('externalReference');
    const platformDestinations = await app.inject({
      method: 'GET', url: '/api/v1/manage/payout-destinations?limit=20',
      headers: { authorization: `Bearer ${transferToken}` },
    });
    expect(platformDestinations.statusCode).toBe(200);
    expect(platformDestinations.json()).toMatchObject({
      items: [{ id: destinationId, displayName: 'Endpoint payout destination', merchantDisplayName: 'Settlement test merchant' }],
    });
    expect(platformDestinations.json().items[0]).not.toHaveProperty('destinationRef');
    const unauthorizedList = await app.inject({
      method: 'GET', url: '/api/v1/manage/settlements?limit=20',
      headers: { authorization: `Bearer ${creatorToken}` },
    });
    expect(unauthorizedList.statusCode).toBe(403);
    const unauthorizedApproval = await app.inject({
      method: 'POST', url: `/api/v1/manage/settlements/${withdrawalId}/approve`,
      headers: { authorization: `Bearer ${creatorToken}` },
    });
    expect(unauthorizedApproval.statusCode).toBe(403);
    const unauthorizedRejection = await app.inject({
      method: 'POST', url: `/api/v1/manage/settlements/${withdrawalId}/reject`,
      headers: { authorization: `Bearer ${creatorToken}` },
      payload: { reason: 'This role must not reject a settlement application.' },
    });
    expect(unauthorizedRejection.statusCode).toBe(403);

    const cancellationWithdrawal = await app.inject({
      method: 'POST', url: '/api/v1/merchant/withdrawals',
      headers: { authorization: `Bearer ${merchantToken}` },
      payload: {
        withdrawalNo: 'endpoint-withdrawal-cancellation-001', payoutDestinationId: destinationId, amountFen: 1000,
        reason: 'Merchant requests cancellation endpoint coverage',
      },
    });
    expect(cancellationWithdrawal.statusCode).toBe(201);
    const cancellationWithdrawalId = (cancellationWithdrawal.json() as { id: string }).id;
    const invalidCancellation = await app.inject({
      method: 'POST', url: `/api/v1/manage/settlements/${cancellationWithdrawalId}/cancel`,
      headers: { authorization: `Bearer ${transferToken}` },
      payload: { reason: 'bad' },
    });
    expect(invalidCancellation.statusCode).toBe(400);
    expect(invalidCancellation.json().error.code).toBe('INVALID_SETTLEMENT_CANCELLATION_REQUEST');
    const endpointCancellationReason = 'Destination verification requires a corrected beneficiary account.';
    const cancellation = await app.inject({
      method: 'POST', url: `/api/v1/manage/settlements/${cancellationWithdrawalId}/cancel`,
      headers: { authorization: `Bearer ${transferToken}` },
      payload: { reason: endpointCancellationReason },
    });
    expect(cancellation.statusCode).toBe(201);
    expect(cancellation.json()).toMatchObject({ id: cancellationWithdrawalId, state: 'cancelled', idempotentReplay: false });
    const cancelledWithdrawalList = await app.inject({
      method: 'GET', url: '/api/v1/merchant/withdrawals?state=cancelled',
      headers: { authorization: `Bearer ${merchantToken}` },
    });
    expect(cancelledWithdrawalList.statusCode).toBe(200);
    expect(cancelledWithdrawalList.json()).toMatchObject({
      items: [{
        id: cancellationWithdrawalId,
        state: 'cancelled',
        cancellationReason: endpointCancellationReason,
      }],
    });
    expect((await pool.query<{ reason: string }>(
      `SELECT reason FROM audit_event
       WHERE action = 'settlement.withdrawal_cancelled' AND resource_id = $1`,
      [cancellationWithdrawalId],
    )).rows).toEqual([{ reason: endpointCancellationReason }]);

    const rejectionWithdrawal = await app.inject({
      method: 'POST', url: '/api/v1/merchant/withdrawals',
      headers: { authorization: `Bearer ${merchantToken}` },
      payload: {
        withdrawalNo: 'endpoint-withdrawal-rejection-001', payoutDestinationId: destinationId, amountFen: 1000,
        reason: 'Merchant requests rejection endpoint coverage',
      },
    });
    expect(rejectionWithdrawal.statusCode).toBe(201);
    const rejectionWithdrawalId = (rejectionWithdrawal.json() as { id: string }).id;
    const invalidRejection = await app.inject({
      method: 'POST', url: `/api/v1/manage/settlements/${rejectionWithdrawalId}/reject`,
      headers: { authorization: `Bearer ${transferToken}` },
      payload: { reason: 'bad' },
    });
    expect(invalidRejection.statusCode).toBe(400);
    expect(invalidRejection.json().error.code).toBe('INVALID_SETTLEMENT_REJECTION_REQUEST');
    const endpointRejectionReason = 'The beneficiary verification does not meet the settlement requirement.';
    const endpointInternalNote = 'Finance verified the evidence gap; this note is platform-only.';
    const rejection = await app.inject({
      method: 'POST', url: `/api/v1/manage/settlements/${rejectionWithdrawalId}/reject`,
      headers: { authorization: `Bearer ${transferToken}` },
      payload: { reason: endpointRejectionReason, internalNote: endpointInternalNote },
    });
    expect(rejection.statusCode).toBe(201);
    expect(rejection.json()).toMatchObject({ id: rejectionWithdrawalId, state: 'rejected', idempotentReplay: false });
    const rejectedWithdrawalList = await app.inject({
      method: 'GET', url: '/api/v1/merchant/withdrawals?state=rejected',
      headers: { authorization: `Bearer ${merchantToken}` },
    });
    expect(rejectedWithdrawalList.statusCode).toBe(200);
    expect(rejectedWithdrawalList.json()).toMatchObject({
      items: [{
        id: rejectionWithdrawalId,
        rejectionReason: endpointRejectionReason,
        state: 'rejected',
      }],
    });
    expect(rejectedWithdrawalList.json().items[0]).not.toHaveProperty('rejectionInternalNote');
    const rejectedPlatformList = await app.inject({
      method: 'GET', url: '/api/v1/manage/settlements?state=rejected&limit=20',
      headers: { authorization: `Bearer ${transferToken}` },
    });
    expect(rejectedPlatformList.statusCode).toBe(200);
    expect(rejectedPlatformList.json()).toMatchObject({
      items: [{
        id: rejectionWithdrawalId,
        rejectionInternalNote: endpointInternalNote,
        rejectionReason: endpointRejectionReason,
        state: 'rejected',
      }],
    });
    const rejectionAudit = await pool.query<{
      after_summary: { releaseLedgerEntryId: string };
      source_ip: string;
    }>(`
      SELECT source_ip::text AS source_ip, after_summary
      FROM audit_event
      WHERE action = 'settlement.withdrawal_rejected' AND resource_id = $1
    `, [rejectionWithdrawalId]);
    expect(rejectionAudit.rows).toEqual([{
      source_ip: expect.stringMatching(/^127\.0\.0\.1/),
      after_summary: expect.objectContaining({ releaseLedgerEntryId: expect.any(String) }),
    }]);

    const approval = await app.inject({
      method: 'POST', url: `/api/v1/manage/settlements/${withdrawalId}/approve`,
      headers: { authorization: `Bearer ${transferToken}` },
    });
    expect(approval.statusCode).toBe(201);
    expect(approval.json()).toMatchObject({ id: withdrawalId, state: 'approved' });
    const confirmation = await app.inject({
      method: 'POST', url: `/api/v1/manage/settlements/${withdrawalId}/confirm-transfer`,
      headers: { authorization: `Bearer ${transferToken}` },
    });
    expect(confirmation.statusCode).toBe(201);
    const confirmedWithdrawalList = await app.inject({
      method: 'GET', url: '/api/v1/merchant/withdrawals?state=manual_transfer_confirmed',
      headers: { authorization: `Bearer ${merchantToken}` },
    });
    expect(confirmedWithdrawalList.statusCode).toBe(200);
    expect(confirmedWithdrawalList.json()).toMatchObject({
      items: [{ id: withdrawalId, state: 'manual_transfer_confirmed', externalPayoutState: 'human_confirmed' }],
    });
    const refund = await app.inject({
      method: 'POST', url: `/api/v1/manage/orders/${orderId}/refunds`,
      headers: { authorization: `Bearer ${refundToken}` },
      payload: {
        refundReference: 'endpoint-refund-001', refundAmountFen: 10000, merchantDebitFen: 8500,
        reason: 'Record full manual refund through endpoint',
      },
    });
    expect(refund.statusCode).toBe(201);
    const adjustment = await app.inject({
      method: 'POST', url: `/api/v1/manage/merchants/${merchantId}/adjustments`,
      headers: { authorization: `Bearer ${refundToken}` },
      payload: {
        idempotencyKey: 'endpoint-manual-adjustment-001',
        reason: 'Record a reviewed settlement correction through endpoint',
        signedAmountFen: 100,
      },
    });
    expect(adjustment.statusCode).toBe(201);
    expect(adjustment.json()).toMatchObject({ merchantId, signedAmountFen: 100, idempotentReplay: false });
    const adjustmentList = await app.inject({
      method: 'GET', url: `/api/v1/manage/merchant-adjustments?merchantNo=${encodeURIComponent((await pool.query<{ merchant_no: string }>('SELECT merchant_no FROM merchant WHERE id = $1', [merchantId])).rows[0]!.merchant_no)}`,
      headers: { authorization: `Bearer ${transferToken}` },
    });
    expect(adjustmentList.statusCode).toBe(200);
    expect(adjustmentList.json()).toMatchObject({
      items: [{ merchantId, signedAmountFen: 100, reason: 'Record a reviewed settlement correction through endpoint' }],
    });
    const invalidAdjustment = await app.inject({
      method: 'POST', url: `/api/v1/manage/merchants/${merchantId}/adjustments`,
      headers: { authorization: `Bearer ${refundToken}` },
      payload: {
        idempotencyKey: 'invalid-adjustment',
        reason: 'A zero amount must be rejected',
        signedAmountFen: 0,
      },
    });
    expect(invalidAdjustment.statusCode).toBe(400);
    expect(invalidAdjustment.json().error.code).toBe('INVALID_MANUAL_ADJUSTMENT_REQUEST');
  });
});
