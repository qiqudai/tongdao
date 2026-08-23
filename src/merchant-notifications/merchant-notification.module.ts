import { Module } from '@nestjs/common';

import { PersistenceModule } from '../persistence/persistence.module';
import { MerchantNotificationService } from './merchant-notification.service';

@Module({
  imports: [PersistenceModule],
  providers: [MerchantNotificationService],
  exports: [MerchantNotificationService],
})
export class MerchantNotificationModule {}
