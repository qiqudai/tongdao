import { Global, Module } from '@nestjs/common';

import { ApplicationConfigService } from './application-config';

@Global()
@Module({
  providers: [ApplicationConfigService],
  exports: [ApplicationConfigService],
})
export class ConfigModule {}
