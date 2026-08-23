import { BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';

import { digestApiKey } from '../access/merchant-credential.repository';
import { ApplicationConfigService } from '../config/application-config';
import { merchantCredentialAssociatedData } from '../core/merchant-credential-envelope';
import { decryptSecret, encryptSecret } from '../core/secret-envelope';
import { uuidv7 } from '../core/uuidv7';
import { PostgresService } from '../persistence/postgres.service';
import {
  ManageMerchantApplicationCatalogItem,
  ManageMerchantOnboardingResult,
  MerchantOnboardingConflictError,
  MerchantApplicationCredentialRecord,
  ManageMerchantApplicationStatus,
  ManageMerchantCatalogItem,
  ManageMerchantCatalogRepository,
  ManageMerchantProductCatalogItem,
  ManageMerchantProductStatus,
  ManageMerchantStatus,
} from './manage-merchant-catalog.repository';
import { assertConsolePasswordPolicy, hashConsolePassword } from '../console-access/console-password';
import { ConsolePrincipal } from '../console-access/console-principal';

export interface MerchantApplicationCredentials {
  apiKey: string;
  application: ManageMerchantApplicationCatalogItem;
  signing: {
    algorithm: 'md5';
    key: string;
    version: string;
  };
}

function generateApplicationId(): string {
  return `app_${randomBytes(18).toString('base64url')}`;
}

function generateApiKey(): string {
  return `mch_live_${randomBytes(32).toString('base64url')}`;
}

function generateSigningKey(): string {
  return randomBytes(32).toString('hex');
}

@Injectable()
export class ManageMerchantCatalogService {
  constructor(
    private readonly config: ApplicationConfigService,
    private readonly manageMerchantCatalogRepository: ManageMerchantCatalogRepository,
    private readonly postgres: PostgresService,
  ) {}

  list(input: {
    afterMerchantNo?: string;
    limit: number;
    merchantNo?: string;
    status?: ManageMerchantStatus;
  }): Promise<readonly ManageMerchantCatalogItem[]> {
    return this.manageMerchantCatalogRepository.list(input);
  }

  async find(merchantId: string): Promise<ManageMerchantCatalogItem> {
    const merchant = await this.manageMerchantCatalogRepository.find(merchantId);
    if (!merchant) throw new NotFoundException({ code: 'MANAGE_MERCHANT_NOT_FOUND' });
    return merchant;
  }

  async update(
    principal: ConsolePrincipal,
    input: {
      agentId?: string | null;
      displayName?: string;
      merchantId: string;
      payoutEnabled?: boolean;
      status?: Extract<ManageMerchantStatus, 'active' | 'suspended'>;
    },
    context: { requestId: string; sourceIp?: string },
  ): Promise<ManageMerchantCatalogItem> {
    return this.postgres.transaction(async (transaction) => {
      const before = await this.manageMerchantCatalogRepository.lockMerchant(input.merchantId, transaction);
      if (!before) throw new NotFoundException({ code: 'MANAGE_MERCHANT_NOT_FOUND' });
      const changesOperationalPermission = input.status !== undefined || input.payoutEnabled !== undefined;
      if (changesOperationalPermission && before.status !== 'active' && before.status !== 'suspended') {
        throw new ConflictException({ code: 'MANAGE_MERCHANT_STATUS_NOT_CONTROLLABLE' });
      }
      if (input.agentId) {
        const activeAgent = await this.manageMerchantCatalogRepository.hasActiveAgent(transaction, input.agentId);
        if (!activeAgent) throw new ConflictException({ code: 'MANAGE_MERCHANT_AGENT_NOT_ACTIVE' });
      }
      const updated = await this.manageMerchantCatalogRepository.updateMerchant(transaction, input);
      if (!updated) throw new NotFoundException({ code: 'MANAGE_MERCHANT_NOT_FOUND' });
      if (input.status === 'suspended' && before.status !== 'suspended') {
        await this.manageMerchantCatalogRepository.revokeMerchantSessions(transaction, input.merchantId);
      }
      await this.manageMerchantCatalogRepository.recordMerchantUpdate(transaction, {
        actorUserId: principal.userId,
        merchantId: input.merchantId,
        requestId: context.requestId,
        sourceIp: context.sourceIp,
        beforeSummary: {
          agentNo: before.agentNo ?? null,
          displayName: before.displayName,
          payoutEnabled: before.payoutEnabled,
          status: before.status,
        },
        afterSummary: {
          agentNo: updated.agentNo ?? null,
          displayName: updated.displayName,
          payoutEnabled: updated.payoutEnabled,
          status: updated.status,
        },
      });
      return updated;
    });
  }

  async listApplications(input: {
    afterAppId?: string;
    limit: number;
    merchantId: string;
    status?: ManageMerchantApplicationStatus;
  }): Promise<readonly ManageMerchantApplicationCatalogItem[]> {
    await this.find(input.merchantId);
    return this.manageMerchantCatalogRepository.listApplications(input);
  }

  async listProducts(input: {
    afterProductCode?: string;
    limit: number;
    merchantId: string;
    status?: ManageMerchantProductStatus;
  }): Promise<readonly ManageMerchantProductCatalogItem[]> {
    await this.find(input.merchantId);
    return this.manageMerchantCatalogRepository.listProducts(input);
  }

  async onboard(
    principal: ConsolePrincipal,
    input: { displayName: string; loginName: string; password: string },
    context: { requestId: string; sourceIp?: string },
  ): Promise<ManageMerchantOnboardingResult> {
    this.assertPasswordPolicy(input.password);
    const credentialKey = this.requireActiveCredentialKey();
    const applicationId = uuidv7();
    const apiKey = generateApiKey();
    const signingKey = generateSigningKey();
    const apiKeyEnvelope = encryptSecret(
      apiKey,
      credentialKey.key,
      merchantCredentialAssociatedData(applicationId, 'api_key'),
    );
    const signingKeyEnvelope = encryptSecret(
      signingKey,
      credentialKey.key,
      merchantCredentialAssociatedData(applicationId, 'signing_key'),
    );
    const passwordHash = await hashConsolePassword(input.password);
    try {
      return await this.postgres.transaction(async (transaction) => {
        const merchantId = await this.manageMerchantCatalogRepository.allocateMerchantId(transaction);
        if (!merchantId) {
          throw new ServiceUnavailableException({ code: 'MERCHANT_NUMBER_CAPACITY_EXHAUSTED' });
        }
        const merchantOwnerRoleId = await this.manageMerchantCatalogRepository.findMerchantOwnerRoleId(transaction);
        if (!merchantOwnerRoleId) {
          throw new ServiceUnavailableException({ code: 'MERCHANT_OWNER_ROLE_UNAVAILABLE' });
        }
        return this.manageMerchantCatalogRepository.createOnboardedMerchant(transaction, {
          actorUserId: principal.userId,
          apiKeyCiphertext: apiKeyEnvelope.ciphertext,
          apiKeyEncryptionKeyId: credentialKey.keyId,
          apiKeyHash: digestApiKey(apiKey),
          apiKeyInitializationVector: apiKeyEnvelope.initializationVector,
          apiKeyAuthenticationTag: apiKeyEnvelope.authenticationTag,
          applicationId,
          applicationIdValue: generateApplicationId(),
          applicationName: input.displayName,
          displayName: input.displayName,
          loginName: input.loginName,
          merchantId,
          merchantNo: merchantId,
          merchantOwnerRoleId,
          passwordHash,
          requestId: context.requestId,
          signingKeyCiphertext: signingKeyEnvelope.ciphertext,
          signingKeyEncryptionKeyId: credentialKey.keyId,
          signingKeyInitializationVector: signingKeyEnvelope.initializationVector,
          signingKeyAuthenticationTag: signingKeyEnvelope.authenticationTag,
          sourceIp: context.sourceIp,
        });
      });
    } catch (error) {
      if (error instanceof MerchantOnboardingConflictError) {
        throw new ConflictException({ code: error.code });
      }
      throw error;
    }
  }

  async revealApplicationCredentials(
    principal: ConsolePrincipal,
    input: { applicationId: string; merchantId: string },
    context: { requestId: string; sourceIp?: string },
  ): Promise<MerchantApplicationCredentials> {
    return this.postgres.transaction(async (transaction) => {
      const credential = await this.manageMerchantCatalogRepository.findApplicationCredentials(transaction, {
        ...input,
        lock: true,
      });
      if (!credential) throw new NotFoundException({ code: 'MANAGE_MERCHANT_APPLICATION_NOT_FOUND' });
      const apiKey = this.decryptApplicationSecret(credential, 'api_key');
      const signingKey = this.decryptApplicationSecret(credential, 'signing_key');
      await this.manageMerchantCatalogRepository.recordCredentialReveal(transaction, {
        actorUserId: principal.userId,
        applicationId: input.applicationId,
        credentialVersion: credential.application.credentialVersion,
        merchantId: input.merchantId,
        requestId: context.requestId,
        sourceIp: context.sourceIp,
      });
      return {
        apiKey,
        application: credential.application,
        signing: {
          algorithm: 'md5',
          key: signingKey,
          version: credential.application.signingKeyVersion,
        },
      };
    });
  }

  async rotateApplicationCredentials(
    principal: ConsolePrincipal,
    input: { applicationId: string; merchantId: string },
    context: { requestId: string; sourceIp?: string },
  ): Promise<ManageMerchantApplicationCatalogItem> {
    const credentialKey = this.requireActiveCredentialKey();
    return this.postgres.transaction(async (transaction) => {
      const current = await this.manageMerchantCatalogRepository.findApplicationCredentials(transaction, {
        ...input,
        lock: true,
      });
      if (!current) throw new NotFoundException({ code: 'MANAGE_MERCHANT_APPLICATION_NOT_FOUND' });
      if (current.application.status !== 'active') {
        throw new ConflictException({ code: 'MERCHANT_APPLICATION_CREDENTIAL_ROTATION_FORBIDDEN' });
      }
      const credentialVersion = current.application.credentialVersion + 1;
      if (!Number.isSafeInteger(credentialVersion)) {
        throw new ConflictException({ code: 'MERCHANT_APPLICATION_CREDENTIAL_VERSION_EXHAUSTED' });
      }
      const apiKey = generateApiKey();
      const signingKey = generateSigningKey();
      const apiKeyEnvelope = encryptSecret(
        apiKey,
        credentialKey.key,
        merchantCredentialAssociatedData(input.applicationId, 'api_key'),
      );
      const signingKeyEnvelope = encryptSecret(
        signingKey,
        credentialKey.key,
        merchantCredentialAssociatedData(input.applicationId, 'signing_key'),
      );
      const updated = await this.manageMerchantCatalogRepository.rotateApplicationCredentials(transaction, {
        actorUserId: principal.userId,
        apiKeyCiphertext: apiKeyEnvelope.ciphertext,
        apiKeyEncryptionKeyId: credentialKey.keyId,
        apiKeyHash: digestApiKey(apiKey),
        apiKeyInitializationVector: apiKeyEnvelope.initializationVector,
        apiKeyAuthenticationTag: apiKeyEnvelope.authenticationTag,
        applicationId: input.applicationId,
        credentialVersion,
        merchantId: input.merchantId,
        requestId: context.requestId,
        signingKeyCiphertext: signingKeyEnvelope.ciphertext,
        signingKeyEncryptionKeyId: credentialKey.keyId,
        signingKeyInitializationVector: signingKeyEnvelope.initializationVector,
        signingKeyAuthenticationTag: signingKeyEnvelope.authenticationTag,
        sourceIp: context.sourceIp,
      });
      if (!updated) throw new ConflictException({ code: 'MERCHANT_APPLICATION_CREDENTIAL_ROTATION_FORBIDDEN' });
      return updated;
    });
  }

  private assertPasswordPolicy(password: string): void {
    try {
      assertConsolePasswordPolicy(password);
    } catch {
      throw new BadRequestException({
        code: 'CONSOLE_PASSWORD_POLICY_VIOLATION',
        message: 'Password must be 12-256 characters and include uppercase, lowercase, and numeric characters.',
      });
    }
  }

  private decryptApplicationSecret(
    credential: MerchantApplicationCredentialRecord,
    kind: 'api_key' | 'signing_key',
  ): string {
    const encrypted = kind === 'api_key'
      ? {
        authenticationTag: credential.apiKeyAuthenticationTag,
        ciphertext: credential.apiKeyCiphertext,
        initializationVector: credential.apiKeyInitializationVector,
        keyId: credential.apiKeyEncryptionKeyId,
      }
      : {
        authenticationTag: credential.signingKeyAuthenticationTag,
        ciphertext: credential.signingKeyCiphertext,
        initializationVector: credential.signingKeyInitializationVector,
        keyId: credential.signingKeyEncryptionKeyId,
      };
    const { authenticationTag, ciphertext, initializationVector, keyId } = encrypted;
    if (!ciphertext || !initializationVector || !authenticationTag || !keyId) {
      throw new ServiceUnavailableException({ code: 'MERCHANT_APPLICATION_CREDENTIAL_UNAVAILABLE' });
    }
    const key = this.config.value.consoleCredentialEncryptionKeys.get(keyId);
    if (!key) throw new ServiceUnavailableException({ code: 'MERCHANT_APPLICATION_CREDENTIAL_KEY_UNAVAILABLE' });
    try {
      return decryptSecret(
        { authenticationTag, ciphertext, initializationVector },
        key,
        merchantCredentialAssociatedData(credential.application.id, kind),
      );
    } catch {
      throw new ServiceUnavailableException({ code: 'MERCHANT_APPLICATION_CREDENTIAL_UNAVAILABLE' });
    }
  }

  private requireActiveCredentialKey(): { key: Buffer; keyId: string } {
    const keyId = this.config.value.consoleCredentialActiveKeyId;
    const key = keyId ? this.config.value.consoleCredentialEncryptionKeys.get(keyId) : undefined;
    if (!keyId || !key) {
      throw new ServiceUnavailableException({ code: 'MERCHANT_APPLICATION_CREDENTIAL_KEY_UNAVAILABLE' });
    }
    return { key, keyId };
  }
}
