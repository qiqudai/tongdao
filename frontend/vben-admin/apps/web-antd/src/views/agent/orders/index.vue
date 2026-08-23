<script lang="ts" setup>
import type { AgentOrder, AgentOrderDetail } from '#/api';

import { onMounted, reactive, ref } from 'vue';

import { getAgentOrder, listAgentOrders } from '#/api';
import {
  formatDate,
  formatFen,
  formatStatus,
  lastDayRange,
} from '#/views/portal/format';

const detail = ref<AgentOrderDetail>();
const detailOpen = ref(false);
const loading = ref(false);
const orders = ref<AgentOrder[]>([]);
const range = lastDayRange();
const filters = reactive({
  createdFrom: range.createdFrom,
  createdTo: range.createdTo,
  merchantNo: '',
  orderStatus: '',
});
const columns = [
  { key: 'createdAt', title: '创建时间（UTC+8）', width: 210 },
  { dataIndex: 'platformOrderId', title: '平台订单号', width: 260 },
  { key: 'merchant', title: '商户', width: 220 },
  { dataIndex: 'merchantOrderNo', title: '商户订单号', width: 190 },
  { dataIndex: 'productCode', title: '产品', width: 150 },
  { key: 'amount', title: '代理金额', width: 130 },
  { key: 'status', title: '订单状态', width: 150 },
  { key: 'actions', title: '操作', fixed: 'right', width: 100 },
];

async function refresh() {
  loading.value = true;
  try {
    const response = await listAgentOrders({
      createdFrom: filters.createdFrom,
      createdTo: filters.createdTo,
      merchantNo: filters.merchantNo || undefined,
      orderStatus: filters.orderStatus || undefined,
    });
    orders.value = response.items;
  } finally {
    loading.value = false;
  }
}

async function openDetail(order: AgentOrder) {
  loading.value = true;
  try {
    detail.value = await getAgentOrder(order.orderReference);
    detailOpen.value = true;
  } finally {
    loading.value = false;
  }
}

onMounted(refresh);
</script>

<template>
  <main class="p-5">
    <a-card :bordered="false" title="收款订单汇总">
      <a-alert
        class="mb-4"
        show-icon
        type="info"
        message="仅实时库、仅授权树"
        description="订单号已脱敏，金额、收入和余额只显示代理冻结收益。"
      /><a-form class="mb-4" layout="inline" @submit.prevent="refresh">
        <a-form-item label="开始时间（ISO UTC）">
          <a-input
            v-model:value="filters.createdFrom"
            class="w-72"
          />
</a-form-item><a-form-item label="结束时间（ISO UTC）">
          <a-input
            v-model:value="filters.createdTo"
            class="w-72"
          />
</a-form-item><a-form-item label="商户编号">
          <a-input v-model:value="filters.merchantNo" />
</a-form-item><a-form-item>
          <a-button html-type="submit" type="primary"> 查询 </a-button>
        </a-form-item>
</a-form><a-table
        :columns="columns"
        :data-source="orders"
        :loading="loading"
        :pagination="false"
        row-key="orderReference"
        :scroll="{ x: 1460 }"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'createdAt'">
            {{ formatDate(record.createdAt) }}
</template><template v-else-if="column.key === 'merchant'">
            {{ record.merchantDisplayName }}（{{
              record.merchantNo
            }}）
</template><template v-else-if="column.key === 'amount'">
            {{ formatFen(record.amountFen) }}
</template><a-tag
            v-else-if="column.key === 'status'"
            :color="
              record.orderStatus === 'paid'
                ? 'green'
                : record.orderStatus === 'failed'
                  ? 'red'
                  : 'orange'
            "
          >
            {{ formatStatus(record.orderStatus) }}
</a-tag><a-button
            v-else-if="column.key === 'actions'"
            size="small"
            @click="openDetail(record)"
          >
            详情
          </a-button>
        </template>
      </a-table>
</a-card><a-drawer
      v-model:open="detailOpen"
      placement="right"
      size="large"
      title="订单详情"
    >
      <a-empty v-if="!detail" /><template v-else>
        <a-descriptions bordered :column="1" size="small">
          <a-descriptions-item label="系统订单号">
            {{ detail.platformOrderId }}
</a-descriptions-item><a-descriptions-item label="商户订单号">
            {{ detail.merchantOrderNo }}
</a-descriptions-item><a-descriptions-item label="商户">
            {{ detail.merchantDisplayName }}（{{
              detail.merchantNo
            }}）
</a-descriptions-item><a-descriptions-item label="代理金额">
            {{ formatFen(detail.amountFen) }}
</a-descriptions-item><a-descriptions-item label="订单状态">
            {{ formatStatus(detail.orderStatus) }}
          </a-descriptions-item>
</a-descriptions><a-divider>事件时间线</a-divider><a-timeline>
          <a-timeline-item
            v-for="event in detail.events"
            :key="`${event.occurredAt}-${event.eventType}`"
          >
            <strong>{{ event.eventType }}</strong> · {{ event.source }}<br />{{
              formatStatus(event.fromStatus)
            }}
            → {{ formatDate(event.occurredAt) }}
          </a-timeline-item>
        </a-timeline>
      </template>
    </a-drawer>
  </main>
</template>
