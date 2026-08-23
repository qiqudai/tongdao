import { Module } from '@nestjs/common';

import { PersistenceModule } from '../persistence/persistence.module';
import { ConsoleAuthGuard } from './console-auth.guard';
import { ConsoleAuthRepository } from './console-auth.repository';
import { ConsoleAuthService } from './console-auth.service';
import { ConsolePermissionGuard } from './console-permission.guard';
import { ConsoleIdentityRepository } from './console-identity.repository';
import { ConsoleIdentityService } from './console-identity.service';

@Module({
  imports: [PersistenceModule],
  providers: [
    ConsoleAuthRepository,
    ConsoleAuthService,
    ConsoleAuthGuard,
    ConsolePermissionGuard,
    ConsoleIdentityRepository,
    ConsoleIdentityService,
  ],
  exports: [ConsoleAuthGuard, ConsolePermissionGuard, ConsoleAuthRepository, ConsoleAuthService, ConsoleIdentityService],
})
export class ConsoleAccessModule {}
