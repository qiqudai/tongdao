import { Module } from '@nestjs/common';

import { ConsoleAccessModule } from '../console-access/console-access.module';
import { PersistenceModule } from '../persistence/persistence.module';
import { TaskModule } from '../task/task.module';
import { ManageColdArchiveController } from './manage-cold-archive.controller';
import { ManageColdArchiveService } from './manage-cold-archive.service';

@Module({
  imports: [ConsoleAccessModule, PersistenceModule, TaskModule],
  controllers: [ManageColdArchiveController],
  providers: [ManageColdArchiveService],
})
export class ManageColdArchiveModule {}
