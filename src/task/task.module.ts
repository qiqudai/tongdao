import { Module } from '@nestjs/common';

import { ServiceModule } from '../service/service.module';
import { AgentSettlementModule } from '../agent/agent-settlement.module';
import { PersistenceModule } from '../persistence/persistence.module';
import { MerchantNotificationModule } from '../merchant-notifications/merchant-notification.module';
import { MerchantExportModule } from '../merchant-export/merchant-export.module';
import { ColdArchiveService } from './cold-archive.service';
import { AgentSettlementWorker } from './agent-settlement.worker';
import { MerchantExportWorker } from '../merchant-export/merchant-export.worker';
import { MerchantNotificationWorker } from './merchant-notification.worker';
import { TaskController } from './task.controller';

@Module({
  imports: [PersistenceModule, ServiceModule, MerchantNotificationModule, MerchantExportModule, AgentSettlementModule],
  controllers: [TaskController],
  providers: [ColdArchiveService, MerchantNotificationWorker, MerchantExportWorker, AgentSettlementWorker],
  exports: [ColdArchiveService],
})
export class TaskModule {}
