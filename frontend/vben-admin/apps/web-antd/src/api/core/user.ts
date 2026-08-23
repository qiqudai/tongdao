import type { UserInfo } from '@vben/types';

import { z } from '@vben/common-ui';

import { requestClient } from '#/api/request';
import { portal } from '#/portal';

const principalSchema = z.object({
  loginName: z.string(),
  permissionCodes: z.array(z.string()),
  subjectType: z.enum(['agent', 'channel', 'merchant', 'platform']),
  userId: z.string(),
});

/**
 * 获取用户信息
 */
export async function getUserInfoApi() {
  const principal = principalSchema.parse(
    await requestClient.get<unknown>('/auth/me'),
  );
  if (principal.subjectType !== portal.subjectType) {
    throw new Error('当前登录账号与此门户不匹配。');
  }
  return {
    avatar: '',
    desc: portal.portalName,
    homePath: portal.homePath,
    realName: principal.loginName,
    roles: principal.permissionCodes,
    token: '',
    userId: principal.userId,
    username: principal.loginName,
  } satisfies UserInfo;
}
