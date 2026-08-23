<script lang="ts" setup>
import { computed, onMounted, reactive, ref } from 'vue';

import { useAccess } from '@vben/access';

import { message } from 'ant-design-vue';

import {
  assertRecentMfa,
  getManageMerchantIntegrationEndpoints,
  updateManageMerchantIntegrationEndpoints,
} from '#/api';

const { hasAccessByCodes } = useAccess();
const canRead = computed(() => hasAccessByCodes(['merchant:read']));
const canWrite = computed(() => hasAccessByCodes(['merchant:write']));
const loading = ref(false);
const configuration = reactive({
  balanceUrl: '',
  documentationUrl: '',
  mfaCode: '',
  paymentUrl: '',
  publicBaseUrl: '',
  queryUrl: '',
  updatedAt: '',
  usesRuntimeDefault: false,
});

const endpointRows = computed(() => [
  ['支付地址', configuration.paymentUrl],
  ['查询地址', configuration.queryUrl],
  ['余额查询地址', configuration.balanceUrl],
  ['对接文档地址', configuration.documentationUrl],
]);

async function load() {
  if (!canRead.value) return;
  loading.value = true;
  try {
    Object.assign(configuration, await getManageMerchantIntegrationEndpoints());
  } finally {
    loading.value = false;
  }
}

async function save() {
  if (!canWrite.value) return;
  if (!configuration.mfaCode)
    throw new TypeError('保存商户接口地址前必须输入当前 MFA 验证码。');
  loading.value = true;
  try {
    await assertRecentMfa(configuration.mfaCode);
    Object.assign(
      configuration,
      await updateManageMerchantIntegrationEndpoints({
        publicBaseUrl: configuration.publicBaseUrl,
      }),
    );
    configuration.mfaCode = '';
    message.success('商户公开接口地址已生效，并已写入审计记录。');
  } finally {
    loading.value = false;
  }
}

onMounted(load);
</script>

<template>
  <main class="p-5">
    <a-card :bordered="false" title="商户代收接口地址">
      <a-empty
        v-if="!canRead"
        description="当前角色没有查看商户接口地址的权限"
      />
      <template v-else>
        <a-alert
          class="mb-4"
          show-icon
          type="info"
          message="统一由公开接口基址派生四个商户地址"
          :description="
            configuration.usesRuntimeDefault
              ? '当前使用运行时绑定地址作为默认值。生产环境应保存实际的 HTTPS 对外域名或 IP:端口。'
              : '已保存的公开接口基址立即用于商户门户展示；每次修改均记录审计日志。'
          "
        />
        <a-form layout="vertical" @submit.prevent="save">
          <a-form-item label="公开接口基址（HTTPS，允许端口，不含路径）">
            <a-input
              v-model:value="configuration.publicBaseUrl"
              :disabled="!canWrite"
              placeholder="https://203.0.113.10:8443"
            />
          </a-form-item>
          <a-form-item v-if="canWrite" label="当前 MFA 验证码">
            <a-input-password
              v-model:value="configuration.mfaCode"
              :maxlength="6"
              autocomplete="one-time-code"
              inputmode="numeric"
              placeholder="请输入 6 位动态验证码"
            />
          </a-form-item>
          <a-form-item>
            <a-space>
              <a-button :loading="loading" @click="load">刷新</a-button>
              <a-button
                v-if="canWrite"
                :loading="loading"
                html-type="submit"
                type="primary"
              >
                保存并立即生效
              </a-button>
            </a-space>
          </a-form-item>
        </a-form>
        <a-descriptions
          :column="1"
          bordered
          size="small"
          title="商户门户展示地址"
        >
          <a-descriptions-item
            v-for="[label, value] in endpointRows"
            :key="label"
            :label="label"
          >
            <code>{{ value }}</code>
          </a-descriptions-item>
        </a-descriptions>
      </template>
    </a-card>
  </main>
</template>
