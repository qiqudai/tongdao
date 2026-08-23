import { Module } from '@nestjs/common';

import { ConsoleAccessModule } from '../console-access/console-access.module';
import { PersistenceModule } from '../persistence/persistence.module';
import { ManageChannelController } from './manage-channel.controller';
import { ManageChannelRepository } from './manage-channel.repository';
import { ManageChannelService } from './manage-channel.service';

@Module({
  imports: [ConsoleAccessModule, PersistenceModule],
  controllers: [ManageChannelController],
  providers: [ManageChannelRepository, ManageChannelService],
})
export class ManageChannelModule {}
