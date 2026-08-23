import { z } from '@vben/common-ui';

import { requestClient } from '#/api/request';
import { isManagePortal } from '#/portal';

const platformUserStatusSchema = z.enum(['active', 'locked', 'suspended']);
const mfaStatusSchema = z.enum(['disabled', 'enrollment_pending', 'enabled']);
const integerIdSchema = z.string().regex(/^[1-9]\d{0,9}$/);
const platformRoleSchema = z.object({
  code: z.string(),
  displayName: z.string(),
  id: z.string().uuid(),
  permissionCodes: z.array(z.string()),
});
const platformUserSchema = z.object({
  createdAt: z.string(),
  displayName: z.string().nullable(),
  id: integerIdSchema,
  loginName: z.string(),
  mfaRequired: z.boolean(),
  mfaResetAt: z.string().nullable(),
  mfaStatus: mfaStatusSchema,
  passwordChangedAt: z.string(),
  roleCodes: z.array(z.string()),
  status: platformUserStatusSchema,
  updatedAt: z.string(),
});
const securityPolicySchema = z.object({
  maxConcurrentSessions: z.number().int().min(0),
  passwordExpiryReminderDays: z.number().int().min(0),
  requireMfaForNetworkAllowlist: z.boolean(),
  requireMfaForSecurityOperations: z.boolean(),
  requireMfaForSessionRevocation: z.boolean(),
});

export type ConsolePlatformRole = z.infer<typeof platformRoleSchema>;
export type ConsolePlatformUser = z.infer<typeof platformUserSchema>;
export type ConsolePlatformUserStatus = z.infer<
  typeof platformUserStatusSchema
>;
export type ConsoleSecurityPolicy = z.infer<typeof securityPolicySchema>;

function requireManagePortal(): void {
  if (!isManagePortal) {
    throw new Error('此安全操作仅可在运营后台执行。');
  }
}

export async function listConsolePlatformRoles() {
  requireManagePortal();
  return z
    .object({ items: z.array(platformRoleSchema) })
    .parse(await requestClient.get<unknown>('/security/roles'));
}

export async function listConsolePlatformUsers(
  input: {
    afterLoginName?: string;
    status?: ConsolePlatformUserStatus;
  } = {},
) {
  requireManagePortal();
  const query = new URLSearchParams();
  if (input.afterLoginName) query.set('afterLoginName', input.afterLoginName);
  if (input.status) query.set('status', input.status);
  const suffix = query.size > 0 ? `?${query}` : '';
  return z
    .object({
      items: z.array(platformUserSchema),
      nextAfterLoginName: z.string().nullable(),
    })
    .parse(await requestClient.get<unknown>(`/security/users${suffix}`));
}

export async function createConsolePlatformUser(input: {
  displayName: string;
  loginName: string;
  password: string;
  roleCodes: string[];
}) {
  requireManagePortal();
  return platformUserSchema.parse(
    await requestClient.post<unknown>('/security/users', input),
  );
}

export async function updateConsolePlatformUser(
  userId: string,
  input: {
    displayName: string;
    roleCodes: string[];
    status: ConsolePlatformUserStatus;
  },
) {
  requireManagePortal();
  return platformUserSchema.parse(
    await requestClient.request<unknown>(`/security/users/${userId}`, {
      data: input,
      method: 'PATCH',
    }),
  );
}

export async function resetConsoleUserMfa(userId: string, reason: string) {
  requireManagePortal();
  return z
    .object({
      mfaStatus: z.literal('disabled'),
      targetUserId: integerIdSchema,
    })
    .parse(
      await requestClient.post<unknown>(`/security/users/${userId}/mfa/reset`, {
        reason,
      }),
    );
}

export async function resetConsolePlatformUserPassword(
  userId: string,
  input: {
    newPassword: string;
    reason: string;
  },
) {
  requireManagePortal();
  return z
    .object({ status: z.literal('ok') })
    .parse(
      await requestClient.post<unknown>(
        `/security/users/${userId}/password/reset`,
        input,
      ),
    );
}

export async function changeConsolePassword(input: {
  currentPassword: string;
  newPassword: string;
}) {
  requireManagePortal();
  return z
    .object({ status: z.literal('ok') })
    .parse(
      await requestClient.post<unknown>('/security/password/change', input),
    );
}

export async function getConsoleSecurityPolicy() {
  requireManagePortal();
  return securityPolicySchema.parse(
    await requestClient.get<unknown>('/security/policy'),
  );
}

export async function updateConsoleSecurityPolicy(
  input: ConsoleSecurityPolicy,
) {
  requireManagePortal();
  return securityPolicySchema.parse(
    await requestClient.put<unknown>('/security/policy', input),
  );
}
