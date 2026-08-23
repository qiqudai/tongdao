import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createRouterGuard } from './guard';

const state = vi.hoisted(() => ({
  accessStore: {
    accessToken: 'stale-access-token',
    isAccessChecked: false,
    setAccessMenus: vi.fn(),
    setAccessRoutes: vi.fn(),
    setIsAccessChecked: vi.fn(),
    setLoginExpired: vi.fn(),
  },
  authStore: {
    fetchUserInfo: vi.fn(),
    mfaEnrollmentRequired: false,
  },
  resetAllStores: vi.fn(),
  userStore: {
    userInfo: null as null | { homePath?: string; roles?: string[] },
  },
}));
const { accessStore, authStore, resetAllStores, userStore } = state;

vi.mock('@vben/constants', () => ({ LOGIN_PATH: '/auth/login' }));
vi.mock('@vben/preferences', () => ({
  preferences: {
    app: { defaultHomePath: '/dashboard' },
    transition: { progress: false },
  },
}));
vi.mock('@vben/stores', () => ({
  resetAllStores: state.resetAllStores,
  useAccessStore: () => state.accessStore,
  useUserStore: () => state.userStore,
}));
vi.mock('@vben/utils', () => ({
  startProgress: vi.fn(),
  stopProgress: vi.fn(),
}));
vi.mock('#/portal', () => ({ portal: { mfaPath: '/security/mfa' } }));
vi.mock('#/router/routes', () => ({ accessRoutes: [], coreRouteNames: [] }));
vi.mock('./access', () => ({ generateAccess: vi.fn() }));
vi.mock('#/store', () => ({ useAuthStore: () => state.authStore }));

describe('createRouterGuard', () => {
  beforeEach(() => {
    accessStore.accessToken = 'stale-access-token';
    accessStore.isAccessChecked = false;
    accessStore.setLoginExpired.mockReset();
    resetAllStores.mockReset();
    userStore.userInfo = null;
    authStore.mfaEnrollmentRequired = false;
    authStore.fetchUserInfo.mockReset();
  });

  it('clears a revoked persisted token and redirects to login instead of rejecting navigation', async () => {
    const beforeEachHandlers: Array<(to: any, from: any) => unknown> = [];
    const router = {
      afterEach: vi.fn(),
      beforeEach: vi.fn((handler) => beforeEachHandlers.push(handler)),
      resolve: vi.fn(),
    };
    authStore.fetchUserInfo.mockRejectedValue(new Error('session revoked'));
    createRouterGuard(router as never);

    const handler = beforeEachHandlers[1];
    if (!handler) throw new Error('Expected authenticated navigation guard.');
    const result = await handler(
      {
        fullPath: '/merchants/list',
        meta: {},
        name: 'MerchantList',
        path: '/merchants/list',
        query: {},
      },
      { query: {} },
    );

    expect(resetAllStores).toHaveBeenCalledOnce();
    expect(accessStore.setLoginExpired).toHaveBeenCalledWith(false);
    expect(result).toEqual({
      path: '/auth/login',
      query: { redirect: encodeURIComponent('/merchants/list') },
      replace: true,
    });
  });
});
