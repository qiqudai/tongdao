import { Module } from '@nestjs/common';

import { ConsoleAccessModule } from '../console-access/console-access.module';
import { PersistenceModule } from '../persistence/persistence.module';
import { SettlementService } from './settlement.service';

@Module({
  imports: [ConsoleAccessModule, PersistenceModule],
  providers: [SettlementService],
  exports: [SettlementService],
})
export class SettlementModule {}
