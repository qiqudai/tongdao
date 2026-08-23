import { Module } from '@nestjs/common';

import { ConsoleAccessModule } from '../console-access/console-access.module';
import { MerchantNotificationModule } from '../merchant-notifications/merchant-notification.module';
import { PersistenceModule } from '../persistence/persistence.module';
import { ManageOrderCatalogController } from './manage-order-catalog.controller';
import { ManageOrderCatalogRepository } from './manage-order-catalog.repository';
import { ManageOrderCatalogService } from './manage-order-catalog.service';

@Module({
  imports: [ConsoleAccessModule, MerchantNotificationModule, PersistenceModule],
  controllers: [ManageOrderCatalogController],
  providers: [ManageOrderCatalogRepository, ManageOrderCatalogService],
})
export class ManageOrderCatalogModule {}
