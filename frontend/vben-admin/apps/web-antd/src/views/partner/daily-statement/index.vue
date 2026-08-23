<script lang="ts" setup>
import type { AgentDailyStatementNode } from '#/api';

import { computed, onMounted, reactive, ref } from 'vue';

import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';

import { getPartnerDailyStatement } from '#/api';
import { isAgentPortal, portal } from '#/portal';
import { formatFenString } from '#/views/portal/format';

dayjs.extend(utc);
dayjs.extend(timezone);

const loading = ref(false);
const agentRoot = ref<AgentDailyStatementNode>();
const channelRows = ref<
  Array<{
    businessDate: string;
    incomeFen: string;
    orderCount: number;
    paidOrderCount: number;
    successRate: null | number;
  }>
>([]);
const now = dayjs().tz('Asia/Shanghai');
const form = reactive({
  range: [now.startOf('day'), now] as [dayjs.Dayjs, dayjs.Dayjs],
});
const incomeLabel = computed(() =>
  portal.subjectType === 'agent' ? '代理收益' : '渠道收入',
);

function rate(value: null | number) {
  return value === null ? '-' : `${(value * 100).toFixed(2)}%`;
}

async function refresh() {
  loading.value = true;
  try {
    const response = await getPartnerDailyStatement({
      createdFrom: form.range[0].toISOString(),
      createdTo: form.range[1].toISOString(),
    });
    if ('root' in response) agentRoot.value = response.root;
    else channelRows.value = response.items;
  } finally {
    loading.value = false;
  }
}

function reset() {
  const value = dayjs().tz('Asia/Shanghai');
  form.range = [value.startOf('day'), value];
  void refresh();
}

onMounted(refresh);
</script>

<template>
  <main class="p-5">
    <a-card
      :bordered="false"
      :title="isAgentPortal ? '代理每日对账单' : '渠道每日对账单'"
    >
      <a-alert
        class="mb-4"
        show-icon
        type="info"
        :message="
          isAgentPortal
            ? '固定两层树：总计 → 代理范围内主体'
            : '按上海业务日汇总'
        "
        description="收入只取冻结费率快照。代理树禁止生成第三层；零订单主体显示为零而不是被前端过滤。"
      />
      <a-form class="mb-4" layout="inline" @submit.prevent="refresh">
        <a-form-item label="时间范围">
          <a-range-picker
            v-model:value="form.range"
            format="YYYY-MM-DD HH:mm:ss"
            show-time
          />
</a-form-item><a-form-item>
          <a-space>
            <a-button html-type="submit" type="primary" :loading="loading">
              查询
</a-button><a-button @click="reset">重置</a-button><a-button :loading="loading" @click="refresh"> 刷新 </a-button>
          </a-space>
        </a-form-item>
      </a-form>
      <a-table
        v-if="isAgentPortal"
        :columns="[
          { dataIndex: 'label', title: '主体', width: 300 },
          { dataIndex: 'orderCount', title: '订单数', width: 140 },
          { dataIndex: 'paidOrderCount', title: '成功订单', width: 140 },
          { key: 'rate', title: '成功率', width: 140 },
          { key: 'income', title: incomeLabel, width: 170 },
        ]"
        :data-source="agentRoot ? [agentRoot] : []"
        :loading="loading"
        :pagination="false"
        row-key="key"
        :scroll="{ x: 900 }"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'rate'">
            {{ rate(record.successRate) }}
</template><template v-else-if="column.key === 'income'">
            {{ formatFenString(record.incomeFen) }}
          </template>
        </template>
      </a-table>
      <a-table
        v-else
        :columns="[
          { dataIndex: 'businessDate', title: '业务日（UTC+8）', width: 180 },
          { dataIndex: 'orderCount', title: '订单数', width: 140 },
          { dataIndex: 'paidOrderCount', title: '成功订单', width: 140 },
          { key: 'rate', title: '成功率', width: 140 },
          { key: 'income', title: incomeLabel, width: 170 },
        ]"
        :data-source="channelRows"
        :loading="loading"
        :pagination="false"
        row-key="businessDate"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'rate'">
            {{ rate(record.successRate) }}
</template><template v-else-if="column.key === 'income'">
            {{ formatFenString(record.incomeFen) }}
          </template>
        </template>
      </a-table>
    </a-card>
  </main>
</template>
