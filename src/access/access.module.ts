import { Module } from '@nestjs/common';

import { AccessController } from './access.controller';
import { MerchantAccessGuard } from './merchant-access.guard';
import { MerchantCredentialRepository } from './merchant-credential.repository';
import { MerchantAccessService } from './merchant-access.service';
import { PersistenceModule } from '../persistence/persistence.module';

@Module({
  imports: [PersistenceModule],
  controllers: [AccessController],
  providers: [MerchantAccessService, MerchantAccessGuard, MerchantCredentialRepository],
  exports: [MerchantAccessGuard, MerchantAccessService],
})
export class AccessModule {}
