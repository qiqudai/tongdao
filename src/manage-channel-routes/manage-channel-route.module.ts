import { Module } from '@nestjs/common';

import { ConsoleAccessModule } from '../console-access/console-access.module';
import { PersistenceModule } from '../persistence/persistence.module';
import { ManageChannelRouteController } from './manage-channel-route.controller';
import { ManageChannelRouteRepository } from './manage-channel-route.repository';
import { ManageChannelRouteService } from './manage-channel-route.service';

@Module({
  imports: [ConsoleAccessModule, PersistenceModule],
  controllers: [ManageChannelRouteController],
  providers: [ManageChannelRouteRepository, ManageChannelRouteService],
})
export class ManageChannelRouteModule {}
