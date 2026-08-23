<script lang="ts" setup>
import type { PartnerChannelStatistic } from '#/api';

import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';

import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';

import {
  listPartnerChannelDailyStats,
  listPartnerChannelStatistics,
} from '#/api';
import { portal } from '#/portal';
import { formatFenString } from '#/views/portal/format';

dayjs.extend(utc);
dayjs.extend(timezone);

const route = useRoute();
const rows = ref<PartnerChannelStatistic[]>([]);
const summary = ref<{
  incomeFen: string;
  orderCount: number;
  paidOrderCount: number;
  successRate: null | number;
}>();
const loading = ref(false);
const now = dayjs().tz('Asia/Shanghai');
const form = reactive({
  range: [now.startOf('day'), now] as [dayjs.Dayjs, dayjs.Dayjs],
});
const isDailyBrief = computed(() =>
  String(route.name).includes('ChannelDaily'),
);
const title = computed(() =>
  isDailyBrief.value ? '通道简报' : '通道成功率分析',
);
const incomeLabel = computed(() =>
  portal.subjectType === 'agent' ? '代理收益' : '渠道收入',
);

function rate(value: null | number) {
  return value === null ? '-' : `${(value * 100).toFixed(2)}%`;
}

async function refresh() {
  loading.value = true;
  try {
    const input = {
      createdFrom: form.range[0].toISOString(),
      createdTo: form.range[1].toISOString(),
    };
    const response = isDailyBrief.value
      ? await listPartnerChannelDailyStats(input)
      : await listPartnerChannelStatistics(input);
    rows.value = response.items;
    summary.value = response.summary;
  } finally {
    loading.value = false;
  }
}

function reset() {
  const value = dayjs().tz('Asia/Shanghai');
  form.range = [value.startOf('day'), value];
  void refresh();
}

watch(
  () => route.name,
  () => void refresh(),
);
onMounted(refresh);
</script>

<template>
  <main class="p-5">
    <a-card :bordered="false" :title="title">
      <a-alert
        class="mb-4"
        show-icon
        type="info"
        message="统计只使用服务端冻结费率快照"
        :description="`${incomeLabel}和手续费不会从当前通道配置回算；成功率 = 支付成功订单 ÷ 总订单，分母为零时显示 -。`"
      />
      <a-form class="mb-4" layout="inline" @submit.prevent="refresh">
        <a-form-item label="时间范围">
          <a-range-picker
            v-model:value="form.range"
            format="YYYY-MM-DD HH:mm:ss"
            show-time
          />
        </a-form-item>
        <a-form-item>
          <a-space>
            <a-button html-type="submit" type="primary" :loading="loading">
              查询
</a-button><a-button @click="reset">重置</a-button><a-button :loading="loading" @click="refresh"> 刷新 </a-button>
          </a-space>
        </a-form-item>
      </a-form>
      <a-descriptions class="mb-4" :column="4" bordered size="small">
        <a-descriptions-item label="总订单">
          {{ summary?.orderCount ?? 0 }}
</a-descriptions-item><a-descriptions-item label="成功订单">
          {{ summary?.paidOrderCount ?? 0 }}
</a-descriptions-item><a-descriptions-item label="整体成功率">
          {{ rate(summary?.successRate ?? null) }}
</a-descriptions-item><a-descriptions-item :label="incomeLabel">
          {{ formatFenString(summary?.incomeFen ?? '0') }}
        </a-descriptions-item>
      </a-descriptions>
      <a-table
        :columns="[
          { dataIndex: 'channelName', title: '通道名称', width: 210 },
          { dataIndex: 'channelCode', title: '通道编码', width: 180 },
          { dataIndex: 'orderCount', title: '订单数', width: 130 },
          { dataIndex: 'paidOrderCount', title: '成功订单', width: 130 },
          { key: 'rate', title: '成功率', width: 140 },
          { key: 'fee', title: '手续费', width: 150 },
          { key: 'income', title: incomeLabel, width: 160 },
        ]"
        :data-source="rows"
        :loading="loading"
        :pagination="false"
        row-key="channelCode"
        :scroll="{ x: 1120 }"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'rate'">
            {{ rate(record.successRate) }}
</template><template v-else-if="column.key === 'fee'">
            {{ formatFenString(record.feeFen) }}
</template><template v-else-if="column.key === 'income'">
            {{ formatFenString(record.incomeFen) }}
          </template>
        </template>
      </a-table>
    </a-card>
  </main>
</template>
