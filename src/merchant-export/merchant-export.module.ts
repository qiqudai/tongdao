import { Module } from '@nestjs/common';

import { PersistenceModule } from '../persistence/persistence.module';
import { MerchantExportService } from './merchant-export.service';

@Module({
  imports: [PersistenceModule],
  providers: [MerchantExportService],
  exports: [MerchantExportService],
})
export class MerchantExportModule {}
