import { Module } from '@nestjs/common';

import { ConsoleAccessModule } from '../console-access/console-access.module';
import { PersistenceModule } from '../persistence/persistence.module';
import { PartnerPortalModule } from '../partner-portal/partner-portal.module';
import { PartnerWithdrawalModule } from '../partner-withdrawals/partner-withdrawal.module';
import { ServiceModule } from '../service/service.module';
import { AgentAuthController } from './agent-auth.controller';
import { AgentController } from './agent.controller';
import { AgentPortalController } from './agent-portal.controller';
import { AgentWithdrawalController } from './agent-withdrawal.controller';
import { AgentSettlementController } from './agent-settlement.controller';
import { AgentSettlementModule } from './agent-settlement.module';
import { AgentScopeController } from './agent-scope.controller';
import { AgentScopeRepository } from './agent-scope.repository';
import { AgentScopeService } from './agent-scope.service';

@Module({
  imports: [ConsoleAccessModule, PersistenceModule, ServiceModule, AgentSettlementModule, PartnerPortalModule, PartnerWithdrawalModule],
  controllers: [AgentController, AgentAuthController, AgentScopeController, AgentSettlementController, AgentPortalController, AgentWithdrawalController],
  providers: [AgentScopeRepository, AgentScopeService],
})
export class AgentModule {}
