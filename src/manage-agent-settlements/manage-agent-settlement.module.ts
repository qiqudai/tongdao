import { Module } from '@nestjs/common';

import { AgentSettlementModule } from '../agent/agent-settlement.module';
import { ConsoleAccessModule } from '../console-access/console-access.module';
import { ManageAgentSettlementController } from '../agent/manage-agent-settlement.controller';

@Module({
  imports: [ConsoleAccessModule, AgentSettlementModule],
  controllers: [ManageAgentSettlementController],
})
export class ManageAgentSettlementModule {}
