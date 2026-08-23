import { BadRequestException, Body, Controller, Get, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';

import { ConsoleAuthGuard, ConsoleRequest } from './console-auth.guard';
import { ConsoleAuthService } from './console-auth.service';
import { RequireConsoleAccess } from './console-permission.decorator';
import { ConsolePermissionGuard } from './console-permission.guard';

const identifierSchema = z.string().regex(/^[1-9]\d{0,9}$/);
const mfaResetSchema = z.object({
  reason: z.string().trim().min(5).max(500),
}).strict();
const policySchema = z.object({
  maxConcurrentSessions: z.number().int().min(0).max(10_000),
  passwordExpiryReminderDays: z.number().int().min(0).max(3650),
  requireMfaForSecurityOperations: z.boolean(),
  requireMfaForNetworkAllowlist: z.boolean(),
  requireMfaForSessionRevocation: z.boolean(),
}).strict();

const platformSecurityPolicyRead = {
  permissionCodes: ['security:policy:read'],
  subjectTypes: ['platform'] as const,
};
const platformSecurityPolicyWrite = {
  permissionCodes: ['security:policy:write'],
  subjectTypes: ['platform'] as const,
  requireRecentMfa: true,
};
const platformMfaReset = {
  permissionCodes: ['security:mfa:reset'],
  subjectTypes: ['platform'] as const,
  requireRecentMfa: true,
  mfaPolicyKey: 'security' as const,
};

function parseOrThrow<T>(schema: z.ZodType<T>, value: unknown, code: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new BadRequestException({
      code,
      issues: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
    });
  }
  return parsed.data;
}

@Controller('manage/security')
@UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
export class ConsoleSecurityController {
  constructor(private readonly consoleAuthService: ConsoleAuthService) {}

  @Get('policy')
  @RequireConsoleAccess(platformSecurityPolicyRead)
  async policy() {
    return this.consoleAuthService.securityPolicy();
  }

  @Put('policy')
  @RequireConsoleAccess(platformSecurityPolicyWrite)
  async updatePolicy(@Body() body: unknown, @Req() request: ConsoleRequest) {
    return this.consoleAuthService.updateSecurityPolicy(
      request.consolePrincipal!,
      parseOrThrow(policySchema, body, 'INVALID_CONSOLE_SECURITY_POLICY'),
      { requestId: request.id, sourceIp: request.ip },
    );
  }

  @Post('users/:userId/mfa/reset')
  @RequireConsoleAccess(platformMfaReset)
  async resetMfa(@Param('userId') userId: unknown, @Body() body: unknown, @Req() request: ConsoleRequest) {
    return this.consoleAuthService.resetMfa(request.consolePrincipal!, {
      targetUserId: parseOrThrow(identifierSchema, userId, 'INVALID_CONSOLE_USER_ID'),
      ...parseOrThrow(mfaResetSchema, body, 'INVALID_CONSOLE_MFA_RESET_REQUEST'),
    }, { requestId: request.id, sourceIp: request.ip });
  }
}
