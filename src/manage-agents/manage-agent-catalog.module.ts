import { Module } from '@nestjs/common';

import { ConsoleAccessModule } from '../console-access/console-access.module';
import { PersistenceModule } from '../persistence/persistence.module';
import { ManageAgentCatalogController } from './manage-agent-catalog.controller';
import { ManageAgentCatalogRepository } from './manage-agent-catalog.repository';
import { ManageAgentCatalogService } from './manage-agent-catalog.service';

@Module({
  imports: [ConsoleAccessModule, PersistenceModule],
  controllers: [ManageAgentCatalogController],
  providers: [ManageAgentCatalogRepository, ManageAgentCatalogService],
})
export class ManageAgentCatalogModule {}
