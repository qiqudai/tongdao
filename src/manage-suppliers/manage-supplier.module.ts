import { Module } from '@nestjs/common';

import { ConsoleAccessModule } from '../console-access/console-access.module';
import { PersistenceModule } from '../persistence/persistence.module';
import { ManageSupplierController } from './manage-supplier.controller';
import { ManageSupplierRepository } from './manage-supplier.repository';
import { ManageSupplierService } from './manage-supplier.service';

@Module({
  imports: [ConsoleAccessModule, PersistenceModule],
  controllers: [ManageSupplierController],
  providers: [ManageSupplierRepository, ManageSupplierService],
})
export class ManageSupplierModule {}
