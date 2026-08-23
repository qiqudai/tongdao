import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable, NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';

import { ApplicationConfigService } from '../config/application-config';
import { uuidv7 } from '../core/uuidv7';
import { PostgresService } from '../persistence/postgres.service';
import { ConsoleAuthRepository } from './console-auth.repository';
import { ConsoleMfaStatus, ConsolePrincipal, ConsoleSubjectType } from './console-principal';
import { consumePasswordVerificationCost, verifyConsolePassword } from './console-password';
import { createOtpAuthUri, decryptTotpSecret, encryptTotpSecret, generateTotpSecret, verifyTotpCode } from './console-totp';

export interface ConsoleLoginRequest {
  loginName: string;
  password: string;
  subjectType: ConsoleSubjectType;
  mfaCode?: string;
}

export interface ConsoleLoginResult {
  accessToken: string;
  expiresAt: string;
  principal: Omit<ConsolePrincipal, 'sessionId'>;
  securityNotices: readonly ConsoleSecurityNotice[];
}

export interface ConsoleSecurityNotice {
  code: 'CONSOLE_MFA_ENROLLMENT_REQUIRED' | 'CONSOLE_PASSWORD_EXPIRY_REMINDER' | 'CONSOLE_UNFAMILIAR_SOURCE_IP';
  expiresAt?: string;
}

function digestAccessToken(accessToken: string): string {
  return createHash('sha256').update(accessToken).digest('hex');
}

function publicPrincipal(principal: ConsolePrincipal): Omit<ConsolePrincipal, 'sessionId'> {
  return {
    userId: principal.userId,
    loginName: principal.loginName,
    subjectType: principal.subjectType,
    merchantId: principal.merchantId,
    agentId: principal.agentId,
    channelPartnerId: principal.channelPartnerId,
    mfaStatus: principal.mfaStatus,
    mfaRequired: principal.mfaRequired,
    mfaVerifiedAt: principal.mfaVerifiedAt,
    passwordChangedAt: principal.passwordChangedAt,
    permissionCodes: principal.permissionCodes,
  };
}

@Injectable()
export class ConsoleAuthService {
  constructor(
    private readonly config: ApplicationConfigService,
    private readonly postgres: PostgresService,
    private readonly consoleAuthRepository: ConsoleAuthRepository,
  ) {}

  async login(request: ConsoleLoginRequest, context: { requestId: string; sourceIp?: string; userAgent?: string }): Promise<ConsoleLoginResult> {
    this.requirePersistence();
    const user = await this.consoleAuthRepository.findActiveUserByLogin(request.loginName);
    if (!user) {
      await consumePasswordVerificationCost(request.password);
      throw new UnauthorizedException({ code: 'CONSOLE_CREDENTIALS_INVALID' });
    }

    const passwordMatches = await verifyConsolePassword(request.password, user.passwordHash);
    if (!passwordMatches || user.subjectType !== request.subjectType) {
      throw new UnauthorizedException({ code: 'CONSOLE_CREDENTIALS_INVALID' });
    }

    let mfaVerifiedAt: Date | undefined;
    if (user.mfaSecretRef || user.mfaStatus === 'enabled') {
      if (!request.mfaCode || user.mfaSecretRef) {
        throw new HttpException({
          code: 'CONSOLE_MFA_REQUIRED',
          message: '该账号需要完成 MFA 验证后才能登录。',
        }, HttpStatus.PRECONDITION_REQUIRED);
      }
      if (!verifyTotpCode(this.decryptMfaSecret(user), request.mfaCode)) {
        throw new UnauthorizedException({ code: 'CONSOLE_MFA_INVALID' });
      }
      mfaVerifiedAt = new Date();
    }

    const [policy, unfamiliarSourceIp] = await Promise.all([
      this.consoleAuthRepository.findSecurityPolicy(),
      this.consoleAuthRepository.hasPriorDifferentSourceIp(user.id, context.sourceIp),
    ]);
    const securityNotices: ConsoleSecurityNotice[] = [];
    if (user.mfaRequired && user.mfaStatus !== 'enabled') {
      securityNotices.push({ code: 'CONSOLE_MFA_ENROLLMENT_REQUIRED' });
    }
    const passwordExpiresAt = new Date(user.passwordChangedAt.getTime() + policy.passwordExpiryReminderDays * 86_400_000);
    if (policy.passwordExpiryReminderDays > 0 && passwordExpiresAt <= new Date()) {
      securityNotices.push({ code: 'CONSOLE_PASSWORD_EXPIRY_REMINDER', expiresAt: passwordExpiresAt.toISOString() });
    }
    if (unfamiliarSourceIp) {
      securityNotices.push({ code: 'CONSOLE_UNFAMILIAR_SOURCE_IP' });
    }

    const accessToken = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + (this.config.value.consoleSessionTtlSeconds * 1_000));
    const sessionId = uuidv7();
    const principal: ConsolePrincipal = {
      userId: user.id,
      loginName: user.loginName,
      subjectType: user.subjectType,
      merchantId: user.merchantId ?? undefined,
      agentId: user.agentId ?? undefined,
      channelPartnerId: user.channelPartnerId ?? undefined,
      mfaStatus: user.mfaStatus,
      mfaRequired: user.mfaRequired,
      mfaVerifiedAt: mfaVerifiedAt?.toISOString(),
      passwordChangedAt: user.passwordChangedAt.toISOString(),
      permissionCodes: await this.consoleAuthRepository.findPermissionsByUserId(user.id),
      sessionId,
    };

    await this.postgres.transaction(async (transaction) => {
      await this.consoleAuthRepository.createSession(transaction, {
        sessionId,
        userId: user.id,
        tokenHash: digestAccessToken(accessToken),
        expiresAt,
        sourceIp: context.sourceIp,
        userAgent: context.userAgent,
        requestId: context.requestId,
        mfaVerifiedAt,
        maxConcurrentSessions: policy.maxConcurrentSessions,
      });
    });

    return {
      accessToken,
      expiresAt: expiresAt.toISOString(),
      principal: publicPrincipal(principal),
      securityNotices,
    };
  }

  async beginMfaEnrollment(principal: ConsolePrincipal, password: string, context: { requestId: string; sourceIp?: string }) {
    this.requirePersistence();
    const user = await this.consoleAuthRepository.findActiveUserById(principal.userId);
    if (!user || user.subjectType !== principal.subjectType || !await verifyConsolePassword(password, user.passwordHash)) {
      throw new UnauthorizedException({ code: 'CONSOLE_CREDENTIALS_INVALID' });
    }
    if (user.mfaSecretRef || user.mfaStatus === 'enabled') {
      throw new ConflictException({ code: 'CONSOLE_MFA_ALREADY_ENABLED' });
    }
    const { keyId, key } = this.requireActiveMfaKey();
    const secret = generateTotpSecret();
    const encrypted = encryptTotpSecret(secret, key);
    const started = await this.postgres.transaction((transaction) => this.consoleAuthRepository.beginMfaEnrollment(transaction, {
      userId: user.id,
      ciphertext: encrypted.ciphertext,
      initializationVector: encrypted.initializationVector,
      authenticationTag: encrypted.authenticationTag,
      encryptionKeyId: keyId,
      requestId: context.requestId,
      sourceIp: context.sourceIp,
    }));
    if (!started) throw new ConflictException({ code: 'CONSOLE_MFA_ALREADY_ENABLED' });
    return {
      secret,
      otpAuthUri: createOtpAuthUri({ issuer: this.config.value.consoleTotpIssuer, accountName: user.loginName, secret }),
      issuer: this.config.value.consoleTotpIssuer,
      accountName: user.loginName,
    };
  }

  async confirmMfaEnrollment(principal: ConsolePrincipal, code: string, context: { requestId: string; sourceIp?: string }): Promise<void> {
    this.requirePersistence();
    const user = await this.consoleAuthRepository.findActiveUserById(principal.userId);
    if (!user || user.subjectType !== principal.subjectType || user.mfaStatus !== 'enrollment_pending') {
      throw new ConflictException({ code: 'CONSOLE_MFA_ENROLLMENT_NOT_PENDING' });
    }
    if (!verifyTotpCode(this.decryptMfaSecret(user), code)) {
      // 绑定确认已经由持久会话鉴权；错误的一次性码是可恢复的请求输入，不能
      // 与失效 Bearer Token 同样返回 401，否则所有门户客户端都会错误登出。
      throw new BadRequestException({ code: 'CONSOLE_MFA_INVALID' });
    }
    const activated = await this.postgres.transaction((transaction) => this.consoleAuthRepository.activateMfa(transaction, {
      userId: user.id,
      requestId: context.requestId,
      sourceIp: context.sourceIp,
    }));
    if (!activated) throw new ConflictException({ code: 'CONSOLE_MFA_ENROLLMENT_NOT_PENDING' });
  }

  async assertMfa(principal: ConsolePrincipal, code: string, context: { requestId: string; sourceIp?: string }): Promise<void> {
    this.requirePersistence();
    const user = await this.consoleAuthRepository.findActiveUserById(principal.userId);
    if (!user || user.subjectType !== principal.subjectType || user.mfaStatus !== 'enabled' || user.mfaSecretRef) {
      throw new ConflictException({ code: 'CONSOLE_MFA_NOT_ENABLED' });
    }
    if (!verifyTotpCode(this.decryptMfaSecret(user), code)) {
      // 此处的会话已通过 ConsoleAuthGuard。MFA 失败不代表会话失效，调用方应
      // 保留会话、提示用户重试，而不是清理凭据并跳转到登录页。
      throw new BadRequestException({ code: 'CONSOLE_MFA_INVALID' });
    }
    const recorded = await this.postgres.transaction((transaction) => this.consoleAuthRepository.recordMfaAssertion(transaction, {
      sessionId: principal.sessionId,
      userId: principal.userId,
      requestId: context.requestId,
      sourceIp: context.sourceIp,
    }));
    if (!recorded) throw new UnauthorizedException({ code: 'CONSOLE_ACCESS_TOKEN_INVALID' });
  }

  async authenticate(accessToken: string): Promise<ConsolePrincipal | undefined> {
    this.requirePersistence();
    return this.consoleAuthRepository.findPrincipalByTokenHash(digestAccessToken(accessToken));
  }

  /**
   * MFA 的绑定状态只允许由当前已认证主体读取。状态不能从 session 推导：用户
   * 可以在同一会话中刚完成绑定，而 session 中只保存最近一次 MFA 断言时间。
   */
  async getMfaStatus(principal: ConsolePrincipal): Promise<ConsoleMfaStatus> {
    this.requirePersistence();
    const user = await this.consoleAuthRepository.findActiveUserById(principal.userId);
    if (!user || user.subjectType !== principal.subjectType) {
      throw new UnauthorizedException({ code: 'CONSOLE_ACCESS_TOKEN_INVALID' });
    }
    return user.mfaStatus;
  }

  async logout(principal: ConsolePrincipal, requestId: string): Promise<void> {
    this.requirePersistence();
    await this.postgres.transaction((transaction) => this.consoleAuthRepository.revokeSession(transaction, {
      sessionId: principal.sessionId,
      userId: principal.userId,
      requestId,
    }));
  }

  async listActiveSessions(principal: ConsolePrincipal) {
    this.requirePersistence();
    return this.consoleAuthRepository.listActiveSessions(principal.userId, principal.sessionId);
  }

  async revokeOtherActiveSession(principal: ConsolePrincipal, sessionId: string, context: { requestId: string; sourceIp?: string }): Promise<void> {
    this.requirePersistence();
    if (sessionId === principal.sessionId) {
      throw new ConflictException({ code: 'CONSOLE_CURRENT_SESSION_REQUIRES_LOGOUT' });
    }
    const revoked = await this.postgres.transaction((transaction) => this.consoleAuthRepository.revokeOtherActiveSession(transaction, {
      actorUserId: principal.userId,
      requestId: context.requestId,
      sessionId,
      sourceIp: context.sourceIp,
    }));
    if (!revoked) throw new NotFoundException({ code: 'CONSOLE_ACTIVE_SESSION_NOT_FOUND' });
  }

  async securityPolicy(): Promise<{
    maxConcurrentSessions: number;
    passwordExpiryReminderDays: number;
    requireMfaForSecurityOperations: boolean;
    requireMfaForNetworkAllowlist: boolean;
    requireMfaForSessionRevocation: boolean;
  }> {
    this.requirePersistence();
    return this.consoleAuthRepository.findSecurityPolicy();
  }

  async updateSecurityPolicy(principal: ConsolePrincipal, input: {
    maxConcurrentSessions: number;
    passwordExpiryReminderDays: number;
    requireMfaForSecurityOperations: boolean;
    requireMfaForNetworkAllowlist: boolean;
    requireMfaForSessionRevocation: boolean;
  }, context: { requestId: string; sourceIp?: string }): Promise<{
    maxConcurrentSessions: number;
    passwordExpiryReminderDays: number;
    requireMfaForSecurityOperations: boolean;
    requireMfaForNetworkAllowlist: boolean;
    requireMfaForSessionRevocation: boolean;
  }> {
    this.requirePersistence();
    return this.postgres.transaction((transaction) => this.consoleAuthRepository.updateSecurityPolicy(transaction, {
      actorUserId: principal.userId,
      maxConcurrentSessions: input.maxConcurrentSessions,
      passwordExpiryReminderDays: input.passwordExpiryReminderDays,
      requireMfaForSecurityOperations: input.requireMfaForSecurityOperations,
      requireMfaForNetworkAllowlist: input.requireMfaForNetworkAllowlist,
      requireMfaForSessionRevocation: input.requireMfaForSessionRevocation,
      requestId: context.requestId,
      sourceIp: context.sourceIp,
    }));
  }

  async resetMfa(principal: ConsolePrincipal, input: {
    reason: string;
    targetUserId: string;
  }, context: { requestId: string; sourceIp?: string }): Promise<{ mfaStatus: 'disabled'; targetUserId: string }> {
    this.requirePersistence();
    const reset = await this.postgres.transaction((transaction) => this.consoleAuthRepository.resetMfa(transaction, {
      actorUserId: principal.userId,
      preserveSessionId: principal.userId === input.targetUserId ? principal.sessionId : undefined,
      reason: input.reason,
      requestId: context.requestId,
      sourceIp: context.sourceIp,
      targetUserId: input.targetUserId,
    }));
    if (!reset) throw new UnauthorizedException({ code: 'CONSOLE_USER_NOT_FOUND' });
    return { mfaStatus: 'disabled', targetUserId: input.targetUserId };
  }

  private requireActiveMfaKey(): { keyId: string; key: Buffer } {
    const keyId = this.config.value.consoleMfaActiveKeyId;
    const key = keyId ? this.config.value.consoleMfaEncryptionKeys.get(keyId) : undefined;
    if (!keyId || !key) {
      throw new HttpException({
        code: 'CONSOLE_MFA_KEY_UNAVAILABLE',
        message: 'MFA 绑定暂不可用，请先配置加密密钥。',
      }, HttpStatus.SERVICE_UNAVAILABLE);
    }
    return { keyId, key };
  }

  private decryptMfaSecret(user: {
    mfaSecretCiphertext: Buffer | null;
    mfaSecretIv: Buffer | null;
    mfaSecretTag: Buffer | null;
    mfaEncryptionKeyId: string | null;
  }): string {
    if (!user.mfaSecretCiphertext || !user.mfaSecretIv || !user.mfaSecretTag || !user.mfaEncryptionKeyId) {
      throw new ServiceUnavailableException({ code: 'CONSOLE_MFA_CREDENTIAL_UNAVAILABLE' });
    }
    const key = this.config.value.consoleMfaEncryptionKeys.get(user.mfaEncryptionKeyId);
    if (!key) throw new ServiceUnavailableException({ code: 'CONSOLE_MFA_KEY_UNAVAILABLE' });
    try {
      const secret = decryptTotpSecret({
        ciphertext: user.mfaSecretCiphertext,
        initializationVector: user.mfaSecretIv,
        authenticationTag: user.mfaSecretTag,
      }, key);
      if (!/^[A-Z2-7]{32}$/.test(secret)) {
        throw new Error('Decrypted TOTP secret has an unexpected format.');
      }
      return secret;
    } catch {
      throw new ServiceUnavailableException({ code: 'CONSOLE_MFA_CREDENTIAL_UNAVAILABLE' });
    }
  }

  private requirePersistence(): void {
    if (!this.postgres.isConfigured()) {
      throw new ServiceUnavailableException({
        code: 'CONSOLE_PERSISTENCE_NOT_CONFIGURED',
        message: '控制台认证需要 PostgreSQL 持久化存储。',
      });
    }
  }
}
