<script lang="ts" setup>
import type { VbenFormSchema } from '@vben/common-ui';

import { computed } from 'vue';

import { AuthenticationLogin, z } from '@vben/common-ui';
import { $t } from '@vben/locales';

import { portal } from '#/portal';
import { useAuthStore } from '#/store';

defineOptions({ name: 'Login' });

const authStore = useAuthStore();

async function submitLogin(values: Record<string, unknown>) {
  const { loginName, mfaCode, password } = values;
  // 浏览器表单永远不可信；即使 UI 已经执行 Zod 校验，也只将完整且类型
  // 正确的认证字段传到服务端。
  if (typeof loginName !== 'string' || typeof password !== 'string') {
    throw new TypeError('登录账号或密码格式无效');
  }
  await authStore.authLogin({
    loginName,
    ...(typeof mfaCode === 'string' && mfaCode ? { mfaCode } : {}),
    password,
    subjectType: portal.subjectType,
  });
}

const formSchema = computed((): VbenFormSchema[] => {
  return [
    {
      component: 'VbenInput',
      componentProps: {
        placeholder: `请输入${portal.loginLabel}`,
      },
      fieldName: 'loginName',
      label: portal.loginLabel,
      rules: z.string().min(3, { message: '请输入至少 3 位的运营账号' }),
    },
    {
      component: 'VbenInputPassword',
      componentProps: {
        placeholder: $t('authentication.password'),
      },
      fieldName: 'password',
      label: $t('authentication.password'),
      rules: z.string().min(1, { message: $t('authentication.passwordTip') }),
    },
    {
      component: 'VbenInput',
      componentProps: {
        maxlength: 6,
        placeholder: '已启用 MFA 的账号必须输入 6 位验证码',
      },
      fieldName: 'mfaCode',
      label: 'MFA 验证码（如已启用）',
      rules: z
        .string()
        .regex(/^\d{6}$/, { message: 'MFA 验证码必须是 6 位数字' })
        .optional(),
    },
  ];
});
</script>

<template>
  <AuthenticationLogin
    :form-schema="formSchema"
    :loading="authStore.loginLoading"
    @submit="submitLogin"
  />
</template>
