import { BadRequestException, Body, Controller, Get, Put, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';

import { ConsoleAuthGuard, ConsoleRequest } from '../console-access/console-auth.guard';
import { RequireConsoleAccess } from '../console-access/console-permission.decorator';
import { ConsolePermissionGuard } from '../console-access/console-permission.guard';
import { MerchantSuccessRateThresholdService } from './merchant-success-rate-threshold.service';

const percentSchema = z.number().finite().min(0).max(100).refine(
  (value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-8,
  '阈值最多保留两位小数。',
);
const updateSchema = z.object({
  criticalThresholdPercent: percentSchema,
  lowThresholdPercent: percentSchema,
  goodThresholdPercent: percentSchema,
  highThresholdPercent: percentSchema,
}).strict().superRefine((value, context) => {
  if (!(value.criticalThresholdPercent < value.lowThresholdPercent)) {
    context.addIssue({ code: 'custom', path: ['lowThresholdPercent'], message: '“偏低上限”必须高于“较低上限”。' });
  }
  if (!(value.lowThresholdPercent < value.goodThresholdPercent)) {
    context.addIssue({ code: 'custom', path: ['goodThresholdPercent'], message: '“较好”阈值必须高于“偏低”阈值。' });
  }
  if (!(value.goodThresholdPercent < value.highThresholdPercent)) {
    context.addIssue({ code: 'custom', path: ['highThresholdPercent'], message: '“较高”阈值必须高于“较好”阈值。' });
  }
});

const platformMerchantRead = { permissionCodes: ['merchant:read'], subjectTypes: ['platform'] as const };
const platformMerchantWrite = {
  permissionCodes: ['merchant:write'],
  subjectTypes: ['platform'] as const,
  requireRecentMfa: true,
};

@Controller('manage/merchant-success-rate-thresholds')
@UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
export class ManageMerchantSuccessRateThresholdController {
  constructor(private readonly merchantSuccessRateThresholdService: MerchantSuccessRateThresholdService) {}

  @Get()
  @RequireConsoleAccess(platformMerchantRead)
  read() {
    return this.merchantSuccessRateThresholdService.read();
  }

  @Put()
  @RequireConsoleAccess(platformMerchantWrite)
  async update(@Body() body: unknown, @Req() request: ConsoleRequest) {
    const parsed = updateSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({
        code: 'INVALID_MERCHANT_SUCCESS_RATE_THRESHOLD_CONFIG',
        issues: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
      });
    }
    return this.merchantSuccessRateThresholdService.update(
      request.consolePrincipal!,
      parsed.data,
      { requestId: request.id, sourceIp: request.ip },
    );
  }
}
