import type { PortalSubjectType } from '#/portal';

import { z } from '@vben/common-ui';

import { baseRequestClient, requestClient } from '#/api/request';

const mfaStatusSchema = z.enum(['disabled', 'enrollment_pending', 'enabled']);
const mfaPolicySchema = z.object({
  maxConcurrentSessions: z.number().int().min(0),
  passwordExpiryReminderDays: z.number().int().min(0),
  requireMfaForNetworkAllowlist: z.boolean(),
  requireMfaForSecurityOperations: z.boolean(),
  requireMfaForSessionRevocation: z.boolean(),
});
const principalSchema = z.object({
  mfaRequired: z.boolean(),
  mfaPolicy: mfaPolicySchema.optional(),
  mfaStatus: mfaStatusSchema,
  permissionCodes: z.array(z.string()),
});
const securityNoticeSchema = z.object({
  code: z.enum([
    'CONSOLE_MFA_ENROLLMENT_REQUIRED',
    'CONSOLE_PASSWORD_EXPIRY_REMINDER',
    'CONSOLE_UNFAMILIAR_SOURCE_IP',
  ]),
  expiresAt: z.string().datetime().optional(),
});
const loginResultSchema = z.object({
  accessToken: z.string().min(1),
  principal: principalSchema,
  securityNotices: z.array(securityNoticeSchema),
});
const mfaEnrollmentSchema = z.object({
  accountName: z.string().min(1),
  issuer: z.string().min(1),
  otpAuthUri: z.string().url(),
  secret: z.string().regex(/^[A-Z2-7]{32}$/),
});
const mfaAssertionSchema = z.object({ status: z.literal('ok') });

export type MfaStatus = z.infer<typeof mfaStatusSchema>;
export type MfaOperationPolicy = z.infer<typeof mfaPolicySchema>;
export type MfaEnrollment = z.infer<typeof mfaEnrollmentSchema>;
export type ConsoleSecurityNotice = z.infer<typeof securityNoticeSchema>;

export namespace AuthApi {
  /** 登录接口参数 */
  export interface LoginParams {
    loginName: string;
    mfaCode?: string;
    password: string;
    subjectType: PortalSubjectType;
  }

  /** 登录接口返回值 */
  export interface LoginResult {
    accessToken: string;
  }

  export interface RefreshTokenResult {
    data: string;
    status: number;
  }
}

/**
 * 登录
 */
export async function loginApi(data: AuthApi.LoginParams) {
  // 平台入口需要显式声明 platform；商户和代理入口已由各自的 URL
  // （/merchant/auth/login、/agent/auth/login）确定主体，向严格 schema
  // 额外提交 subjectType 会被拒绝。客户端不可作为越权依据。
  const { subjectType, ...credentials } = data;
  return loginResultSchema.parse(
    await requestClient.post<unknown>(
      '/auth/login',
      subjectType === 'platform' ? data : credentials,
    ),
  );
}

/**
 * 退出登录
 */
export async function logoutApi() {
  return baseRequestClient.post('/auth/logout');
}

/**
 * 获取用户权限码
 */
export async function getAccessCodesApi() {
  const principal = principalSchema.parse(
    await requestClient.get<unknown>('/auth/me'),
  );
  return principal.permissionCodes;
}

/** 仅查询当前主体的 MFA 绑定状态；服务端不会返回密钥或加密材料。 */
export async function getMfaStatusApi(): Promise<MfaStatus> {
  return principalSchema.parse(await requestClient.get<unknown>('/auth/me'))
    .mfaStatus;
}

/**
 * 返回服务端从会话和用户记录中导出的 MFA 状态。前端只据此限制导航，服务端
 * 仍是唯一的权限和 MFA 强制执行点。
 */
export async function getMfaEnrollmentStateApi(): Promise<{
  mfaRequired: boolean;
  mfaStatus: MfaStatus;
}> {
  const principal = principalSchema.parse(
    await requestClient.get<unknown>('/auth/me'),
  );
  return {
    mfaRequired: principal.mfaRequired,
    mfaStatus: principal.mfaStatus,
  };
}

export async function getMfaOperationPolicyApi(): Promise<MfaOperationPolicy> {
  return (
    principalSchema.parse(await requestClient.get<unknown>('/auth/me'))
      .mfaPolicy ?? {
      maxConcurrentSessions: 0,
      passwordExpiryReminderDays: 90,
      requireMfaForNetworkAllowlist: true,
      requireMfaForSecurityOperations: true,
      requireMfaForSessionRevocation: true,
    }
  );
}

/**
 * 开始 TOTP 绑定。返回的密钥只保存在调用页面内存中，调用方不得写入日志、
 * Pinia、localStorage 或 sessionStorage。
 */
export async function beginMfaEnrollmentApi(password: string) {
  return mfaEnrollmentSchema.parse(
    await requestClient.post<unknown>('/auth/mfa/enroll', { password }),
  );
}

export async function confirmMfaEnrollmentApi(code: string) {
  return mfaAssertionSchema.parse(
    await requestClient.post<unknown>('/auth/mfa/confirm', { code }),
  );
}
