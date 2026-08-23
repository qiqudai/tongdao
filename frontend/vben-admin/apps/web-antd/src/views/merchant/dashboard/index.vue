<script lang="ts" setup>
import type { EchartsUIType } from '@vben/plugins/echarts';

import type { MerchantDashboard } from '#/api';

import { computed, nextTick, onMounted, ref } from 'vue';

import { useAccess } from '@vben/access';
import { EchartsUI, useEcharts } from '@vben/plugins/echarts';

import { getMerchantDashboard } from '#/api';
import { formatDate, formatFen } from '#/views/portal/format';

const { hasAccessByCodes } = useAccess();
const canReadStatistics = computed(() =>
  hasAccessByCodes(['merchant:statistics:read']),
);
const dashboard = ref<MerchantDashboard>();
const dashboardError = ref('');
const loading = ref(false);
const trendChartRef = ref<EchartsUIType>();
const { renderEcharts } = useEcharts(trendChartRef);

function formatRate(value: null | number | undefined) {
  return value === null || value === undefined
    ? '-'
    : `${(value * 100).toFixed(2)}%`;
}

function successRateColor(
  level:
    | 'critical'
    | 'good'
    | 'high'
    | 'low'
    | 'no_data'
    | 'normal'
    | undefined,
) {
  return {
    critical: '#f56c6c',
    low: '#fa8c16',
    normal: '#1677ff',
    good: '#52c41a',
    high: '#237804',
    no_data: '#d9d9d9',
    undefined: '#d9d9d9',
  }[
    String(level) as
      | 'critical'
      | 'good'
      | 'high'
      | 'low'
      | 'no_data'
      | 'normal'
      | 'undefined'
  ];
}

function successRateLabel(
  level:
    | 'critical'
    | 'good'
    | 'high'
    | 'low'
    | 'no_data'
    | 'normal'
    | undefined,
) {
  return {
    critical: '成功率较低',
    low: '成功率偏低',
    normal: '成功率正常',
    good: '成功率较好',
    high: '成功率较高',
    no_data: '暂无数据',
    undefined: '暂无数据',
  }[
    String(level) as
      | 'critical'
      | 'good'
      | 'high'
      | 'low'
      | 'no_data'
      | 'normal'
      | 'undefined'
  ];
}

async function renderTrendChart() {
  const trend = dashboard.value?.incomeTrend;
  if (!trend) return;

  await renderEcharts({
    grid: { bottom: 24, containLabel: true, left: 8, right: 16, top: 16 },
    tooltip: {
      trigger: 'axis',
      formatter: (params: unknown) => {
        const point = Array.isArray(params) ? params[0] : params;
        const index =
          typeof point === 'object' &&
          point !== null &&
          'dataIndex' in point &&
          typeof point.dataIndex === 'number'
            ? point.dataIndex
            : -1;
        const item = trend[index];
        return item
          ? `日期: ${item.businessDate}<br/>收入: ${formatFen(item.merchantSettlementFen)}<br/>订单: ${item.orderCount}`
          : '';
      },
    },
    xAxis: {
      axisLabel: { color: '#a3a6ad' },
      axisTick: { show: false },
      data: trend.map((item) => item.businessDate.slice(5)),
      type: 'category',
    },
    yAxis: {
      axisLabel: {
        color: '#a3a6ad',
        formatter: (value: number) => `¥${value}`,
      },
      splitLine: { lineStyle: { color: '#26272f' } },
      type: 'value',
    },
    series: [
      {
        barMaxWidth: 24,
        data: trend.map((item) => item.merchantSettlementFen / 100),
        itemStyle: { borderRadius: [2, 2, 0, 0], color: '#5d87ff' },
        name: '收入',
        type: 'bar',
      },
    ],
  });
}

async function refresh() {
  if (!canReadStatistics.value) return;
  loading.value = true;
  dashboardError.value = '';
  try {
    dashboard.value = await getMerchantDashboard();
  } catch {
    dashboardError.value =
      '仪表盘实时数据暂时无法读取；不会显示缓存或演示金额。';
  } finally {
    loading.value = false;
  }
  if (!dashboard.value) return;
  void nextTick()
    .then(renderTrendChart)
    .catch(() => undefined);
}

onMounted(refresh);
</script>

<template>
  <main class="merchant-payin-page merchant-dashboard-page">
    <div v-if="!canReadStatistics" class="merchant-payin-page__heading">
      <a-alert
        show-icon
        type="warning"
        message="当前账号未获统计查看权限"
        description="未授权时不会请求统计接口，也不会以 0 填充真实数据。"
      />
    </div>
    <template v-else>
      <a-alert
        v-if="dashboardError"
        class="mb-4"
        show-icon
        type="error"
        :message="dashboardError"
      >
        <template #action>
          <a-button size="small" @click="refresh">重新读取</a-button>
        </template>
      </a-alert>
      <div class="merchant-payin-page__heading">
        <div>
          <h1>仪表板</h1>
          <p>实时查看商户收款业务数据</p>
        </div>
        <a-button
          aria-label="刷新数据"
          title="刷新数据"
          type="text"
          :loading="loading"
          @click="refresh"
        >
          ↻
        </a-button>
      </div>

      <section class="dashboard-overview-grid">
        <a-card
          :bordered="false"
          class="dashboard-overview-card dashboard-overview-card--income"
          :loading="loading"
        >
          <a-statistic
            title="今日收入"
            :value="formatFen(dashboard?.today.merchantSettlementFen ?? 0)"
          />
        </a-card>
        <a-card
          :bordered="false"
          class="dashboard-overview-card dashboard-overview-card--orders"
          :loading="loading"
        >
          <a-statistic
            title="今日订单"
            :value="dashboard?.today.orderCount ?? 0"
            suffix="笔"
          />
        </a-card>
        <a-card
          :bordered="false"
          class="dashboard-overview-card dashboard-overview-card--success" :class="[
            `dashboard-overview-card--rate-${dashboard?.today.successRateLevel ?? 'no_data'}`,
          ]"
          :loading="loading"
        >
          <a-statistic
            title="成功率"
            :value="formatRate(dashboard?.today.successRate)"
          /><a-tag
            v-if="dashboard?.today.successRateLevel !== 'no_data'"
            :color="successRateColor(dashboard?.today.successRateLevel)"
          >
            {{ successRateLabel(dashboard?.today.successRateLevel) }}
          </a-tag>
        </a-card>
        <a-card
          :bordered="false"
          class="dashboard-overview-card dashboard-overview-card--balance"
          :loading="loading"
        >
          <a-statistic
            title="余额"
            :value="formatFen(dashboard?.availableBalanceFen ?? 0)"
          />
        </a-card>
      </section>

      <section class="dashboard-business-grid">
        <a-card :bordered="false" title="今日收入" :loading="loading">
          <a-statistic
            title="今日实收金额"
            :value="formatFen(dashboard?.today.merchantSettlementFen ?? 0)"
          />
          <div class="dashboard-sub-stat-grid">
            <div>
              <span>今日订单</span><strong>{{ dashboard?.today.orderCount ?? 0 }}</strong>
            </div>
            <div>
              <span>成功订单</span><strong>{{ dashboard?.today.paidOrderCount ?? 0 }}</strong>
            </div>
          </div>
        </a-card>

        <a-card :bordered="false" title="账户" :loading="loading">
          <div class="dashboard-three-stat-grid">
            <div><span>总预付</span><strong>—</strong></div>
            <div><span>剩余预付</span><strong>—</strong></div>
            <div>
              <span>余额</span><strong>{{
                formatFen(dashboard?.availableBalanceFen ?? 0)
              }}</strong>
            </div>
          </div>
          <p class="merchant-muted dashboard-card-note">
            当前 API 未提供预付字段，页面保留原站位置但不填充推测值。
          </p>
          <EchartsUI ref="trendChartRef" height="180px" />
        </a-card>

        <a-card :bordered="false" title="订单" :loading="loading">
          <div class="dashboard-three-stat-grid">
            <div>
              <span>今日订单</span><strong>{{ dashboard?.today.orderCount ?? 0 }}</strong>
            </div>
            <div>
              <span>成功订单</span><strong>{{ dashboard?.today.paidOrderCount ?? 0 }}</strong>
            </div>
            <div>
              <span>待付订单</span><strong>{{ dashboard?.today.unpaidOrderCount ?? 0 }}</strong>
            </div>
          </div>
          <div class="dashboard-rate-block">
            <div>
              <span>成功率</span><strong>{{ formatRate(dashboard?.today.successRate) }}</strong>
            </div>
            <a-tag
              v-if="dashboard?.today.successRateLevel !== 'no_data'"
              :color="successRateColor(dashboard?.today.successRateLevel)"
            >
              {{ successRateLabel(dashboard?.today.successRateLevel) }}
            </a-tag>
            <a-progress
              :percent="(dashboard?.today.successRate ?? 0) * 100"
              :show-info="false"
              :stroke-color="
                successRateColor(dashboard?.today.successRateLevel)
              "
            />
          </div>
        </a-card>
      </section>

      <a-card :bordered="false" class="dashboard-login-card" title="登录信息">
        <a-descriptions :column="3" size="small">
          <a-descriptions-item label="上次登录 IP">
            暂无会话数据
          </a-descriptions-item>
          <a-descriptions-item label="登录地点">
            暂无会话数据
          </a-descriptions-item>
          <a-descriptions-item label="登录时间">
            暂无会话数据
          </a-descriptions-item>
        </a-descriptions>
      </a-card>
      <p v-if="dashboard" class="merchant-muted dashboard-data-scope">
        截至 {{ formatDate(dashboard.asOf) }} · 数据范围：仅实时库 · 时区：{{
          dashboard.timezone
        }}
      </p>
    </template>
  </main>
</template>

<style scoped>
.dashboard-overview-grid,
.dashboard-business-grid {
  display: grid;
  gap: 16px;
}

.dashboard-overview-grid {
  grid-template-columns: repeat(4, minmax(0, 1fr));
  margin-bottom: 16px;
}

.dashboard-business-grid {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.dashboard-overview-card {
  min-height: 116px;
  border-radius: 12px !important;
}

.dashboard-overview-card--income {
  background: #090d19 !important;
  border-color: #1b284c !important;
}

.dashboard-overview-card--orders {
  background: #142825 !important;
  border-color: #145146 !important;
}

.dashboard-overview-card--success {
  background: #2b2315 !important;
  border-color: #5b4217 !important;
}

.dashboard-overview-card--rate-good {
  background: #122817 !important;
  border-color: #2f7d32 !important;
}

.dashboard-overview-card--rate-high {
  background: #102312 !important;
  border-color: #237804 !important;
}

.dashboard-overview-card--balance {
  background: #202121 !important;
  border-color: #393a3c !important;
}

.dashboard-sub-stat-grid,
.dashboard-three-stat-grid {
  display: grid;
  gap: 10px;
  margin-top: 20px;
}

.dashboard-sub-stat-grid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.dashboard-three-stat-grid {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.dashboard-sub-stat-grid > div,
.dashboard-three-stat-grid > div {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 66px;
  padding: 12px;
  background: #070707;
  border: 1px solid #26272f;
  border-radius: 8px;
}

.dashboard-sub-stat-grid span,
.dashboard-three-stat-grid span,
.dashboard-rate-block span {
  font-size: 13px;
  color: #a3a6ad;
}

.dashboard-sub-stat-grid strong,
.dashboard-three-stat-grid strong,
.dashboard-rate-block strong {
  font-size: 18px;
  font-weight: 600;
  color: #e5eaf3;
}

.dashboard-card-note,
.dashboard-data-scope {
  font-size: 12px;
}

.dashboard-rate-block {
  margin-top: 28px;
}

.dashboard-rate-block > div {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.dashboard-login-card {
  margin-top: 16px;
}

.dashboard-data-scope {
  margin: 12px 0 0;
}

@media (max-width: 1100px) {
  .dashboard-overview-grid,
  .dashboard-business-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 720px) {
  .dashboard-overview-grid,
  .dashboard-business-grid {
    grid-template-columns: 1fr;
  }
}
</style>
