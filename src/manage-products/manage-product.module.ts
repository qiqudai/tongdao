import { Module } from '@nestjs/common';

import { ConsoleAccessModule } from '../console-access/console-access.module';
import { PersistenceModule } from '../persistence/persistence.module';
import { ManageProductController } from './manage-product.controller';
import { ManageProductRepository } from './manage-product.repository';
import { ManageProductService } from './manage-product.service';

@Module({
  imports: [ConsoleAccessModule, PersistenceModule],
  controllers: [ManageProductController],
  providers: [ManageProductRepository, ManageProductService],
})
export class ManageProductModule {}
