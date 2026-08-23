import { Module } from '@nestjs/common';

import { ConsoleAccessModule } from '../console-access/console-access.module';
import { PersistenceModule } from '../persistence/persistence.module';
import { MerchantSuccessRateThresholdService } from './merchant-success-rate-threshold.service';

@Module({
  imports: [ConsoleAccessModule, PersistenceModule],
  providers: [MerchantSuccessRateThresholdService],
  exports: [MerchantSuccessRateThresholdService],
})
export class MerchantSuccessRateThresholdModule {}
