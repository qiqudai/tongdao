import { Module } from '@nestjs/common';

import { ConsoleAccessModule } from '../console-access/console-access.module';
import { PersistenceModule } from '../persistence/persistence.module';
import { PartnerPortalModule } from '../partner-portal/partner-portal.module';
import { PartnerWithdrawalModule } from '../partner-withdrawals/partner-withdrawal.module';
import { ServiceModule } from '../service/service.module';
import { ChannelAuthController } from './channel-auth.controller';
import { ChannelPortalController } from './channel-portal.controller';
import { ChannelWithdrawalController } from './channel-withdrawal.controller';

@Module({
  imports: [ConsoleAccessModule, PersistenceModule, ServiceModule, PartnerPortalModule, PartnerWithdrawalModule],
  controllers: [ChannelAuthController, ChannelPortalController, ChannelWithdrawalController],
})
export class ChannelModule {}
