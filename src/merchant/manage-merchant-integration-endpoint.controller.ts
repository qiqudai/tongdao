import { BadRequestException, Body, Controller, Get, Put, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';

import { ConsoleAuthGuard, ConsoleRequest } from '../console-access/console-auth.guard';
import { RequireConsoleAccess } from '../console-access/console-permission.decorator';
import { ConsolePermissionGuard } from '../console-access/console-permission.guard';
import { MerchantIntegrationEndpointService, normalizeMerchantPublicBaseUrl } from './merchant-integration-endpoint.service';

const updateSchema = z.object({
  publicBaseUrl: z.string().trim().min(1).max(2048).superRefine((value, context) => {
    try {
      normalizeMerchantPublicBaseUrl(value);
    } catch (error) {
      context.addIssue({ code: 'custom', message: error instanceof Error ? error.message : 'Invalid merchant public base URL.' });
    }
  }),
}).strict();

const platformMerchantRead = { permissionCodes: ['merchant:read'], subjectTypes: ['platform'] as const };
const platformMerchantWrite = {
  permissionCodes: ['merchant:write'],
  subjectTypes: ['platform'] as const,
  requireRecentMfa: true,
};

@Controller('manage/merchant-integration-endpoints')
@UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
export class ManageMerchantIntegrationEndpointController {
  constructor(private readonly merchantIntegrationEndpointService: MerchantIntegrationEndpointService) {}

  @Get()
  @RequireConsoleAccess(platformMerchantRead)
  read() {
    return this.merchantIntegrationEndpointService.read();
  }

  @Put()
  @RequireConsoleAccess(platformMerchantWrite)
  async update(@Body() body: unknown, @Req() request: ConsoleRequest) {
    const parsed = updateSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({
        code: 'INVALID_MERCHANT_INTEGRATION_ENDPOINT_CONFIG',
        issues: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
      });
    }
    return this.merchantIntegrationEndpointService.update(
      request.consolePrincipal!,
      parsed.data.publicBaseUrl,
      { requestId: request.id, sourceIp: request.ip },
    );
  }
}
