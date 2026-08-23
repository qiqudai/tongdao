import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { ConsolePrincipal } from '../console-access/console-principal';
import {
  MerchantOrderCatalogItem,
  MerchantOrderCatalogQuery,
  MerchantOrderCatalogRepository,
  MerchantOrderDetail,
  MerchantNotificationAttemptCatalogItem,
} from './merchant-order-catalog.repository';

@Injectable()
export class MerchantOrderCatalogService {
  constructor(private readonly merchantOrderCatalogRepository: MerchantOrderCatalogRepository) {}

  async listForPrincipal(principal: ConsolePrincipal, input: Omit<MerchantOrderCatalogQuery, 'merchantId'>): Promise<readonly MerchantOrderCatalogItem[]> {
    if (!principal.merchantId) throw new ForbiddenException({ code: 'MERCHANT_SCOPE_REQUIRED' });
    return this.merchantOrderCatalogRepository.listForMerchant({ ...input, merchantId: principal.merchantId });
  }

  async countForPrincipal(principal: ConsolePrincipal, input: Omit<MerchantOrderCatalogQuery, 'merchantId' | 'afterCreatedAt' | 'afterOrderId' | 'limit' | 'offset'>): Promise<number> {
    if (!principal.merchantId) throw new ForbiddenException({ code: 'MERCHANT_SCOPE_REQUIRED' });
    return this.merchantOrderCatalogRepository.countForMerchant({ ...input, merchantId: principal.merchantId });
  }

  async findForPrincipal(principal: ConsolePrincipal, orderId: string): Promise<MerchantOrderDetail> {
    if (!principal.merchantId) throw new ForbiddenException({ code: 'MERCHANT_SCOPE_REQUIRED' });
    const order = await this.merchantOrderCatalogRepository.findForMerchant(principal.merchantId, orderId);
    if (!order) throw new NotFoundException({ code: 'MERCHANT_ORDER_NOT_FOUND' });
    return order;
  }

  async listNotificationAttemptsForPrincipal(principal: ConsolePrincipal, input: {
    afterAttemptId?: string;
    afterStartedAt?: Date;
    createdFrom: Date;
    createdTo: Date;
    limit: number;
    merchantOrderNo?: string;
    notificationState?: 'pending' | 'inflight' | 'delivered' | 'failed' | 'stopped';
  }): Promise<readonly MerchantNotificationAttemptCatalogItem[]> {
    if (!principal.merchantId) throw new ForbiddenException({ code: 'MERCHANT_SCOPE_REQUIRED' });
    return this.merchantOrderCatalogRepository.listNotificationAttemptsForMerchant({
      ...input,
      merchantId: principal.merchantId,
    });
  }
}
