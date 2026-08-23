import { Module } from '@nestjs/common';

import { ConsoleAccessModule } from '../console-access/console-access.module';
import { PersistenceModule } from '../persistence/persistence.module';
import { MerchantIntegrationEndpointService } from './merchant-integration-endpoint.service';

@Module({
  imports: [ConsoleAccessModule, PersistenceModule],
  providers: [MerchantIntegrationEndpointService],
  exports: [MerchantIntegrationEndpointService],
})
export class MerchantIntegrationEndpointModule {}
