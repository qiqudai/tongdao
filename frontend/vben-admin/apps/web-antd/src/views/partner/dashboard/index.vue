<script lang="ts" setup>
import type { PartnerDashboard } from '#/api';

import { computed, onMounted, ref } from 'vue';

import { getPartnerDashboard } from '#/api';
import { portal } from '#/portal';
import { formatDate, formatFenString } from '#/views/portal/format';

const dashboard = ref<PartnerDashboard>();
const loadError = ref('');
const loading = ref(false);
const incomeLabel = computed(() =>
  portal.subjectType === 'agent' ? '代理收益' : '渠道收入',
);

function formatRate(value: null | number) {
  return value === null ? '-' : `${(value * 100).toFixed(2)}%`;
}

async function refresh() {
  loading.value = true;
  loadError.value = '';
  try {
    dashboard.value = await getPartnerDashboard();
  } catch {
    dashboard.value = undefined;
    loadError.value = '仪表盘实时数据暂时无法读取；不会显示缓存或演示金额。';
  } finally {
    loading.value = false;
  }
}

onMounted(refresh);
</script>

<template>
  <main class="p-5">
    <a-alert
      show-icon
      type="info"
      message="服务端按当前主体和上海业务日汇总"
      description="订单统计使用已冻结的归属与费率快照；余额只来自当前主体不可变账簿，前端不计算、不合并其他主体余额。"
    />
    <a-alert
      v-if="loadError"
      class="mt-5"
      show-icon
      type="warning"
      :message="loadError"
    >
      <template #action>
        <a-button size="small" @click="refresh">重新读取</a-button>
      </template>
    </a-alert>
    <a-spin :spinning="loading">
      <template v-if="dashboard">
        <section class="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <a-card :bordered="false" :title="`今日${incomeLabel}`">
            <a-statistic :value="formatFenString(dashboard.today.incomeFen)" />
          </a-card>
          <a-card :bordered="false" title="今日订单">
            <a-statistic :value="dashboard.today.orderCount" suffix="笔" />
          </a-card>
          <a-card :bordered="false" title="今日成功率">
            <a-statistic :value="formatRate(dashboard.today.successRate)" />
          </a-card>
          <a-card :bordered="false" title="可提现余额">
            <a-statistic
              :value="formatFenString(dashboard.availableBalance.amountFen)"
            />
          </a-card>
        </section>
        <a-card class="mt-5" :bordered="false" title="近 15 日趋势">
          <template #extra>
            <a-space>
              <span class="text-gray-500">截至 {{ formatDate(dashboard.asOf) }}</span><a-button :loading="loading" @click="refresh"> 刷新 </a-button>
            </a-space>
          </template>
          <a-table
            :columns="[
              {
                dataIndex: 'businessDate',
                title: '业务日（UTC+8）',
                width: 160,
              },
              { key: 'income', title: incomeLabel, width: 180 },
              { dataIndex: 'orderCount', title: '订单数', width: 130 },
            ]"
            :data-source="dashboard.trend"
            :pagination="false"
            row-key="businessDate"
          >
            <template #bodyCell="{ column, record }">
              <template v-if="column.key === 'income'">
                {{ formatFenString(record.incomeFen) }}
              </template>
            </template>
          </a-table>
          <p class="mt-3 text-sm text-gray-500">
            余额更新时间：{{
              dashboard.availableBalance.updatedAt
                ? formatDate(dashboard.availableBalance.updatedAt)
                : '—'
            }}
            · 数据范围：仅实时订单库。
          </p>
        </a-card>
      </template>
    </a-spin>
  </main>
</template>
