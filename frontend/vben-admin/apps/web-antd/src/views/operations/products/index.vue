<script lang="ts" setup>
import type { ProductRecord } from '#/api/payment-platform';

import { computed, onMounted, reactive, ref } from 'vue';

import { useAccess } from '@vben/access';

import { message } from 'ant-design-vue';

import { createProduct, listProducts } from '#/api/payment-platform';
import { formatStatus } from '#/views/portal/format';

const { hasAccessByCodes } = useAccess();
const canConfigure = computed(() => hasAccessByCodes(['product:configure']));
const loading = ref(false);
const createOpen = ref(false);
const products = ref<ProductRecord[]>([]);
const form = reactive({
  displayName: '',
  paymentMethod: 'scan',
  productCode: '',
  reason: '',
});
const productColumns = [
  { dataIndex: 'productCode', title: '产品编码', width: 190 },
  { dataIndex: 'displayName', title: '产品名称', width: 220 },
  { dataIndex: 'paymentMethod', title: '支付方式', width: 150 },
  { key: 'status', title: '状态', width: 130 },
  { key: 'createdAt', title: '创建时间（UTC+8）', width: 230 },
];

function formatUtc(value: string) {
  return new Intl.DateTimeFormat('zh-CN', {
    dateStyle: 'medium',
    timeStyle: 'medium',
    timeZone: 'Asia/Shanghai',
  }).format(new Date(value));
}

async function refresh() {
  loading.value = true;
  try {
    const productResponse = await listProducts();
    products.value = productResponse.items;
  } finally {
    loading.value = false;
  }
}

async function submit() {
  await createProduct({
    displayName: form.displayName,
    paymentMethod: form.paymentMethod,
    productCode: form.productCode,
    reason: form.reason,
  });
  message.success('产品已创建并写入审计记录。');
  createOpen.value = false;
  Object.assign(form, {
    displayName: '',
    paymentMethod: 'scan',
    productCode: '',
    reason: '',
  });
  await refresh();
}

onMounted(refresh);
</script>

<template>
  <main class="p-5">
    <a-card :bordered="false" title="支付产品">
      <template #extra>
        <a-space>
          <a-button :loading="loading" @click="refresh">刷新</a-button>
          <a-button
            v-if="canConfigure"
            type="primary"
            @click="createOpen = true"
          >
            新建产品
          </a-button>
        </a-space>
      </template>

      <a-alert
        class="mb-4"
        show-icon
        type="info"
        message="产品配置只影响后续订单"
        description="产品与商户费率的历史快照不可由此页面重算。配置修改无需 MFA，服务端仍会复核权限、输入与审计。"
      />
      <a-table
        :columns="productColumns"
        :data-source="products"
        :loading="loading"
        :pagination="false"
        row-key="id"
        :scroll="{ x: 900 }"
      >
        <template #bodyCell="{ column, record }">
          <a-tag
            v-if="column.key === 'status'"
            :color="record.status === 'active' ? 'green' : 'default'"
          >
            {{ formatStatus(record.status) }}
          </a-tag>
          <template v-else-if="column.key === 'createdAt'">
            {{ formatUtc(record.createdAt) }}
          </template>
        </template>
      </a-table>
    </a-card>

    <a-modal
      v-model:open="createOpen"
      title="新建支付产品"
      :confirm-loading="loading"
      @ok="submit"
    >
      <a-form layout="vertical">
        <a-form-item label="产品编码">
          <a-input
            v-model:value="form.productCode"
            placeholder="例如 alipay-scan"
          />
        </a-form-item>
        <a-form-item label="产品名称">
          <a-input
            v-model:value="form.displayName"
            placeholder="例如 支付宝扫码"
          />
        </a-form-item>
        <a-form-item label="支付方式">
          <a-input v-model:value="form.paymentMethod" placeholder="例如 scan" />
        </a-form-item>
        <a-form-item label="变更理由">
          <a-textarea v-model:value="form.reason" :rows="3" />
        </a-form-item>
      </a-form>
    </a-modal>
  </main>
</template>
