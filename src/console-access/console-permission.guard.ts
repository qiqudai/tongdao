import { CanActivate, ExecutionContext, ForbiddenException, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { ApplicationConfigService } from '../config/application-config';
import { ConsoleRequest } from './console-auth.guard';
import { ConsoleMfaPolicyKey, consoleAccessMetadataKey, RequiredConsoleAccess } from './console-permission.decorator';
import { ConsoleAuthRepository } from './console-auth.repository';

@Injectable()
export class ConsolePermissionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly config: ApplicationConfigService,
    private readonly consoleAuthRepository: ConsoleAuthRepository,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const access = this.reflector.getAllAndOverride<RequiredConsoleAccess>(consoleAccessMetadataKey, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!access) {
      return true;
    }

    const request = context.switchToHttp().getRequest<ConsoleRequest>();
    const principal = request.consolePrincipal;
    if (!principal) {
      throw new ForbiddenException({ code: 'CONSOLE_PRINCIPAL_REQUIRED' });
    }

    if (access.subjectTypes && !access.subjectTypes.includes(principal.subjectType)) {
      throw new ForbiddenException({ code: 'CONSOLE_SUBJECT_FORBIDDEN' });
    }

    if (principal.mfaRequired && principal.mfaStatus !== 'enabled' && !access.allowMfaEnrollment) {
      throw new HttpException({
        code: 'CONSOLE_MFA_ENROLLMENT_REQUIRED',
        message: '完成 MFA 绑定后才能访问业务功能。',
      }, HttpStatus.PRECONDITION_REQUIRED);
    }

    const permissions = new Set(principal.permissionCodes);
    if (!access.permissionCodes.every((code) => permissions.has(code))) {
      throw new ForbiddenException({ code: 'CONSOLE_PERMISSION_DENIED' });
    }

    if (access.requireRecentMfa && await this.requiresRecentMfa(access.mfaPolicyKey)) {
      if (!principal.mfaVerifiedAt) {
        throw new HttpException({
          code: 'CONSOLE_MFA_RECENT_ASSERTION_REQUIRED',
          message: '此敏感操作需要先完成近期 MFA 验证。',
        }, HttpStatus.PRECONDITION_REQUIRED);
      }
      const verifiedAt = new Date(principal.mfaVerifiedAt);
      const ageMilliseconds = Date.now() - verifiedAt.valueOf();
      const maxAgeMilliseconds = (access.maxMfaAgeSeconds ?? this.config.value.consoleMfaMaxAgeSeconds) * 1_000;
      if (Number.isNaN(verifiedAt.valueOf()) || ageMilliseconds < -60_000 || ageMilliseconds > maxAgeMilliseconds) {
        throw new HttpException({
          code: 'CONSOLE_MFA_RECENT_ASSERTION_EXPIRED',
          message: '本次 MFA 验证缺失、无效或已过期，请重新验证。',
        }, HttpStatus.PRECONDITION_REQUIRED);
      }
    }

    return true;
  }

  private async requiresRecentMfa(policyKey?: ConsoleMfaPolicyKey): Promise<boolean> {
    if (!policyKey) return true;
    const policy = await this.consoleAuthRepository.findSecurityPolicy();
    if (policyKey === 'security') return policy.requireMfaForSecurityOperations;
    if (policyKey === 'network_allowlist') return policy.requireMfaForNetworkAllowlist;
    return policy.requireMfaForSessionRevocation;
  }
}
