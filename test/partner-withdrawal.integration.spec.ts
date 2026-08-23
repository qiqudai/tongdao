import 'dotenv/config';

import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Pool } from 'pg';

import { createApplication } from '../src/app.factory';
import { hashConsolePassword } from '../src/console-access/console-password';
import { migrateDatabase } from '../scripts/migrate';
import { clearTestConsoleMfa, configureTestConsoleMfa, testMfaCode, testMfaKeyId, testMfaMaterial } from './console-mfa.fixture';

function testDatabaseUrl(): string {
  const databaseUrl = process.env.TEST_DATABASE_URL;
  if (!databaseUrl) throw new Error('TEST_DATABASE_URL is required for partner-withdrawal integration tests.');
  const parsed = new URL(databaseUrl);
  if (!['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname) || !parsed.pathname.endsWith('_test')) {
    throw new Error('TEST_DATABASE_URL must target a local database whose name ends in _test.');
  }
  return databaseUrl;
}

describe('agent and channel withdrawal boundaries', () => {
  const databaseUrl = testDatabaseUrl();
  const pool = new Pool({ connectionString: databaseUrl, max: 4 });
  const password = 'partner-withdrawal-integration-password';
  const agentId = '1';
  const channelPartnerId = '1';
  let app: Awaited<ReturnType<typeof createApplication>>;

  async function login(portal: 'agent' | 'channel' | 'manage', loginName: string): Promise<string> {
    const response = await app.inject({
      method: 'POST',
      url: `/api/v1/${portal}/auth/login`,
      payload: portal === 'manage'
        ? { loginName, password, subjectType: 'platform', mfaCode: testMfaCode() }
        : { loginName, password, mfaCode: testMfaCode() },
    });
    expect(response.statusCode).toBe(201);
    return (response.json() as { accessToken: string }).accessToken;
  }

  async function configureDestination(
    platformToken: string,
    ownerPath: string,
    fingerprint: string,
    displayName: string,
  ): Promise<string> {
    const response = await app.inject({
      method: 'POST',
      url: `/api/v1/manage/${ownerPath}/payout-destinations`,
      headers: { authorization: `Bearer ${platformToken}` },
      payload: {
        destinationRef: `vault://partner-withdrawal/${ownerPath}`,
        destinationFingerprint: fingerprint,
        displayName,
        reason: 'Configure a verified withdrawal destination for integration coverage.',
      },
    });
    expect(response.statusCode).toBe(201);
    return (response.json() as { id: string }).id;
  }

  beforeAll(async () => {
    await migrateDatabase(databaseUrl);
  });

  beforeEach(async () => {
    await pool.query(`
      TRUNCATE archive_manifest, outbox_event, partner_external_payout_record, partner_withdrawal_application,
        partner_payout_destination, partner_finance_entry, partner_withdrawable_balance,
        merchant_finance_entry, external_payout_record, settlement_application, merchant_withdrawable_balance,
        merchant_position_entry, channel_callback_event, order_event, payment_order_registry, payment_order,
        merchant_product_pricing_version, merchant_product, product, console_session, audit_event,
        role_permission, user_role, permission, role, merchant_app, console_user, merchant, agent, channel_partner
        RESTART IDENTITY CASCADE
    `);
    const passwordHash = await hashConsolePassword(password);
    const mfaMaterial = testMfaMaterial();
    await pool.query(`
      INSERT INTO agent (id, agent_no, display_name, parent_agent_id, status)
      VALUES (1, 'partner_agent', 'Partner agent', NULL, 'active')
    `);
    await pool.query(`
      INSERT INTO channel_partner (id, channel_partner_no, display_name, status)
      VALUES (1, 'partner_channel', 'Partner channel', 'active')
    `);
    await pool.query(`
      INSERT INTO console_user (
        id, login_name, subject_type, agent_id, channel_partner_id, password_hash, status, mfa_status,
        mfa_secret_ciphertext, mfa_secret_iv, mfa_secret_tag, mfa_encryption_key_id, mfa_enabled_at
      ) VALUES
        (1, 'partner_agent_admin', 'agent', 1, NULL, $1, 'active', 'enabled', $2, $3, $4, $5, now()),
        (2, 'partner_channel_admin', 'channel', NULL, 1, $1, 'active', 'enabled', $2, $3, $4, $5, now()),
        (3, 'partner_finance_admin', 'platform', NULL, NULL, $1, 'active', 'enabled', $2, $3, $4, $5, now())
    `, [passwordHash, mfaMaterial.ciphertext, mfaMaterial.initializationVector, mfaMaterial.authenticationTag, testMfaKeyId]);
    const agentRoleId = randomUUID();
    const channelRoleId = randomUUID();
    const platformRoleId = randomUUID();
    await pool.query(`
      INSERT INTO role (id, code, display_name, subject_type) VALUES
        ($1, 'agent.partner_withdrawal', 'Agent partner withdrawal', 'agent'),
        ($2, 'channel.partner_withdrawal', 'Channel partner withdrawal', 'channel'),
        ($3, 'platform.partner_finance', 'Platform partner finance', 'platform')
    `, [agentRoleId, channelRoleId, platformRoleId]);
    await pool.query(`
      INSERT INTO permission (code, display_name) VALUES
        ('agent:withdrawal:read', 'Read own agent withdrawals'),
        ('agent:withdrawal:write', 'Submit own agent withdrawals'),
        ('channel:withdrawal:read', 'Read own channel withdrawals'),
        ('channel:withdrawal:write', 'Submit own channel withdrawals'),
        ('partner:withdrawal:read', 'Read partner withdrawals'),
        ('partner:withdrawal:destination:configure', 'Configure partner payout destinations'),
        ('partner:withdrawal:approve', 'Approve partner withdrawals'),
        ('partner:withdrawal:cancel', 'Cancel partner withdrawals'),
        ('partner:withdrawal:reject', 'Reject partner withdrawals'),
        ('partner:withdrawal:transfer:confirm', 'Confirm partner external transfers')
    `);
    await pool.query(`
      INSERT INTO user_role (user_id, role_id) VALUES (1, $1), (2, $2), (3, $3)
    `, [agentRoleId, channelRoleId, platformRoleId]);
    await pool.query(`
      INSERT INTO role_permission (role_id, permission_code) VALUES
        ($1, 'agent:withdrawal:read'), ($1, 'agent:withdrawal:write'),
        ($2, 'channel:withdrawal:read'), ($2, 'channel:withdrawal:write'),
        ($3, 'partner:withdrawal:read'), ($3, 'partner:withdrawal:destination:configure'),
        ($3, 'partner:withdrawal:approve'), ($3, 'partner:withdrawal:cancel'),
        ($3, 'partner:withdrawal:reject'), ($3, 'partner:withdrawal:transfer:confirm')
    `, [agentRoleId, channelRoleId, platformRoleId]);
    const now = new Date();
    await pool.query(`
      INSERT INTO partner_withdrawable_balance (owner_type, agent_id, channel_partner_id, available_amount_fen, updated_at)
      VALUES ('agent', 1, NULL, 10000, $1), ('channel_partner', NULL, 1, 13000, $1)
    `, [now]);
    await pool.query(`
      INSERT INTO partner_finance_entry (
        id, owner_type, agent_id, channel_partner_id, entry_type, signed_amount_fen, balance_before_fen,
        balance_after_fen, reference_type, reference_id, reference_no, source_event_id,
        idempotency_key, description, occurred_at, created_at
      ) VALUES
        ($1, 'agent', 1, NULL, 'collection_credit', 10000, 0, 10000, 'payment_order', $2, 'agent-paid-fixture', NULL,
         'partner-withdrawal-fixture-agent-credit', 'Verified collection credit for agent withdrawal fixture.', $3, $3),
        ($4, 'channel_partner', NULL, 1, 'collection_credit', 13000, 0, 13000, 'payment_order', $5, 'channel-paid-fixture', NULL,
         'partner-withdrawal-fixture-channel-credit', 'Verified collection credit for channel withdrawal fixture.', $3, $3)
    `, [randomUUID(), randomUUID(), now, randomUUID(), randomUUID()]);
    process.env.NODE_ENV = 'test';
    process.env.APP_MODE = 'all';
    process.env.METRICS_TOKEN = 'partner-withdrawal-metrics-token-long-enough';
    configureTestConsoleMfa();
    app = await createApplication(false, 'all');
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    delete process.env.APP_MODE;
    clearTestConsoleMfa();
  });

  afterAll(async () => {
    await pool.end();
  });

  it('keeps agent and channel balances, destinations, approvals, releases, and audit facts isolated', async () => {
    const [agentToken, channelToken, platformToken] = await Promise.all([
      login('agent', 'partner_agent_admin'),
      login('channel', 'partner_channel_admin'),
      login('manage', 'partner_finance_admin'),
    ]);
    const agentDestinationId = await configureDestination(platformToken, `agents/${agentId}`, 'a'.repeat(64), 'Agent verified account');
    const channelDestinationId = await configureDestination(platformToken, `channel-partners/${channelPartnerId}`, 'b'.repeat(64), 'Channel verified account');

    const agentDestinations = await app.inject({
      method: 'GET', url: '/api/v1/agent/withdrawals/payout-destinations', headers: { authorization: `Bearer ${agentToken}` },
    });
    expect(agentDestinations.statusCode).toBe(200);
    expect(agentDestinations.json()).toMatchObject({ items: [{ id: agentDestinationId, displayName: 'Agent verified account' }] });
    expect(agentDestinations.json().items[0]).not.toHaveProperty('destinationRef');
    const channelDestinations = await app.inject({
      method: 'GET', url: '/api/v1/channel/withdrawals/payout-destinations', headers: { authorization: `Bearer ${channelToken}` },
    });
    expect(channelDestinations.statusCode).toBe(200);
    expect(channelDestinations.json()).toMatchObject({ items: [{ id: channelDestinationId, displayName: 'Channel verified account' }] });
    const crossScopeDestination = await app.inject({
      method: 'POST', url: '/api/v1/agent/withdrawals', headers: { authorization: `Bearer ${agentToken}` },
      payload: { withdrawalNo: 'agent-cross-scope-001', payoutDestinationId: channelDestinationId, amountFen: 1_000, reason: 'Attempt to use a channel payout destination.' },
    });
    expect(crossScopeDestination.statusCode).toBe(409);
    expect(crossScopeDestination.json().error.code).toBe('PARTNER_PAYOUT_DESTINATION_NOT_ACTIVE');
    const wrongPortal = await app.inject({
      method: 'GET', url: '/api/v1/channel/withdrawals', headers: { authorization: `Bearer ${agentToken}` },
    });
    expect(wrongPortal.statusCode).toBe(403);

    const agentRequest = await app.inject({
      method: 'POST', url: '/api/v1/agent/withdrawals', headers: { authorization: `Bearer ${agentToken}` },
      payload: { withdrawalNo: 'agent-withdrawal-001', payoutDestinationId: agentDestinationId, amountFen: 6_000, reason: 'Agent requests a reviewed partner withdrawal.' },
    });
    expect(agentRequest.statusCode).toBe(201);
    const agentWithdrawalId = (agentRequest.json() as { id: string }).id;
    expect(agentRequest.json()).toMatchObject({ state: 'pending_approval', idempotentReplay: false });
    const agentReplay = await app.inject({
      method: 'POST', url: '/api/v1/agent/withdrawals', headers: { authorization: `Bearer ${agentToken}` },
      payload: { withdrawalNo: 'agent-withdrawal-001', payoutDestinationId: agentDestinationId, amountFen: 6_000, reason: 'Agent safely retries the same withdrawal.' },
    });
    expect(agentReplay.statusCode).toBe(201);
    expect(agentReplay.json()).toMatchObject({ id: agentWithdrawalId, idempotentReplay: true });
    const agentBalance = await app.inject({
      method: 'GET', url: '/api/v1/agent/withdrawals/available-balance', headers: { authorization: `Bearer ${agentToken}` },
    });
    expect(agentBalance.statusCode).toBe(200);
    expect(agentBalance.json()).toMatchObject({ amountFen: '4000' });
    const agentList = await app.inject({
      method: 'GET', url: '/api/v1/agent/withdrawals?page=1&pageSize=20&state=pending_approval', headers: { authorization: `Bearer ${agentToken}` },
    });
    expect(agentList.statusCode).toBe(200);
    expect(agentList.json()).toMatchObject({ items: [{ id: agentWithdrawalId, state: 'pending_approval' }], pagination: { total: 1 } });

    const platformList = await app.inject({
      method: 'GET', url: '/api/v1/manage/partner-withdrawals?page=1&pageSize=20', headers: { authorization: `Bearer ${platformToken}` },
    });
    expect(platformList.statusCode).toBe(200);
    expect(platformList.json()).toMatchObject({ items: [{ id: agentWithdrawalId, ownerType: 'agent' }], pagination: { total: 1 } });
    const reject = await app.inject({
      method: 'POST', url: `/api/v1/manage/partner-withdrawals/${agentWithdrawalId}/reject`, headers: { authorization: `Bearer ${platformToken}` },
      payload: { reason: 'Beneficiary evidence was incomplete and requires correction.', internalNote: 'Internal finance review reference.' },
    });
    expect(reject.statusCode).toBe(201);
    expect(reject.json()).toMatchObject({ state: 'rejected', idempotentReplay: false });
    const releasedAgentBalance = await app.inject({
      method: 'GET', url: '/api/v1/agent/withdrawals/available-balance', headers: { authorization: `Bearer ${agentToken}` },
    });
    expect(releasedAgentBalance.json()).toMatchObject({ amountFen: '10000' });

    const channelRequest = await app.inject({
      method: 'POST', url: '/api/v1/channel/withdrawals', headers: { authorization: `Bearer ${channelToken}` },
      payload: { withdrawalNo: 'channel-withdrawal-001', payoutDestinationId: channelDestinationId, amountFen: 7_000, reason: 'Channel requests a reviewed partner withdrawal.' },
    });
    expect(channelRequest.statusCode).toBe(201);
    const channelWithdrawalId = (channelRequest.json() as { id: string }).id;
    const approve = await app.inject({
      method: 'POST', url: `/api/v1/manage/partner-withdrawals/${channelWithdrawalId}/approve`, headers: { authorization: `Bearer ${platformToken}` },
    });
    expect(approve.statusCode).toBe(201);
    expect(approve.json()).toMatchObject({ state: 'approved', idempotentReplay: false });
    const transfer = await app.inject({
      method: 'POST', url: `/api/v1/manage/partner-withdrawals/${channelWithdrawalId}/confirm-transfer`, headers: { authorization: `Bearer ${platformToken}` },
    });
    expect(transfer.statusCode).toBe(201);
    expect(transfer.json()).toMatchObject({ state: 'manual_transfer_confirmed', externalPayoutRecordedAt: expect.any(String) });
    const transferReplay = await app.inject({
      method: 'POST', url: `/api/v1/manage/partner-withdrawals/${channelWithdrawalId}/confirm-transfer`, headers: { authorization: `Bearer ${platformToken}` },
    });
    expect(transferReplay.statusCode).toBe(201);
    expect(transferReplay.json()).toMatchObject({ state: 'manual_transfer_confirmed', idempotentReplay: true });
    const channelBalance = await app.inject({
      method: 'GET', url: '/api/v1/channel/withdrawals/available-balance', headers: { authorization: `Bearer ${channelToken}` },
    });
    expect(channelBalance.json()).toMatchObject({ amountFen: '6000' });

    const expiryRequest = await app.inject({
      method: 'POST', url: '/api/v1/agent/withdrawals', headers: { authorization: `Bearer ${agentToken}` },
      payload: { withdrawalNo: 'agent-expired-cancel-001', payoutDestinationId: agentDestinationId, amountFen: 500, reason: 'Agent requests cancellation-window validation.' },
    });
    const expiryWithdrawalId = (expiryRequest.json() as { id: string }).id;
    await app.inject({
      method: 'POST', url: `/api/v1/manage/partner-withdrawals/${expiryWithdrawalId}/approve`, headers: { authorization: `Bearer ${platformToken}` },
    });
    await pool.query(`UPDATE partner_withdrawal_application SET approved_at = now() - interval '12 hours 1 minute' WHERE id = $1`, [expiryWithdrawalId]);
    const expiredCancel = await app.inject({
      method: 'POST', url: `/api/v1/manage/partner-withdrawals/${expiryWithdrawalId}/cancel`, headers: { authorization: `Bearer ${platformToken}` },
      payload: { reason: 'Cancellation must not be allowed after the approved window.' },
    });
    expect(expiredCancel.statusCode).toBe(409);
    expect(expiredCancel.json().error.code).toBe('PARTNER_WITHDRAWAL_CANCELLATION_WINDOW_EXPIRED');

    const entries = await pool.query<{ entry_type: string; signed_amount_fen: string }>(`
      SELECT entry_type, signed_amount_fen FROM partner_finance_entry
      WHERE agent_id = 1 ORDER BY occurred_at, id
    `);
    expect(entries.rows).toEqual(expect.arrayContaining([
      { entry_type: 'collection_credit', signed_amount_fen: '10000' },
      { entry_type: 'withdrawal_reserve_debit', signed_amount_fen: '-6000' },
      { entry_type: 'withdrawal_release_credit', signed_amount_fen: '6000' },
      { entry_type: 'withdrawal_reserve_debit', signed_amount_fen: '-500' },
    ]));
    await expect(pool.query(`UPDATE partner_finance_entry SET description = 'mutated' WHERE agent_id = 1`))
      .rejects.toThrow(/partner finance entries are immutable/);
    const auditRows = await pool.query<{ action: string }>(`
      SELECT action FROM audit_event
      WHERE resource_id IN ($1, $2) ORDER BY action
    `, [agentWithdrawalId, channelWithdrawalId]);
    expect(auditRows.rows.map((row) => row.action)).toEqual(expect.arrayContaining([
      'partner_withdrawal.requested',
      'partner_withdrawal.rejected',
      'partner_withdrawal.approved',
      'partner_withdrawal.manual_transfer_confirmed',
    ]));
  });
});
