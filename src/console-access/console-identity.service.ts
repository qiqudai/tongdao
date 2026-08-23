import { BadRequestException, ConflictException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';

import { PostgresService, PostgresTransaction } from '../persistence/postgres.service';
import { ConsolePrincipal } from './console-principal';
import { assertConsolePasswordPolicy, hashConsolePassword, verifyConsolePassword } from './console-password';
import {
  ConsoleIdentityRepository,
  PlatformRole,
  PlatformUser,
  PlatformUserStatus,
} from './console-identity.repository';

const shareholderRoleCode = 'platform.shareholder';

@Injectable()
export class ConsoleIdentityService {
  constructor(
    private readonly postgres: PostgresService,
    private readonly consoleIdentityRepository: ConsoleIdentityRepository,
  ) {}

  async listPlatformRoles(): Promise<readonly PlatformRole[]> {
    return this.consoleIdentityRepository.listPlatformRoles();
  }

  async listPlatformUsers(input: {
    afterLoginName?: string;
    limit: number;
    status?: PlatformUserStatus;
  }): Promise<readonly PlatformUser[]> {
    return this.consoleIdentityRepository.listPlatformUsers(input);
  }

  async createPlatformUser(principal: ConsolePrincipal, input: {
    displayName: string;
    loginName: string;
    password: string;
    roleCodes: readonly string[];
  }, context: { requestId: string; sourceIp?: string }): Promise<PlatformUser> {
    this.assertPasswordPolicy(input.password);
    const passwordHash = await hashConsolePassword(input.password);
    return this.postgres.transaction(async (transaction) => {
      const roleCodes = [...input.roleCodes].sort();
      const roles = await this.requirePlatformRoles(transaction, roleCodes);
      const created = await this.consoleIdentityRepository.createPlatformUser(transaction, {
        actorUserId: principal.userId,
        displayName: input.displayName,
        loginName: input.loginName,
        passwordHash,
        requestId: context.requestId,
        roleIds: roles.map((role) => role.id),
        sourceIp: context.sourceIp,
      });
      if (!created) throw new ConflictException({ code: 'CONSOLE_LOGIN_NAME_ALREADY_EXISTS' });
      return created;
    });
  }

  async updatePlatformUser(principal: ConsolePrincipal, input: {
    displayName: string;
    roleCodes: readonly string[];
    status: PlatformUserStatus;
    targetUserId: string;
  }, context: { requestId: string; sourceIp?: string }): Promise<PlatformUser> {
    if (principal.userId === input.targetUserId) {
      throw new ConflictException({ code: 'CONSOLE_SELF_ROLE_OR_STATUS_CHANGE_FORBIDDEN' });
    }
    return this.postgres.transaction(async (transaction) => {
      const roleCodes = [...input.roleCodes].sort();
      const roles = await this.requirePlatformRoles(transaction, roleCodes);
      const updated = await this.consoleIdentityRepository.updatePlatformUser(transaction, {
        actorUserId: principal.userId,
        displayName: input.displayName,
        requestId: context.requestId,
        roleCodes,
        roleIds: roles.map((role) => role.id),
        sourceIp: context.sourceIp,
        status: input.status,
        targetUserId: input.targetUserId,
      });
      if (!updated) throw new NotFoundException({ code: 'CONSOLE_PLATFORM_USER_NOT_FOUND' });
      return updated;
    });
  }

  async changeOwnPassword(principal: ConsolePrincipal, input: {
    currentPassword: string;
    newPassword: string;
  }, context: { requestId: string; sourceIp?: string }): Promise<void> {
    this.assertPasswordPolicy(input.newPassword);
    await this.postgres.transaction(async (transaction) => {
      const currentPasswordHash = await this.consoleIdentityRepository.findPasswordCredentialForUpdate(
        transaction,
        principal.userId,
      );
      if (!currentPasswordHash || !await verifyConsolePassword(input.currentPassword, currentPasswordHash)) {
        throw new UnauthorizedException({ code: 'CONSOLE_CREDENTIALS_INVALID' });
      }
      if (await verifyConsolePassword(input.newPassword, currentPasswordHash)) {
        throw new BadRequestException({ code: 'CONSOLE_PASSWORD_MUST_CHANGE' });
      }
      const updated = await this.consoleIdentityRepository.updatePlatformUserPassword(transaction, {
        action: 'console.password_changed',
        actorUserId: principal.userId,
        passwordHash: await hashConsolePassword(input.newPassword),
        preserveSessionId: principal.sessionId,
        requestId: context.requestId,
        sourceIp: context.sourceIp,
        targetUserId: principal.userId,
      });
      if (!updated) throw new UnauthorizedException({ code: 'CONSOLE_ACCESS_TOKEN_INVALID' });
    });
  }

  async resetPlatformUserPassword(principal: ConsolePrincipal, input: {
    newPassword: string;
    reason: string;
    targetUserId: string;
  }, context: { requestId: string; sourceIp?: string }): Promise<void> {
    if (principal.userId === input.targetUserId) {
      throw new ConflictException({ code: 'CONSOLE_SELF_PASSWORD_RESET_FORBIDDEN' });
    }
    this.assertPasswordPolicy(input.newPassword);
    const passwordHash = await hashConsolePassword(input.newPassword);
    const updated = await this.postgres.transaction((transaction) => this.consoleIdentityRepository.updatePlatformUserPassword(transaction, {
      action: 'console.password_reset',
      actorUserId: principal.userId,
      passwordHash,
      reason: input.reason,
      requestId: context.requestId,
      sourceIp: context.sourceIp,
      targetUserId: input.targetUserId,
    }));
    if (!updated) throw new NotFoundException({ code: 'CONSOLE_PLATFORM_USER_NOT_FOUND' });
  }

  private assertPasswordPolicy(password: string): void {
    try {
      assertConsolePasswordPolicy(password);
    } catch {
      throw new BadRequestException({
        code: 'CONSOLE_PASSWORD_POLICY_VIOLATION',
        message: 'Password must be 12-256 characters and include uppercase, lowercase, and numeric characters.',
      });
    }
  }

  private async requirePlatformRoles(
    transaction: PostgresTransaction,
    roleCodes: readonly string[],
  ): Promise<readonly PlatformRole[]> {
    const roles = await this.consoleIdentityRepository.findPlatformRolesByCodes(transaction, roleCodes);
    if (roles.length !== roleCodes.length) {
      throw new BadRequestException({ code: 'CONSOLE_PLATFORM_ROLE_INVALID' });
    }
    if (roleCodes.includes(shareholderRoleCode) && roleCodes.length !== 1) {
      throw new BadRequestException({ code: 'CONSOLE_SHAREHOLDER_ROLE_MUST_BE_READ_ONLY' });
    }
    return roles;
  }
}
