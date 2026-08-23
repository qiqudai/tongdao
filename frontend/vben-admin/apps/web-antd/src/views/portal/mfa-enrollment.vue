<script lang="ts" setup>
import type { MfaEnrollment, MfaStatus } from '#/api';

import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';

import { useQRCode } from '@vueuse/integrations/useQRCode';
import { message } from 'ant-design-vue';

import {
  beginMfaEnrollmentApi,
  confirmMfaEnrollmentApi,
  getMfaStatusApi,
} from '#/api';
import { portal } from '#/portal';
import { useAuthStore } from '#/store';

const status = ref<MfaStatus>('disabled');
const enrollment = ref<MfaEnrollment>();
const password = ref('');
const confirmationCode = ref('');
const loading = ref(false);
const authStore = useAuthStore();
const router = useRouter();

const otpAuthUri = computed(() => enrollment.value?.otpAuthUri ?? '');
const qrCode = useQRCode(otpAuthUri, {
  errorCorrectionLevel: 'H',
  margin: 2,
  width: 240,
});
const hasPendingEnrollment = computed(
  () => status.value === 'enrollment_pending',
);
const canBegin = computed(
  () => password.value.length >= 12 && status.value !== 'enabled',
);
const canConfirm = computed(() => /^\d{6}$/.test(confirmationCode.value));

async function refreshStatus() {
  loading.value = true;
  try {
    status.value = await getMfaStatusApi();
  } finally {
    loading.value = false;
  }
}

async function beginEnrollment() {
  if (!canBegin.value) {
    throw new TypeError('请输入至少 12 位的当前登录密码。');
  }
  loading.value = true;
  try {
    enrollment.value = await beginMfaEnrollmentApi(password.value);
    password.value = '';
    confirmationCode.value = '';
    status.value = 'enrollment_pending';
  } finally {
    loading.value = false;
  }
}

async function confirmEnrollment() {
  if (!canConfirm.value) {
    throw new TypeError('请输入 6 位认证器验证码。');
  }
  loading.value = true;
  try {
    await confirmMfaEnrollmentApi(confirmationCode.value);
    clearEnrollment();
    status.value = 'enabled';
    // 重新向服务端读取状态，清除仅用于导航体验的内存标记。即使客户端被
    // 篡改，后端 ConsolePermissionGuard 仍会拒绝未完成绑定的业务请求。
    await authStore.fetchUserInfo();
    message.success('MFA 已启用。下次登录必须输入认证器验证码。');
    await router.replace(portal.homePath);
  } finally {
    loading.value = false;
  }
}

function clearEnrollment() {
  enrollment.value = undefined;
  confirmationCode.value = '';
  password.value = '';
}

onMounted(refreshStatus);
// 不把 TOTP 密钥跨路由保留。若用户在“待确认”状态离开，可在本页再次用当前
// 密码重新发起绑定；服务端会原子替换尚未启用的密钥，旧二维码随即失效。
onBeforeUnmount(clearEnrollment);
</script>

<template>
  <main class="p-5">
    <a-card :bordered="false" title="MFA 双因素认证">
      <template #extra>
        <a-button :loading="loading" @click="refreshStatus">
          刷新状态
        </a-button>
      </template>
      <a-alert
        class="mb-5"
        show-icon
        type="warning"
        message="认证器密钥仅在本页内存中短暂显示"
        description="密钥不会写入浏览器存储、Pinia 或日志。请仅在受信任设备上完成绑定，不要截图、转发二维码或把验证码交给他人。"
      />

      <a-spin :spinning="loading">
        <a-result
          v-if="status === 'enabled'"
          status="success"
          title="MFA 已启用"
        >
          <template #subTitle>
            新登录和需要近期 MFA
            断言的敏感操作都必须通过认证器验证。遗失认证器时，请由超管或运维重置；该操作会弹窗警示并写入不可篡改审计记录，随后必须重新绑定。
          </template>
        </a-result>

        <template v-else-if="enrollment">
          <a-steps class="mb-6" :current="1" size="small">
            <a-step title="确认密码" />
            <a-step title="扫描并验证" />
            <a-step title="已启用" />
          </a-steps>
          <a-alert
            class="mb-4"
            show-icon
            type="info"
            message="请使用支持 TOTP 的认证器扫描二维码"
            description="若无法扫码，可将下方密钥手动输入认证器。密钥只在此浏览器标签页显示；刷新或离开页面后将不会保留。"
          />
          <div class="flex flex-col items-start gap-5 sm:flex-row">
            <img
              v-if="qrCode"
              :src="qrCode"
              alt="MFA TOTP 二维码"
              class="size-60 rounded border border-gray-200 p-2"
            />
            <a-descriptions
              :column="1"
              bordered
              size="small"
              class="min-w-0 flex-1"
            >
              <a-descriptions-item label="认证器发行方">
                {{ enrollment.issuer }}
              </a-descriptions-item>
              <a-descriptions-item label="账户">
                {{ enrollment.accountName }}
              </a-descriptions-item>
              <a-descriptions-item label="手动密钥">
                <a-typography-text code>
                  {{ enrollment.secret }}
                </a-typography-text>
              </a-descriptions-item>
            </a-descriptions>
          </div>
          <a-divider>输入认证器中的 6 位验证码以启用</a-divider>
          <a-space direction="vertical" class="w-full">
            <a-input
              v-model:value="confirmationCode"
              :maxlength="6"
              autocomplete="one-time-code"
              inputmode="numeric"
              placeholder="6 位认证器验证码"
            />
            <a-space>
              <a-button
                :disabled="!canConfirm"
                :loading="loading"
                type="primary"
                @click="confirmEnrollment"
              >
                确认启用
              </a-button>
              <a-button :disabled="loading" @click="clearEnrollment">
                清除本页密钥
              </a-button>
            </a-space>
          </a-space>
        </template>

        <template v-else>
          <a-alert
            v-if="hasPendingEnrollment"
            class="mb-4"
            show-icon
            type="warning"
            message="存在未完成的 MFA 绑定"
            description="重新确认当前密码会签发新的待确认密钥，并使此前未启用的二维码失效。"
          />
          <a-result
            status="info"
            :title="hasPendingEnrollment ? '重新签发 MFA 绑定密钥' : '启用 MFA'"
          >
            <template #subTitle>
              {{
                hasPendingEnrollment
                  ? '请重新确认当前密码以继续未完成的绑定。'
                  : '先确认当前密码，再扫描认证器二维码并输入一次性验证码。'
              }}
            </template>
            <template #extra>
              <a-form
                layout="vertical"
                class="mx-auto max-w-md text-left"
                @submit.prevent="beginEnrollment"
              >
                <a-form-item label="当前登录密码">
                  <a-input-password
                    v-model:value="password"
                    autocomplete="current-password"
                  />
                </a-form-item>
                <a-button
                  :disabled="!canBegin"
                  :loading="loading"
                  html-type="submit"
                  type="primary"
                >
                  {{ hasPendingEnrollment ? '重新签发二维码' : '开始绑定' }}
                </a-button>
              </a-form>
            </template>
          </a-result>
        </template>
      </a-spin>
    </a-card>
  </main>
</template>
