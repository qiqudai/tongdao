import { Module } from '@nestjs/common';

import { PersistenceModule } from '../persistence/persistence.module';
import { AgentSettlementService } from './agent-settlement.service';

/**
 * The settlement writer is shared by the agent API, operations API and task
 * process.  It intentionally exports no HTTP controllers: task deployments
 * must not expose agent or operations routes merely to run the daily job.
 */
@Module({
  imports: [PersistenceModule],
  providers: [AgentSettlementService],
  exports: [AgentSettlementService],
})
export class AgentSettlementModule {}
