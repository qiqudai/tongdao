import { Injectable } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';

import { ApplicationConfigService, MerchantCredential } from '../config/application-config';
import { MerchantCredentialRepository } from './merchant-credential.repository';
import { MerchantPrincipal } from './merchant-principal';

function secretsMatch(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);

  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

@Injectable()
export class MerchantAccessService {
  private readonly credentials: MerchantCredential[];

  constructor(
    config: ApplicationConfigService,
    private readonly merchantCredentialRepository: MerchantCredentialRepository,
  ) {
    this.credentials = config.value.merchantCredentials;
  }

  async authenticate(apiKey: string): Promise<MerchantPrincipal | undefined> {
    if (this.merchantCredentialRepository.isConfigured()) {
      return this.merchantCredentialRepository.findPrincipalByApiKey(apiKey);
    }

    const credential = this.credentials.find((candidate) => secretsMatch(candidate.apiKey, apiKey));

    return credential ? { merchantId: credential.merchantId } : undefined;
  }

  async isRequestSourceAllowed(principal: MerchantPrincipal, sourceIp: string | undefined): Promise<boolean> {
    // Development-only JSON credentials have no durable application identity,
    // so an application-scoped policy cannot be evaluated for them. Production
    // API credentials always resolve through PostgreSQL and carry appId.
    return principal.appId
      ? this.merchantCredentialRepository.isSourceIpAllowed(principal.appId, sourceIp)
      : true;
  }

  async isCallbackTargetAllowed(principal: MerchantPrincipal, targetUrl: string): Promise<boolean> {
    return principal.appId
      ? this.merchantCredentialRepository.isCallbackTargetAllowed(principal.appId, targetUrl)
      : true;
  }
}
