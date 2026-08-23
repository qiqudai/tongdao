import { Module } from '@nestjs/common';

import { PersistenceModule } from '../persistence/persistence.module';
import { PartnerSettlementService } from './partner-settlement.service';

@Module({
  imports: [PersistenceModule],
  providers: [PartnerSettlementService],
  exports: [PartnerSettlementService],
})
export class PartnerWithdrawalModule {}
