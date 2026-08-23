import { ForbiddenException, Injectable } from '@nestjs/common';

import { ConsolePrincipal } from '../console-access/console-principal';
import { MerchantFinanceCatalogQuery, MerchantFinanceCatalogRepository } from './merchant-finance-catalog.repository';

@Injectable()
export class MerchantFinanceCatalogService {
  constructor(private readonly merchantFinanceCatalogRepository: MerchantFinanceCatalogRepository) {}

  async listForPrincipal(
    principal: ConsolePrincipal,
    input: Omit<MerchantFinanceCatalogQuery, 'merchantId'>,
  ) {
    if (principal.subjectType !== 'merchant' || !principal.merchantId) {
      throw new ForbiddenException({ code: 'MERCHANT_SCOPE_REQUIRED' });
    }
    return this.merchantFinanceCatalogRepository.listForMerchant({ ...input, merchantId: principal.merchantId });
  }
}
