<script lang="ts" setup>
import type { MerchantNotificationAttempt } from '#/api';

import { onMounted, reactive, ref } from 'vue';

import { listMerchantNotificationAttempts } from '#/api';
import {
  formatDate,
  formatStatus,
  lastDayRange,
  statusOptions,
} from '#/views/portal/format';

const loading = ref(false);
const attempts = ref<MerchantNotificationAttempt[]>([]);
const range = lastDayRange();
const filters = reactive({
  createdFrom: range.createdFrom,
  createdTo: range.createdTo,
  merchantOrderNo: '',
  notificationState: undefined as
    | MerchantNotificationAttempt['notificationState']
    | undefined,
});
const columns = [
  { dataIndex: 'startedAt', title: '尝试时间（UTC+8）', width: 190 },
  { dataIndex: 'merchantOrderNo', title: '商户订单号', width: 200 },
  { dataIndex: 'platformOrderId', title: '平台订单号', width: 250 },
  { key: 'trigger', title: '触发', width: 130 },
  { key: 'attempt', title: '自动序号', width: 110 },
  { dataIndex: 'notificationState', title: '当前通知状态', width: 130 },
  { key: 'result', title: '本次结果 / HTTP', width: 150 },
  { key: 'completedAt', title: '完成时间（UTC+8）', width: 190 },
];

async function refresh() {
  loading.value = true;
  try {
    const response = await listMerchantNotificationAttempts({
      createdFrom: filters.createdFrom,
      createdTo: filters.createdTo,
      merchantOrderNo: filters.merchantOrderNo || undefined,
      notificationState: filters.notificationState,
    });
    attempts.value = response.items;
  } finally {
    loading.value = false;
  }
}

onMounted(refresh);
</script>

<template>
  <main class="p-5">
    <a-card :bordered="false" title="支付通知投递日志">
      <a-alert
        class="mb-4"
        show-icon
        type="info"
        message="真实投递结果，不包含敏感回调信息"
        description="系统在支付成功后立即尝试商户 HTTPS 回调，失败时最多自动尝试 53 次。此页仅展示商户自己的投递时间、状态和 HTTP 结果；不会返回完整回调地址、签名、密钥或响应正文。"
      />
      <a-form class="mb-4" layout="inline" @submit.prevent="refresh">
        <a-form-item label="开始时间（ISO UTC）">
          <a-input v-model:value="filters.createdFrom" class="w-72" />
        </a-form-item>
        <a-form-item label="结束时间（ISO UTC）">
          <a-input v-model:value="filters.createdTo" class="w-72" />
        </a-form-item>
        <a-form-item label="商户订单号">
          <a-input v-model:value="filters.merchantOrderNo" />
        </a-form-item>
        <a-form-item label="当前状态">
          <a-select
            v-model:value="filters.notificationState"
            allow-clear
            class="w-36"
            :options="
              statusOptions([
                'pending',
                'inflight',
                'delivered',
                'failed',
                'stopped',
              ])
            "
          />
        </a-form-item>
        <a-form-item>
          <a-button html-type="submit" :loading="loading" type="primary">
            查询
          </a-button>
        </a-form-item>
      </a-form>
      <a-table
        :columns="columns"
        :data-source="attempts"
        :loading="loading"
        :pagination="false"
        row-key="attemptId"
        :scroll="{ x: 1440 }"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.dataIndex === 'startedAt'">
            {{ formatDate(record.startedAt) }}
          </template>
          <template v-else-if="column.key === 'trigger'">
            {{ record.triggerType === 'manual' ? '人工' : '自动' }}
          </template>
          <template v-else-if="column.key === 'attempt'">
            {{ record.automaticAttemptNo ?? '—' }}
          </template>
          <a-tag
            v-else-if="column.dataIndex === 'notificationState'"
            :color="
              record.notificationState === 'delivered'
                ? 'green'
                : record.notificationState === 'failed'
                  ? 'red'
                  : 'orange'
            "
          >
            {{ formatStatus(record.notificationState) }}
          </a-tag>
          <template v-else-if="column.key === 'result'">
            {{ record.outcome ?? '进行中' }} /
            {{ record.responseStatus ?? '—' }}
          </template>
          <template v-else-if="column.key === 'completedAt'">
            {{ record.completedAt ? formatDate(record.completedAt) : '—' }}
          </template>
        </template>
      </a-table>
    </a-card>
  </main>
</template>
