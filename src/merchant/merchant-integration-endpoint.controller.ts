import { Controller, Get, UseGuards } from '@nestjs/common';

import { ConsoleAuthGuard } from '../console-access/console-auth.guard';
import { RequireConsoleAccess } from '../console-access/console-permission.decorator';
import { ConsolePermissionGuard } from '../console-access/console-permission.guard';
import { MerchantIntegrationEndpointService } from './merchant-integration-endpoint.service';

@Controller('merchant/integration-endpoints')
@UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
export class MerchantIntegrationEndpointController {
  constructor(private readonly merchantIntegrationEndpointService: MerchantIntegrationEndpointService) {}

  @Get()
  @RequireConsoleAccess({ permissionCodes: [], subjectTypes: ['merchant'] })
  read() {
    return this.merchantIntegrationEndpointService.read();
  }
}
