import { BadRequestException, Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';

import { ConsoleAuthGuard, ConsoleRequest } from '../console-access/console-auth.guard';
import { ConsoleAuthService } from '../console-access/console-auth.service';
import { RequireConsoleAccess } from '../console-access/console-permission.decorator';
import { ConsolePermissionGuard } from '../console-access/console-permission.guard';

const merchantLoginSchema = z.object({
  loginName: z.string().trim().min(3).max(96),
  password: z.string().min(12).max(256),
  mfaCode: z.string().regex(/^\d{6}$/).optional(),
}).strict();
const mfaEnrollmentSchema = z.object({ password: z.string().min(12).max(256) }).strict();
const mfaConfirmationSchema = z.object({ code: z.string().regex(/^\d{6}$/) }).strict();

const merchantConsoleAccess = { permissionCodes: [], subjectTypes: ['merchant'] as const };
const merchantConsoleBootstrapAccess = { ...merchantConsoleAccess, allowMfaEnrollment: true };
const merchantSessionRevokeAccess = {
  ...merchantConsoleAccess,
  requireRecentMfa: true,
  mfaPolicyKey: 'session_revocation' as const,
};

@Controller('merchant/auth')
export class MerchantAuthController {
  constructor(private readonly consoleAuthService: ConsoleAuthService) {}

  @Post('login')
  async login(@Body() body: unknown, @Req() request: ConsoleRequest) {
    const parsed = merchantLoginSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({
        code: 'INVALID_MERCHANT_LOGIN_REQUEST',
        issues: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
      });
    }

    return this.consoleAuthService.login({ ...parsed.data, subjectType: 'merchant' }, {
      requestId: request.id,
      sourceIp: request.ip,
      userAgent: typeof request.headers['user-agent'] === 'string' ? request.headers['user-agent'] : undefined,
    });
  }

  @Get('me')
  @UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
  @RequireConsoleAccess(merchantConsoleBootstrapAccess)
  async me(@Req() request: ConsoleRequest) {
    const principal = request.consolePrincipal!;
    return {
      userId: principal.userId,
      loginName: principal.loginName,
      subjectType: principal.subjectType,
      merchantId: principal.merchantId,
      mfaRequired: principal.mfaRequired,
      mfaVerifiedAt: principal.mfaVerifiedAt,
      mfaStatus: await this.consoleAuthService.getMfaStatus(principal),
      mfaPolicy: await this.consoleAuthService.securityPolicy(),
      permissionCodes: principal.permissionCodes,
    };
  }

  @Post('logout')
  @UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
  @RequireConsoleAccess(merchantConsoleBootstrapAccess)
  async logout(@Req() request: ConsoleRequest) {
    await this.consoleAuthService.logout(request.consolePrincipal!, request.id);
    return { status: 'ok' };
  }

  @Get('sessions')
  @UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
  @RequireConsoleAccess(merchantConsoleBootstrapAccess)
  async sessions(@Req() request: ConsoleRequest) {
    return { items: await this.consoleAuthService.listActiveSessions(request.consolePrincipal!) };
  }

  @Post('sessions/:sessionId/revoke')
  @UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
  @RequireConsoleAccess(merchantSessionRevokeAccess)
  async revokeSession(@Param('sessionId') sessionId: unknown, @Req() request: ConsoleRequest) {
    const parsedSessionId = z.string().uuid().safeParse(sessionId);
    if (!parsedSessionId.success) throw new BadRequestException({ code: 'INVALID_MERCHANT_SESSION_ID' });
    await this.consoleAuthService.revokeOtherActiveSession(request.consolePrincipal!, parsedSessionId.data, {
      requestId: request.id,
      sourceIp: request.ip,
    });
    return { status: 'ok' };
  }

  @Post('mfa/enroll')
  @UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
  @RequireConsoleAccess(merchantConsoleBootstrapAccess)
  async beginMfaEnrollment(@Body() body: unknown, @Req() request: ConsoleRequest) {
    const parsed = mfaEnrollmentSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException({ code: 'INVALID_MERCHANT_MFA_ENROLLMENT_REQUEST' });
    return this.consoleAuthService.beginMfaEnrollment(request.consolePrincipal!, parsed.data.password, {
      requestId: request.id,
      sourceIp: request.ip,
    });
  }

  @Post('mfa/confirm')
  @UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
  @RequireConsoleAccess(merchantConsoleBootstrapAccess)
  async confirmMfaEnrollment(@Body() body: unknown, @Req() request: ConsoleRequest) {
    const parsed = mfaConfirmationSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException({ code: 'INVALID_MERCHANT_MFA_CONFIRMATION_REQUEST' });
    await this.consoleAuthService.confirmMfaEnrollment(request.consolePrincipal!, parsed.data.code, {
      requestId: request.id,
      sourceIp: request.ip,
    });
    return { status: 'ok' };
  }

  @Post('mfa/verify')
  @UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
  @RequireConsoleAccess(merchantConsoleAccess)
  async assertMfa(@Body() body: unknown, @Req() request: ConsoleRequest) {
    const parsed = mfaConfirmationSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException({ code: 'INVALID_MERCHANT_MFA_ASSERTION_REQUEST' });
    await this.consoleAuthService.assertMfa(request.consolePrincipal!, parsed.data.code, {
      requestId: request.id,
      sourceIp: request.ip,
    });
    return { status: 'ok' };
  }
}
