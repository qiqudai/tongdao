import { Module, Type } from '@nestjs/common';

import { AgentModule } from '../agent/agent.module';
import { ChannelModule } from '../channel/channel.module';
import { CoreModule } from '../core/core.module';
import { GatewayModule } from '../gateway/gateway.module';
import { HealthModule } from '../health/health.module';
import { ManageModule } from '../manage/manage.module';
import { MerchantModule } from '../merchant/merchant.module';
import { MetricsModule } from '../metrics/metrics.module';
import { TaskModule } from '../task/task.module';
import { ApplicationMode } from '../core/application-mode';

@Module({
  imports: [CoreModule, HealthModule, MetricsModule],
})
export class PlatformModule {}

@Module({
  imports: [PlatformModule, GatewayModule],
})
export class GatewayRuntimeModule {}

@Module({
  imports: [PlatformModule, ManageModule],
})
export class ManageRuntimeModule {}

@Module({
  imports: [PlatformModule, MerchantModule],
})
export class MerchantRuntimeModule {}

@Module({
  imports: [PlatformModule, ChannelModule],
})
export class ChannelRuntimeModule {}

@Module({
  imports: [PlatformModule, AgentModule],
})
export class AgentRuntimeModule {}

@Module({
  imports: [PlatformModule, TaskModule],
})
export class TaskRuntimeModule {}

@Module({
  imports: [PlatformModule, GatewayModule, ManageModule, MerchantModule, ChannelModule, AgentModule, TaskModule],
})
export class AllInOneRuntimeModule {}

export function runtimeModuleForMode(mode: ApplicationMode): Type<unknown> {
  switch (mode) {
    case 'gateway':
      return GatewayRuntimeModule;
    case 'manage':
      return ManageRuntimeModule;
    case 'merchant':
      return MerchantRuntimeModule;
    case 'channel':
      return ChannelRuntimeModule;
    case 'agent':
      return AgentRuntimeModule;
    case 'task':
      return TaskRuntimeModule;
    case 'all':
      return AllInOneRuntimeModule;
  }
}
