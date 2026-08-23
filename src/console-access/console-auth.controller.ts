import { BadRequestException, Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';

import { ConsoleAuthGuard, ConsoleRequest } from './console-auth.guard';
import { ConsoleAuthService } from './console-auth.service';
import { RequireConsoleAccess } from './console-permission.decorator';
import { ConsolePermissionGuard } from './console-permission.guard';

const consoleLoginSchema = z.object({
  loginName: z.string().trim().min(3).max(96),
  password: z.string().min(12).max(256),
  subjectType: z.literal('platform'),
  mfaCode: z.string().regex(/^\d{6}$/).optional(),
}).strict();
const mfaEnrollmentSchema = z.object({ password: z.string().min(12).max(256) }).strict();
const mfaConfirmationSchema = z.object({ code: z.string().regex(/^\d{6}$/) }).strict();

const platformConsoleAccess = { permissionCodes: [], subjectTypes: ['platform'] as const };
const platformConsoleBootstrapAccess = {
  ...platformConsoleAccess,
  allowMfaEnrollment: true,
};

@Controller('manage/auth')
export class ConsoleAuthController {
  constructor(private readonly consoleAuthService: ConsoleAuthService) {}

  @Post('login')
  async login(@Body() body: unknown, @Req() request: ConsoleRequest) {
    const parsed = consoleLoginSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({
        code: 'INVALID_CONSOLE_LOGIN_REQUEST',
        issues: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
      });
    }

    return this.consoleAuthService.login(parsed.data, {
      requestId: request.id,
      sourceIp: request.ip,
      userAgent: typeof request.headers['user-agent'] === 'string' ? request.headers['user-agent'] : undefined,
    });
  }

  @Get('me')
  @UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
  @RequireConsoleAccess(platformConsoleBootstrapAccess)
  async me(@Req() request: ConsoleRequest) {
    const principal = request.consolePrincipal!;
    return {
      userId: principal.userId,
      loginName: principal.loginName,
      subjectType: principal.subjectType,
      merchantId: principal.merchantId,
      agentId: principal.agentId,
      channelPartnerId: principal.channelPartnerId,
      mfaRequired: principal.mfaRequired,
      mfaVerifiedAt: principal.mfaVerifiedAt,
      mfaStatus: await this.consoleAuthService.getMfaStatus(principal),
      mfaPolicy: await this.consoleAuthService.securityPolicy(),
      permissionCodes: principal.permissionCodes,
    };
  }

  @Post('logout')
  @UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
  @RequireConsoleAccess(platformConsoleBootstrapAccess)
  async logout(@Req() request: ConsoleRequest) {
    await this.consoleAuthService.logout(request.consolePrincipal!, request.id);
    return { status: 'ok' };
  }

  @Post('mfa/enroll')
  @UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
  @RequireConsoleAccess(platformConsoleBootstrapAccess)
  async beginMfaEnrollment(@Body() body: unknown, @Req() request: ConsoleRequest) {
    const parsed = mfaEnrollmentSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException({ code: 'INVALID_CONSOLE_MFA_ENROLLMENT_REQUEST' });
    return this.consoleAuthService.beginMfaEnrollment(request.consolePrincipal!, parsed.data.password, {
      requestId: request.id,
      sourceIp: request.ip,
    });
  }

  @Post('mfa/confirm')
  @UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
  @RequireConsoleAccess(platformConsoleBootstrapAccess)
  async confirmMfaEnrollment(@Body() body: unknown, @Req() request: ConsoleRequest) {
    const parsed = mfaConfirmationSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException({ code: 'INVALID_CONSOLE_MFA_CONFIRMATION_REQUEST' });
    await this.consoleAuthService.confirmMfaEnrollment(request.consolePrincipal!, parsed.data.code, {
      requestId: request.id,
      sourceIp: request.ip,
    });
    return { status: 'ok' };
  }

  @Post('mfa/verify')
  @UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
  @RequireConsoleAccess(platformConsoleAccess)
  async assertMfa(@Body() body: unknown, @Req() request: ConsoleRequest) {
    const parsed = mfaConfirmationSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException({ code: 'INVALID_CONSOLE_MFA_ASSERTION_REQUEST' });
    await this.consoleAuthService.assertMfa(request.consolePrincipal!, parsed.data.code, {
      requestId: request.id,
      sourceIp: request.ip,
    });
    return { status: 'ok' };
  }
}
