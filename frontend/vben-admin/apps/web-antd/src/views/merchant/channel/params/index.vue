<script lang="ts" setup>
import { computed, onMounted, ref } from 'vue';

import { message } from 'ant-design-vue';

import {
  getMerchantIntegrationEndpoints,
  getMerchantPortalIdentity,
} from '#/api';

const loading = ref(false);
const merchantNo = ref<string>();
const loginName = ref<string>();
const endpointValues =
  ref<Awaited<ReturnType<typeof getMerchantIntegrationEndpoints>>>();
const endpoints = computed(() => [
  {
    title: '发起支付请求',
    label: '支付地址',
    value: endpointValues.value?.paymentUrl ?? '—',
  },
  {
    title: '查询订单状态',
    label: '查询地址',
    value: endpointValues.value?.queryUrl ?? '—',
  },
  {
    title: '查询账户余额',
    label: '余额查询地址',
    value: endpointValues.value?.balanceUrl ?? '—',
  },
  {
    title: '查看接口文档',
    label: '对接文档地址',
    value: endpointValues.value?.documentationUrl ?? '—',
  },
]);
async function refresh() {
  loading.value = true;
  try {
    const [identity, integrationEndpoints] = await Promise.all([
      getMerchantPortalIdentity(),
      getMerchantIntegrationEndpoints(),
    ]);
    merchantNo.value = identity.merchantId;
    loginName.value = identity.loginName;
    endpointValues.value = integrationEndpoints;
  } finally {
    loading.value = false;
  }
}

async function copyValue(value: string, label: string) {
  if (value === '—') return;
  await navigator.clipboard.writeText(value);
  message.success(`${label}已复制`);
}

onMounted(refresh);
</script>

<template>
  <main class="merchant-payin-page merchant-params-page">
    <div class="merchant-payin-page__heading">
      <div>
        <h1>对接参数</h1>
        <p>商户号、密钥与接口地址</p>
      </div>
      <a-button type="primary" :loading="loading" @click="refresh">
        刷新数据
      </a-button>
    </div>
    <a-card :bordered="false" class="merchant-params-card">
      <template #title>
        <div>商户对接参数</div>
        <span class="merchant-muted merchant-params-helper">请在服务端保存和调用以下参数</span>
      </template>
      <a-alert
        class="mb-5"
        show-icon
        type="info"
        message="当前门户按商户主体对接"
        description="应用管理页面已移除。商户身份由当前登录会话确定；API 密钥和签名密钥仍只在服务端使用，不会返回浏览器。"
      />
      <section class="merchant-identity-grid">
        <div class="merchant-identity-item">
          <span>商户号</span><strong>{{ merchantNo ?? '—' }}</strong><a-button disabled size="small">复制商户号</a-button>
        </div>
        <div class="merchant-identity-item merchant-secret-item">
          <span>登录账号</span><strong>{{ loginName ?? '—' }}</strong><a-button disabled size="small">复制账号</a-button><small>签名密钥不在商户门户返回，避免浏览器泄露凭据。</small>
        </div>
      </section>
      <h3 class="merchant-endpoint-heading">接口地址</h3>
      <section class="merchant-endpoint-grid">
        <div
          v-for="endpoint in endpoints"
          :key="endpoint.value"
          class="merchant-endpoint-card"
        >
          <span>{{ endpoint.label }}</span>
          <strong>{{ endpoint.title }}</strong>
          <div>
            <code>{{ endpoint.value }}</code><a-button
              size="small"
              @click="copyValue(endpoint.value, endpoint.label)"
            >
              复制
            </a-button>
          </div>
        </div>
      </section>
      <section class="merchant-security-tips">
        <p>请妥善保管商户密钥，不要泄露给第三方</p>
        <p>回调地址需要支持 HTTPS 协议</p>
        <p>所有请求都需要进行签名验证</p>
        <p>建议定期更换商户密钥以提高安全性</p>
        <p>以上接口地址为您的专属接口，请妥善保存</p>
      </section>
    </a-card>
  </main>
</template>

<style scoped>
.merchant-params-card {
  border-radius: 8px !important;
}

.merchant-params-helper {
  display: block;
  margin-top: 4px;
  font-size: 12px;
  font-weight: 400;
}

.merchant-identity-grid {
  display: grid;
  grid-template-columns: 380px minmax(0, 1fr);
  gap: 20px;
}

.merchant-identity-item {
  display: grid;
  grid-template-columns: auto 1fr auto;
  gap: 10px;
  align-items: center;
  padding: 16px;
  background: #161618;
  border: 1px solid #26272f;
  border-radius: 8px;
}

.merchant-identity-item span {
  color: #a3a6ad;
}

.merchant-identity-item strong {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  color: #e5eaf3;
}

.merchant-secret-item {
  grid-template-columns: auto minmax(0, 1fr) auto auto;
}

.merchant-secret-item small {
  grid-column: 2 / -1;
  color: #777b88;
}

.merchant-endpoint-heading {
  margin: 28px 0 14px;
  font-size: 16px;
  color: #e5eaf3;
}

.merchant-endpoint-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}

.merchant-endpoint-card {
  min-height: 118px;
  padding: 16px;
  background: #161618;
  border: 1px solid #26272f;
  border-radius: 8px;
}

.merchant-endpoint-card > span {
  display: block;
  font-size: 12px;
  color: #a3a6ad;
}

.merchant-endpoint-card strong {
  display: block;
  margin: 8px 0 12px;
  color: #e5eaf3;
}

.merchant-endpoint-card > div {
  display: flex;
  gap: 8px;
  align-items: center;
}

.merchant-endpoint-card code {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  color: #5d87ff;
  white-space: nowrap;
}

.merchant-security-tips {
  padding: 14px 16px;
  margin-top: 20px;
  color: #a3a6ad;
  background: #161618;
  border-radius: 8px;
}

.merchant-security-tips p {
  margin: 5px 0;
}

@media (max-width: 900px) {
  .merchant-identity-grid,
  .merchant-endpoint-grid {
    grid-template-columns: 1fr;
  }
}
</style>
