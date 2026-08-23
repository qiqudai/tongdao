import { Module } from '@nestjs/common';

import { ConsoleAccessModule } from '../console-access/console-access.module';
import { PersistenceModule } from '../persistence/persistence.module';
import { ManageAuditController } from './manage-audit.controller';
import { ManageAuditRepository } from './manage-audit.repository';
import { ManageAuditService } from './manage-audit.service';

@Module({
  imports: [ConsoleAccessModule, PersistenceModule],
  controllers: [ManageAuditController],
  providers: [ManageAuditRepository, ManageAuditService],
})
export class ManageAuditModule {}
