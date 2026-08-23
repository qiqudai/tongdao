import { Module } from '@nestjs/common';

import { ConsoleAccessModule } from '../console-access/console-access.module';
import { PersistenceModule } from '../persistence/persistence.module';
import { ManageMerchantCatalogController } from './manage-merchant-catalog.controller';
import { ManageMerchantCatalogRepository } from './manage-merchant-catalog.repository';
import { ManageMerchantCatalogService } from './manage-merchant-catalog.service';

@Module({
  imports: [ConsoleAccessModule, PersistenceModule],
  controllers: [ManageMerchantCatalogController],
  providers: [ManageMerchantCatalogRepository, ManageMerchantCatalogService],
})
export class ManageMerchantCatalogModule {}
