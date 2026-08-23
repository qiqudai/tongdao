import { ForbiddenException, Injectable } from '@nestjs/common';

import { ConsolePrincipal } from '../console-access/console-principal';
import { MerchantCatalogStatus, MerchantProductCatalogRepository } from './merchant-product-catalog.repository';

@Injectable()
export class MerchantProductCatalogService {
  constructor(private readonly merchantProductCatalogRepository: MerchantProductCatalogRepository) {}

  async listForPrincipal(
    principal: ConsolePrincipal,
    input: {
      status?: MerchantCatalogStatus;
      afterProductCode?: string;
      displayName?: string;
      limit: number;
      offset?: number;
      productCode?: string;
    },
  ) {
    if (!principal.merchantId) {
      throw new ForbiddenException({ code: 'MERCHANT_SCOPE_REQUIRED' });
    }
    return this.merchantProductCatalogRepository.listForMerchant({ ...input, merchantId: principal.merchantId });
  }

  async listChannelRatesForPrincipal(principal: ConsolePrincipal) {
    if (!principal.merchantId) throw new ForbiddenException({ code: 'MERCHANT_SCOPE_REQUIRED' });
    return this.merchantProductCatalogRepository.listChannelRatesForMerchant(principal.merchantId);
  }
}
