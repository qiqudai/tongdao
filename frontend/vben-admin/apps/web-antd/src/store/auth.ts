import type { UserInfo } from '@vben/types';

import type { AuthApi, ConsoleSecurityNotice } from '#/api';

import { ref } from 'vue';
import { useRouter } from 'vue-router';

import { LOGIN_PATH } from '@vben/constants';
import { preferences } from '@vben/preferences';
import { resetAllStores, useAccessStore, useUserStore } from '@vben/stores';

import { notification } from 'ant-design-vue';
import { defineStore } from 'pinia';

import {
  getAccessCodesApi,
  getMfaEnrollmentStateApi,
  getUserInfoApi,
  loginApi,
  logoutApi,
} from '#/api';
import { $t } from '#/locales';
import { portal } from '#/portal';

export const useAuthStore = defineStore('auth', () => {
  const accessStore = useAccessStore();
  const userStore = useUserStore();
  const router = useRouter();

  const loginLoading = ref(false);
  // 只保存在内存中；服务端守卫才是不可绕过的最终控制。刷新后会由
  // fetchUserInfo 重新从 /auth/me 读取，不能信任浏览器缓存。
  const mfaEnrollmentRequired = ref(false);

  function showSecurityNotices(notices: readonly ConsoleSecurityNotice[]) {
    for (const notice of notices) {
      if (notice.code === 'CONSOLE_MFA_ENROLLMENT_REQUIRED') {
        notification.warning({
          description:
            '该账号尚未完成 MFA 绑定。完成绑定前，服务端会拒绝所有业务接口。',
          duration: 0,
          message: '必须完成 MFA 绑定',
        });
      } else if (notice.code === 'CONSOLE_PASSWORD_EXPIRY_REMINDER') {
        notification.warning({
          description: '密码已到超管设定的提醒期限，请尽快在安全中心更新密码。',
          duration: 0,
          message: '密码到期提醒',
        });
      } else if (notice.code === 'CONSOLE_UNFAMILIAR_SOURCE_IP') {
        notification.warning({
          description:
            '本次登录来源 IP 与历史会话不同；如非本人操作，请立即退出并联系超管或运维。',
          duration: 0,
          message: '异地登录提醒',
        });
      }
    }
  }

  /**
   * 异步处理登录操作
   * Asynchronously handle the login process
   * @param params 登录表单数据
   */
  async function authLogin(
    params: AuthApi.LoginParams,
    onSuccess?: () => Promise<void> | void,
  ) {
    // 异步处理用户登录操作并获取 accessToken
    let userInfo: null | UserInfo = null;
    try {
      loginLoading.value = true;
      const loginResult = await loginApi(params);
      const { accessToken } = loginResult;

      // 如果成功获取到 accessToken
      if (accessToken) {
        accessStore.setAccessToken(accessToken);

        // 获取用户信息并存储到 accessStore 中
        const [fetchUserInfoResult, accessCodes] = await Promise.all([
          fetchUserInfo(),
          getAccessCodesApi(),
        ]);

        userInfo = fetchUserInfoResult;

        userStore.setUserInfo(userInfo);
        accessStore.setAccessCodes(accessCodes);

        mfaEnrollmentRequired.value =
          loginResult.principal.mfaRequired &&
          loginResult.principal.mfaStatus !== 'enabled';
        showSecurityNotices(loginResult.securityNotices);

        if (accessStore.loginExpired) {
          accessStore.setLoginExpired(false);
        } else if (mfaEnrollmentRequired.value) {
          await router.replace(portal.mfaPath);
        } else {
          onSuccess
            ? await onSuccess?.()
            : await router.push(
                userInfo.homePath || preferences.app.defaultHomePath,
              );
        }

        if (userInfo?.realName) {
          notification.success({
            description: `${$t('authentication.loginSuccessDesc')}:${userInfo?.realName}`,
            duration: 3,
            message: $t('authentication.loginSuccess'),
          });
        }
      }
    } finally {
      loginLoading.value = false;
    }

    return {
      userInfo,
    };
  }

  async function logout(redirect: boolean = true) {
    try {
      await logoutApi();
    } catch {
      // 不做任何处理
    }
    resetAllStores();
    accessStore.setLoginExpired(false);

    // 回登录页带上当前路由地址
    await router.replace({
      path: LOGIN_PATH,
      query: redirect
        ? {
            redirect: encodeURIComponent(router.currentRoute.value.fullPath),
          }
        : {},
    });
  }

  async function fetchUserInfo() {
    const [userInfo, mfaState] = await Promise.all([
      getUserInfoApi(),
      getMfaEnrollmentStateApi(),
    ]);
    mfaEnrollmentRequired.value =
      mfaState.mfaRequired && mfaState.mfaStatus !== 'enabled';
    userStore.setUserInfo(userInfo);
    return userInfo;
  }

  function $reset() {
    loginLoading.value = false;
    mfaEnrollmentRequired.value = false;
  }

  return {
    $reset,
    authLogin,
    fetchUserInfo,
    loginLoading,
    logout,
    mfaEnrollmentRequired,
  };
});
