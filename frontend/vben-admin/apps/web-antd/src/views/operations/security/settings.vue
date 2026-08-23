<script lang="ts" setup>
import { computed, onMounted, reactive, ref } from 'vue';

import { useAccess } from '@vben/access';

import { message } from 'ant-design-vue';

import {
  assertRecentMfa,
  changeConsolePassword,
  getConsoleSecurityPolicy,
  updateConsoleSecurityPolicy,
} from '#/api';

const { hasAccessByCodes } = useAccess();
const canReadPolicy = computed(() =>
  hasAccessByCodes(['security:policy:read']),
);
const canWritePolicy = computed(() =>
  hasAccessByCodes(['security:policy:write']),
);
const loading = ref(false);
const policy = reactive({
  maxConcurrentSessions: 0,
  passwordExpiryReminderDays: 90,
  requireMfaForNetworkAllowlist: true,
  requireMfaForSecurityOperations: true,
  requireMfaForSessionRevocation: true,
});
const password = reactive({
  confirmation: '',
  currentPassword: '',
  mfaCode: '',
  newPassword: '',
});

async function loadPolicy() {
  if (!canReadPolicy.value) return;
  loading.value = true;
  try {
    Object.assign(policy, await getConsoleSecurityPolicy());
  } finally {
    loading.value = false;
  }
}

async function savePolicy() {
  if (!canWritePolicy.value) return;
  await assertRecentMfa(password.mfaCode);
  loading.value = true;
  try {
    Object.assign(policy, await updateConsoleSecurityPolicy(policy));
    password.mfaCode = '';
    message.success('登录安全策略已立即生效，并已写入审计记录。');
  } finally {
    loading.value = false;
  }
}

async function changePassword() {
  if (password.newPassword !== password.confirmation) {
    throw new TypeError('两次输入的新密码不一致。');
  }
  if (policy.requireMfaForSecurityOperations)
    await assertRecentMfa(password.mfaCode);
  loading.value = true;
  try {
    await changeConsolePassword({
      currentPassword: password.currentPassword,
      newPassword: password.newPassword,
    });
    Object.assign(password, {
      confirmation: '',
      currentPassword: '',
      mfaCode: '',
      newPassword: '',
    });
    message.success('密码已更新；其他已登录会话已被服务端撤销。');
  } finally {
    loading.value = false;
  }
}

onMounted(loadPolicy);
</script>

<template>
  <main class="p-5">
    <a-row :gutter="16">
      <a-col :lg="12" :xs="24">
        <a-card :bordered="false" title="修改我的密码">
          <a-alert
            class="mb-4"
            show-icon
            type="warning"
            message="密码必须包含大写字母、小写字母和数字，长度为 12–256 位"
            :description="
              policy.requireMfaForSecurityOperations
                ? '提交前必须再次验证当前 MFA。服务端会验证当前密码、哈希新密码、保留当前会话并撤销其他会话；密码和 MFA 密钥不会回显或写入浏览器持久化存储。'
                : '当前后台策略已关闭密码操作的 MFA 验证。服务端仍会验证当前密码、哈希新密码、保留当前会话并撤销其他会话。'
            "
          />
          <a-form layout="vertical" @submit.prevent="changePassword">
            <a-form-item label="当前密码">
              <a-input-password
                v-model:value="password.currentPassword"
                autocomplete="current-password"
              />
            </a-form-item>
            <a-form-item label="新密码">
              <a-input-password
                v-model:value="password.newPassword"
                autocomplete="new-password"
              />
            </a-form-item>
            <a-form-item label="确认新密码">
              <a-input-password
                v-model:value="password.confirmation"
                autocomplete="new-password"
              />
            </a-form-item>
            <a-form-item
              v-if="policy.requireMfaForSecurityOperations"
              label="当前 MFA 验证码"
            >
              <a-input-password
                v-model:value="password.mfaCode"
                :maxlength="6"
                inputmode="numeric"
              />
            </a-form-item>
            <a-button :loading="loading" html-type="submit" type="primary">
              更新我的密码
            </a-button>
          </a-form>
        </a-card>
      </a-col>

      <a-col :lg="12" :xs="24">
        <a-card :bordered="false" title="登录安全策略">
          <a-empty
            v-if="!canReadPolicy"
            description="当前角色没有查看全局安全策略的权限"
          />
          <template v-else>
            <a-alert
              class="mb-4"
              show-icon
              type="info"
              message="策略修改即时生效，无回滚版本"
              description="并发数为 0 表示不限制。密码提醒天数由超管配置；到期和异地来源均会在每次登录时由服务端返回提醒。"
            />
            <a-form layout="vertical" @submit.prevent="savePolicy">
              <a-form-item label="单账号最大并发会话数（0 = 不限制）">
                <a-input-number
                  v-model:value="policy.maxConcurrentSessions"
                  :disabled="!canWritePolicy"
                  :max="10000"
                  :min="0"
                  class="w-full"
                />
              </a-form-item>
              <a-form-item label="密码到期提醒天数（0 = 关闭）">
                <a-input-number
                  v-model:value="policy.passwordExpiryReminderDays"
                  :disabled="!canWritePolicy"
                  :max="3650"
                  :min="0"
                  class="w-full"
                />
              </a-form-item>
              <a-divider>敏感操作 MFA 控制</a-divider>
              <a-form-item label="用户权限、密码与 MFA 重置需要 MFA">
                <a-switch
                  v-model:checked="policy.requireMfaForSecurityOperations"
                  :disabled="!canWritePolicy"
                  checked-children="需要"
                  un-checked-children="不需要"
                />
              </a-form-item>
              <a-form-item label="商户 IP 白名单变更需要 MFA">
                <a-switch
                  v-model:checked="policy.requireMfaForNetworkAllowlist"
                  :disabled="!canWritePolicy"
                  checked-children="需要"
                  un-checked-children="不需要"
                />
              </a-form-item>
              <a-form-item label="登录设备撤销需要 MFA">
                <a-switch
                  v-model:checked="policy.requireMfaForSessionRevocation"
                  :disabled="!canWritePolicy"
                  checked-children="需要"
                  un-checked-children="不需要"
                />
              </a-form-item>
              <a-form-item v-if="canWritePolicy" label="当前 MFA 验证码">
                <a-input-password
                  v-model:value="password.mfaCode"
                  :maxlength="6"
                  inputmode="numeric"
                />
              </a-form-item>
              <a-space>
                <a-button :loading="loading" @click="loadPolicy">刷新</a-button>
                <a-button
                  v-if="canWritePolicy"
                  :loading="loading"
                  html-type="submit"
                  type="primary"
                >
                  保存并立即生效
                </a-button>
              </a-space>
            </a-form>
          </template>
        </a-card>
      </a-col>
    </a-row>
  </main>
</template>
