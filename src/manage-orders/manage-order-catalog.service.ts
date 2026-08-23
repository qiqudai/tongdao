import { Injectable, NotFoundException } from '@nestjs/common';

import {
  ManageOrderCatalogItem,
  ManageOrderCatalogRepository,
  ManageOrderDetail,
  ManageOrderStatus,
} from './manage-order-catalog.repository';

@Injectable()
export class ManageOrderCatalogService {
  constructor(private readonly manageOrderCatalogRepository: ManageOrderCatalogRepository) {}

  list(input: {
    afterCreatedAt?: Date;
    afterOrderId?: string;
    amountFromFen?: number;
    amountToFen?: number;
    appId?: string;
    createdFrom: Date;
    createdTo: Date;
    limit: number;
    merchantNo?: string;
    merchantOrderNo?: string;
    notificationStatus?: string;
    orderStatus?: ManageOrderStatus;
    productCode?: string;
    reconciliationStatus?: string;
    repairStatus?: string;
  }): Promise<readonly ManageOrderCatalogItem[]> {
    return this.manageOrderCatalogRepository.list(input);
  }

  financialOverview(input: { createdFrom: Date; createdTo: Date }) {
    return this.manageOrderCatalogRepository.financialOverview(input);
  }

  async find(orderId: string): Promise<ManageOrderDetail> {
    const order = await this.manageOrderCatalogRepository.find(orderId);
    if (!order) throw new NotFoundException({ code: 'MANAGE_ORDER_NOT_FOUND' });
    return order;
  }

  async listNotificationAttempts(input: {
    afterAttemptId?: string;
    afterStartedAt?: Date;
    limit: number;
    orderId: string;
  }) {
    const attempts = await this.manageOrderCatalogRepository.listNotificationAttempts(input);
    if (!attempts) throw new NotFoundException({ code: 'MANAGE_ORDER_NOT_FOUND' });
    return attempts;
  }
}
