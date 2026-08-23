<script lang="ts" setup>
import type {
  ColdArchivedOrder,
  ColdArchivedOrderSummary,
} from '#/api/payment-platform';

import { ref } from 'vue';

import { message } from 'ant-design-vue';

import {
  assertRecentMfa,
  getColdArchivedOrder,
  listColdArchivedOrders,
} from '#/api/payment-platform';
import {
  formatDate,
  formatFenString,
  formatStatus,
} from '#/views/portal/format';

const loading = ref(false);
const order = ref<ColdArchivedOrder>();
const orders = ref<ColdArchivedOrderSummary[]>([]);
const nextCursor = ref<null | { createdAt: string; orderId: string }>(null);
const form = ref({
  merchantId: '',
  mfaCode: '',
  orderId: '',
  sourceDayUtc: '',
});
const columns = [
  { key: 'createdAt', title: '创建时间（UTC+8）', width: 190 },
  { dataIndex: 'id', title: '平台订单号', width: 250 },
  { dataIndex: 'merchantOrderNo', title: '商户订单号', width: 190 },
  { dataIndex: 'sourceDayUtc', title: '归档日（UTC）', width: 140 },
  { key: 'amount', title: '金额', width: 130 },
  { key: 'status', title: '订单/通知/对账', width: 220 },
  { key: 'actions', fixed: 'right', title: '操作', width: 110 },
];

function formatColdFen(value: string): string {
  return formatFenString(value);
}

async function recover() {
  if (!form.value.orderId)
    throw new TypeError('请输入需要查询的历史平台订单 UUID。');
  if (!form.value.mfaCode) throw new TypeError('请输入当前 MFA 验证码。');
  await assertRecentMfa(form.value.mfaCode);
  loading.value = true;
  try {
    order.value = await getColdArchivedOrder(form.value.orderId.trim());
    message.success('冷数据快照已恢复为只读视图，并已记录审计。');
  } finally {
    loading.value = false;
  }
}

async function loadOrders(reset = false) {
  if (!form.value.mfaCode)
    throw new TypeError('读取冷数据目录前必须输入当前 MFA 验证码。');
  await assertRecentMfa(form.value.mfaCode);
  loading.value = true;
  try {
    const cursor = reset ? null : nextCursor.value;
    const page = await listColdArchivedOrders({
      afterCreatedAt: cursor?.createdAt,
      afterOrderId: cursor?.orderId,
      limit: 50,
      merchantId: form.value.merchantId.trim() || undefined,
      sourceDayUtc: form.value.sourceDayUtc.trim() || undefined,
    });
    orders.value = reset ? page.items : [...orders.value, ...page.items];
    nextCursor.value = page.nextCursor;
    message.success('已读取冷数据安全摘要；本次查询已写入审计。');
  } finally {
    loading.value = false;
  }
}

async function recoverFromList(item: ColdArchivedOrderSummary) {
  form.value.orderId = item.id;
  await recover();
}
</script>

<template>
  <main class="p-5">
    <a-card :bordered="false" title="永久冷数据目录查询与恢复">
      <a-alert
        class="mb-4"
        show-icon
        type="warning"
        message="仅超管可使用；每次查询和恢复均写入不可变审计"
        description="冷数据永久保留在受控 PostgreSQL 的 cold_data schema。本页面只恢复安全只读快照，不回显商户回调地址、签名密钥、供应商凭据或完整账户信息，也不会把数据写回实时订单链路。"
      />
      <a-form layout="vertical" @submit.prevent="recover">
        <a-form-item label="归档来源日（UTC，可选）">
          <a-input
            v-model:value="form.sourceDayUtc"
            autocomplete="off"
            placeholder="YYYY-MM-DD"
          />
        </a-form-item>
        <a-form-item label="商户 UUID（可选）">
          <a-input
            v-model:value="form.merchantId"
            autocomplete="off"
            placeholder="按商户精确筛选"
          />
        </a-form-item>
        <a-form-item label="平台订单 UUID">
          <a-input
            v-model:value="form.orderId"
            autocomplete="off"
            placeholder="输入已归档的订单 UUID"
          />
        </a-form-item>
        <a-form-item label="当前 MFA 验证码">
          <a-input-password
            v-model:value="form.mfaCode"
            :maxlength="6"
            inputmode="numeric"
          />
        </a-form-item>
        <a-space>
          <a-button :loading="loading" @click="loadOrders(true)">
            读取冷数据目录
          </a-button>
          <a-button :loading="loading" html-type="submit" type="primary">
            查询并恢复只读快照
          </a-button>
        </a-space>
      </a-form>
    </a-card>

    <a-card class="mt-5" :bordered="false" title="冷数据订单目录">
      <a-table
        :columns="columns"
        :data-source="orders"
        :loading="loading"
        :pagination="false"
        row-key="id"
        :scroll="{ x: 1260 }"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'createdAt'">
            {{ formatDate(record.createdAt) }}
          </template>
          <template v-else-if="column.key === 'amount'">
            {{ formatColdFen(record.amountFen) }}
          </template>
          <template v-else-if="column.key === 'status'">
            {{ formatStatus(record.orderStatus) }} /
            {{ formatStatus(record.notificationStatus) }} /
            {{ formatStatus(record.reconciliationStatus) }}
          </template>
          <a-button
            v-else-if="column.key === 'actions'"
            size="small"
            @click="recoverFromList(record)"
          >
            恢复快照
          </a-button>
        </template>
      </a-table>
      <a-button
        v-if="nextCursor"
        class="mt-4"
        :loading="loading"
        @click="loadOrders()"
      >
        加载更多
      </a-button>
      <a-empty
        v-else-if="orders.length === 0 && !loading"
        class="mt-4"
        description="输入当前 MFA 后读取冷数据目录"
      />
    </a-card>

    <a-card v-if="order" class="mt-5" :bordered="false" title="冷数据订单快照">
      <a-descriptions bordered :column="1" size="small">
        <a-descriptions-item label="归档来源日（UTC）">
          {{ order.sourceDayUtc }}
        </a-descriptions-item>
        <a-descriptions-item label="平台订单号">
          {{ order.id }}
        </a-descriptions-item>
        <a-descriptions-item label="商户订单号">
          {{ order.merchantOrderNo }}
        </a-descriptions-item>
        <a-descriptions-item label="金额">
          {{ formatColdFen(order.amountFen) }}
        </a-descriptions-item>
        <a-descriptions-item label="创建时间（UTC+8）">
          {{ formatDate(order.createdAt) }}
        </a-descriptions-item>
        <a-descriptions-item label="状态">
          {{ formatStatus(order.orderStatus) }} /
          {{ formatStatus(order.notificationStatus) }} /
          {{ formatStatus(order.reconciliationStatus) }} /
          {{ formatStatus(order.repairStatus) }}
        </a-descriptions-item>
      </a-descriptions>
      <a-divider>不可变事件</a-divider>
      <a-timeline>
        <a-timeline-item v-for="event in order.events" :key="event.id">
          <strong>{{ event.eventType }}</strong> · {{ event.source }}<br />
          {{ formatStatus(event.fromStatus) }} →
          {{ formatStatus(event.toStatus) }} ·
          {{ formatDate(event.occurredAt) }}
        </a-timeline-item>
      </a-timeline>
    </a-card>
  </main>
</template>
