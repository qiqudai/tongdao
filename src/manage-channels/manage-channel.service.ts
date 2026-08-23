import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';

import { ConsolePrincipal } from '../console-access/console-principal';
import { PostgresService, PostgresTransaction } from '../persistence/postgres.service';
import {
  ChannelAccountRecord,
  ChannelAccountVersionLock,
  ChannelAccountVersionRecord,
  ChannelAmountRuleType,
  ChannelPartnerRecord,
  ChannelRateVersionRecord,
  ChannelRecord,
  ManageChannelRepository,
} from './manage-channel.repository';

export interface ChannelManagementContext {
  requestId: string;
  sourceIp?: string;
  principal: ConsolePrincipal;
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === '23505';
}

function accountVersionSummary(version: ChannelAccountVersionRecord | ChannelAccountVersionLock): Record<string, unknown> {
  if ('channelAccountId' in version) {
    return {
      channelAccountId: version.channelAccountId,
      supplierConnectionVersionId: version.supplierConnectionVersionId,
      version: version.version,
      amountRuleType: version.amountRuleType,
      fixedAmountsFen: version.fixedAmountsFen,
      minAmountFen: version.minAmountFen,
      maxAmountFen: version.maxAmountFen,
      costRateBps: version.costRateBps,
      costFixedFeeFen: version.costFixedFeeFen,
      merchantOperatingRateBps: version.merchantOperatingRateBps,
      merchantOperatingFixedFeeFen: version.merchantOperatingFixedFeeFen,
      agentOperatingRateBps: version.agentOperatingRateBps,
      agentOperatingFixedFeeFen: version.agentOperatingFixedFeeFen,
      status: version.status,
      createdByUserId: version.createdByUserId,
      publishedByUserId: version.publishedByUserId,
      rejectedByUserId: version.rejectedByUserId,
    };
  }
  return {
    channelAccountId: version.channel_account_id,
    supplierConnectionVersionId: version.supplier_connection_version_id,
    version: version.version,
    amountRuleType: version.amount_rule_type,
    fixedAmountsFen: version.fixed_amounts_fen.map((value) => Number(value)),
    minAmountFen: version.min_amount_fen === null ? null : Number(version.min_amount_fen),
    maxAmountFen: version.max_amount_fen === null ? null : Number(version.max_amount_fen),
    costRateBps: version.cost_rate_bps,
    costFixedFeeFen: Number(version.cost_fixed_fee_fen),
    merchantOperatingRateBps: version.merchant_operating_rate_bps,
    merchantOperatingFixedFeeFen: version.merchant_operating_fixed_fee_fen === null
      ? null
      : Number(version.merchant_operating_fixed_fee_fen),
    agentOperatingRateBps: version.agent_operating_rate_bps,
    agentOperatingFixedFeeFen: Number(version.agent_operating_fixed_fee_fen),
    status: version.status,
    createdByUserId: version.created_by_user_id,
    publishedByUserId: version.published_by_user_id,
    rejectedByUserId: version.rejected_by_user_id,
  };
}

@Injectable()
export class ManageChannelService {
  constructor(
    private readonly postgres: PostgresService,
    private readonly repository: ManageChannelRepository,
  ) {}

  listChannels(): Promise<readonly ChannelRecord[]> {
    return this.repository.listChannels();
  }

  listChannelPartners(): Promise<readonly ChannelPartnerRecord[]> {
    return this.repository.listChannelPartners();
  }

  async createChannelPartner(input: {
    displayName: string;
    reason: string;
  }, context: ChannelManagementContext): Promise<ChannelPartnerRecord> {
    try {
      return await this.postgres.transaction(async (transaction) => {
        const partner = await this.repository.createChannelPartner(transaction, {
          channelPartnerNo: `chn_${randomBytes(12).toString('hex')}`,
          displayName: input.displayName,
        });
        await this.repository.writeAudit(transaction, {
          requestId: context.requestId,
          actorUserId: context.principal.userId,
          action: 'channel_partner.created',
          resourceType: 'channel_partner',
          resourceId: partner.id,
          sourceIp: context.sourceIp,
          reason: input.reason,
          afterSummary: {
            channelPartnerNo: partner.channelPartnerNo,
            displayName: partner.displayName,
            status: partner.status,
          },
        });
        return partner;
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException({ code: 'CHANNEL_PARTNER_IDENTIFIER_CONFLICT' });
      throw error;
    }
  }

  listAccounts(channelId: string): Promise<readonly ChannelAccountRecord[]> {
    return this.repository.listAccounts(channelId);
  }

  listAccountVersions(accountId: string): Promise<readonly ChannelAccountVersionRecord[]> {
    return this.repository.listAccountVersions(accountId);
  }

  listChannelRateVersions(channelId: string): Promise<readonly ChannelRateVersionRecord[]> {
    return this.repository.listChannelRateVersions(channelId);
  }

  async createChannel(input: {
    supplierId: string;
    channelPartnerId: string;
    channelCode: string;
    displayName: string;
    externalChannelCode: string;
    supplierConnectionVersionId: string;
    credentialRef: string;
    amountRuleType: ChannelAmountRuleType;
    fixedAmountsFen: readonly number[];
    minAmountFen?: number;
    maxAmountFen?: number;
    costRateBps: number;
    costFixedFeeFen: number;
    merchantOperatingRateBps: number;
    merchantOperatingFixedFeeFen: number;
    agentOperatingRateBps: number;
    agentOperatingFixedFeeFen: number;
    reason: string;
  }, context: ChannelManagementContext): Promise<ChannelRecord> {
    try {
      return await this.postgres.transaction(async (transaction) => {
        this.assertMerchantRateMargin(input);
        const channel = await this.repository.createChannel(transaction, input);
        if (!channel) throw new ConflictException({ code: 'CHANNEL_PARTNER_OR_SUPPLIER_NOT_ACTIVE' });
        const account = await this.repository.createAccount(transaction, {
          channelId: channel.id,
          accountCode: `internal-${randomBytes(8).toString('hex')}`,
          displayName: `${channel.displayName} 内部路由`,
        });
        if (!account) throw new Error('Internal routing account creation failed.');
        const lockedAccount = await this.repository.lockChannelAccount(transaction, account.id);
        if (!lockedAccount) throw new Error('Internal routing account lock failed.');
        const rateVersion = await this.createAccountVersionInTransaction(transaction, lockedAccount, input, context);
        await this.repository.writeAudit(transaction, {
          requestId: context.requestId,
          actorUserId: context.principal.userId,
          action: 'payment_channel.created',
          resourceType: 'payment_channel',
          resourceId: channel.id,
          sourceIp: context.sourceIp,
          reason: input.reason,
          afterSummary: {
            supplierId: channel.supplierId,
            channelPartnerId: channel.channelPartnerId,
            channelCode: channel.channelCode,
            externalChannelCode: channel.externalChannelCode,
            status: channel.status,
            initialRateVersion: accountVersionSummary(rateVersion),
          },
        });
        return channel;
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException({ code: 'CHANNEL_CODE_ALREADY_EXISTS' });
      throw error;
    }
  }

  async createAccount(input: {
    channelId: string;
    accountCode: string;
    displayName: string;
    reason: string;
  }, context: ChannelManagementContext): Promise<ChannelAccountRecord> {
    try {
      return await this.postgres.transaction(async (transaction) => {
        const account = await this.repository.createAccount(transaction, input);
        if (!account) throw new ConflictException({ code: 'CHANNEL_NOT_ACTIVE' });
        await this.repository.writeAudit(transaction, {
          requestId: context.requestId,
          actorUserId: context.principal.userId,
          action: 'payment_channel_account.created',
          resourceType: 'payment_channel_account',
          resourceId: account.id,
          sourceIp: context.sourceIp,
          reason: input.reason,
          afterSummary: {
            channelId: account.channelId,
            accountCode: account.accountCode,
            status: account.status,
          },
        });
        return account;
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException({ code: 'CHANNEL_ACCOUNT_CODE_ALREADY_EXISTS' });
      throw error;
    }
  }

  async createAccountVersion(input: {
    accountId: string;
    supplierConnectionVersionId: string;
    credentialRef: string;
    amountRuleType: ChannelAmountRuleType;
    fixedAmountsFen: readonly number[];
    minAmountFen?: number;
    maxAmountFen?: number;
    costRateBps: number;
    costFixedFeeFen: number;
    merchantOperatingRateBps: number;
    merchantOperatingFixedFeeFen: number;
    agentOperatingRateBps: number;
    agentOperatingFixedFeeFen: number;
    reason: string;
  }, context: ChannelManagementContext): Promise<ChannelAccountVersionRecord> {
    return this.postgres.transaction(async (transaction) => {
      const account = await this.repository.lockChannelAccount(transaction, input.accountId);
      if (!account) throw new NotFoundException({ code: 'CHANNEL_ACCOUNT_NOT_FOUND' });
      return this.createAccountVersionInTransaction(transaction, account, input, context);
    });
  }

  async createChannelRateVersion(channelId: string, input: {
    supplierConnectionVersionId: string;
    credentialRef: string;
    amountRuleType: ChannelAmountRuleType;
    fixedAmountsFen: readonly number[];
    minAmountFen?: number;
    maxAmountFen?: number;
    costRateBps: number;
    costFixedFeeFen: number;
    merchantOperatingRateBps: number;
    merchantOperatingFixedFeeFen: number;
    agentOperatingRateBps: number;
    agentOperatingFixedFeeFen: number;
    reason: string;
  }, context: ChannelManagementContext): Promise<ChannelRateVersionRecord> {
    return this.postgres.transaction(async (transaction) => {
      const accounts = await this.repository.lockChannelAccounts(transaction, channelId);
      if (accounts.length === 0) throw new NotFoundException({ code: 'CHANNEL_INTERNAL_ROUTE_NOT_FOUND' });
      if (accounts.length !== 1) throw new ConflictException({ code: 'CHANNEL_INTERNAL_ROUTE_AMBIGUOUS' });
      const version = await this.createAccountVersionInTransaction(transaction, accounts[0]!, input, context);
      const { channelAccountId, ...projection } = version;
      void channelAccountId;
      return projection;
    });
  }

  async activateLegacyAccountVersion(
    accountId: string,
    version: number,
    reason: string,
    context: ChannelManagementContext,
  ): Promise<ChannelAccountVersionRecord> {
    return this.postgres.transaction(async (transaction) => {
      const accountVersion = await this.repository.lockAccountVersion(transaction, accountId, version);
      if (!accountVersion) throw new NotFoundException({ code: 'CHANNEL_ACCOUNT_VERSION_NOT_FOUND' });
      if (accountVersion.status !== 'draft') throw new ConflictException({ code: 'CHANNEL_ACCOUNT_VERSION_NOT_DRAFT' });
      if (accountVersion.channel_status !== 'active'
        || accountVersion.account_status !== 'active'
        || accountVersion.supplier_status !== 'active'
        || accountVersion.connection_status !== 'published'
        || accountVersion.connection_supplier_id !== accountVersion.channel_supplier_id) {
        throw new ConflictException({ code: 'CHANNEL_ACCOUNT_NOT_ACTIVE' });
      }
      const activated = await this.repository.activateLegacyAccountVersion(
        transaction,
        accountVersion.id,
        context.principal.userId,
      );
      await this.repository.writeAudit(transaction, {
        requestId: context.requestId,
        actorUserId: context.principal.userId,
        action: 'payment_channel_account_version.legacy_draft_activated',
        resourceType: 'payment_channel_account_version',
        resourceId: activated.id,
        sourceIp: context.sourceIp,
        reason,
        beforeSummary: accountVersionSummary(accountVersion),
        afterSummary: accountVersionSummary(activated),
      });
      return activated;
    });
  }

  private assertMerchantRateMargin(input: {
    merchantOperatingRateBps: number;
    costRateBps: number;
    agentOperatingRateBps: number;
  }): void {
    if (input.merchantOperatingRateBps <= input.costRateBps + input.agentOperatingRateBps) {
      throw new ConflictException({ code: 'CHANNEL_MERCHANT_RATE_MARGIN_INVALID' });
    }
  }

  private async createAccountVersionInTransaction(
    transaction: PostgresTransaction,
    account: {
      id: string;
      status: 'active' | 'suspended' | 'archived';
      channel_status: 'active' | 'suspended' | 'archived';
      supplier_status: 'active' | 'suspended' | 'archived';
      channel_supplier_id: string;
    },
    input: {
      supplierConnectionVersionId: string;
      credentialRef: string;
      amountRuleType: ChannelAmountRuleType;
      fixedAmountsFen: readonly number[];
      minAmountFen?: number;
      maxAmountFen?: number;
      costRateBps: number;
      costFixedFeeFen: number;
      merchantOperatingRateBps: number;
      merchantOperatingFixedFeeFen: number;
      agentOperatingRateBps: number;
      agentOperatingFixedFeeFen: number;
      reason: string;
    },
    context: ChannelManagementContext,
  ): Promise<ChannelAccountVersionRecord> {
    this.assertMerchantRateMargin(input);
    if (account.status !== 'active' || account.channel_status !== 'active' || account.supplier_status !== 'active') {
      throw new ConflictException({ code: 'CHANNEL_ACCOUNT_NOT_ACTIVE' });
    }
    if (!await this.repository.connectionMatchesChannelSupplier(
      transaction,
      input.supplierConnectionVersionId,
      account.channel_supplier_id,
    )) {
      throw new ConflictException({ code: 'CHANNEL_SUPPLIER_CONNECTION_NOT_PUBLISHED' });
    }
    const version = await this.repository.createPublishedAccountVersion(transaction, {
      ...input,
      accountId: account.id,
      createdByUserId: context.principal.userId,
    });
    await this.repository.writeAudit(transaction, {
      requestId: context.requestId,
      actorUserId: context.principal.userId,
      action: 'payment_channel_rate_version.published',
      resourceType: 'payment_channel_rate_version',
      resourceId: version.id,
      sourceIp: context.sourceIp,
      reason: input.reason,
      afterSummary: accountVersionSummary(version),
    });
    return version;
  }
}
