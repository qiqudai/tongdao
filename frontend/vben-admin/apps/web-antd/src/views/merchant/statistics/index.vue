<script lang="ts" setup>
import type { Dayjs } from 'dayjs';

import type {
  MerchantChannelDaily,
  MerchantChannelSuccess,
  MerchantDailyStatementResponse,
} from '#/api';

import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';

import { useAccess } from '@vben/access';

import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';

import {
  listMerchantChannelDaily,
  listMerchantChannelSuccess,
  listMerchantDailyStatements,
} from '#/api';
import { formatFen } from '#/views/portal/format';

import MerchantTableToolbar from '../components/merchant-table-toolbar.vue';

dayjs.extend(utc);
dayjs.extend(timezone);

type StatisticPage = 'channel-daily' | 'channel-success' | 'daily-statement';
type StatisticQuickRange =
  | 'currentMonth'
  | 'currentWeek'
  | 'dayBeforeYesterday'
  | 'last3Days'
  | 'last7Days'
  | 'lastMonth'
  | 'today'
  | 'yesterday';

const route = useRoute();
const { hasAccessByCodes } = useAccess();
const canReadStatistics = computed(() =>
  hasAccessByCodes(['merchant:statistics:read']),
);
const pageType = computed<StatisticPage>(() => {
  if (route.path.endsWith('/daily-statement')) return 'daily-statement';
  if (
    route.path.endsWith('/passageway-daily-stats') ||
    route.path.endsWith('/channel-daily')
  )
    return 'channel-daily';
  return 'channel-success';
});
const loading = ref(false);
const channelSuccess = ref<MerchantChannelSuccess>();
const dailyStatements = ref<MerchantDailyStatementResponse>();
const channelDaily = ref<MerchantChannelDaily>();
const dailyPage = ref(1);
const dailyPageSize = ref(10);
const filtersCollapsed = ref(false);
const nowShanghai = () => dayjs().tz('Asia/Shanghai');
const form = reactive<{
  channelCode: string;
  quickRange: StatisticQuickRange;
  range: [Dayjs, Dayjs];
}>({
  channelCode: '',
  quickRange: 'today',
  range: [nowShanghai().startOf('day'), nowShanghai()],
});

const quickRangeOptions = [
  { label: '请选择', value: 'today' },
  { label: '今天', value: 'today' },
  { label: '昨天', value: 'yesterday' },
  { label: '前天', value: 'dayBeforeYesterday' },
  { label: '近三天', value: 'last3Days' },
  { label: '近七天', value: 'last7Days' },
  { label: '本周', value: 'currentWeek' },
  { label: '本月', value: 'currentMonth' },
  { label: '上个月', value: 'lastMonth' },
];
const channelOptions = computed(() =>
  (channelSuccess.value?.items ?? []).map((item) => ({
    label: `[${item.channelCode}] ${item.channelName}`,
    value: item.channelCode,
  })),
);
const channelSuccessColumns = [
  { key: 'channelInfo', title: '通道信息', width: 359 },
  { key: 'orderCount', title: '总订单', width: 178, align: 'center' },
  { key: 'paidOrderCount', title: '成功订单', width: 178, align: 'center' },
  { key: 'successRate', title: '成功率', width: 326 },
  { key: 'amountPerformance', title: '金额表现', width: 326, align: 'center' },
];
const statementColumns = [
  { dataIndex: 'businessDate', title: '日期', width: 157 },
  { dataIndex: 'orderCount', title: '总订单数', width: 150, align: 'center' },
  {
    dataIndex: 'paidOrderCount',
    title: '成功订单数',
    width: 150,
    align: 'center',
  },
  {
    dataIndex: 'unpaidOrderCount',
    title: '未支付订单数',
    width: 150,
    align: 'center',
  },
  { key: 'requestedAmount', title: '总金额', width: 150, align: 'right' },
  { key: 'paidAmount', title: '成功金额', width: 150, align: 'right' },
  { key: 'unpaidAmount', title: '未支付金额', width: 150, align: 'right' },
  { key: 'fee', title: '手续费', width: 150, align: 'right' },
  { key: 'successRate', title: '成功率', width: 150, align: 'center' },
];
const channelDailyColumns = [
  { dataIndex: 'channelName', title: '通道名称', width: 185, align: 'center' },
  { dataIndex: 'channelCode', title: '通道编码', width: 153 },
  { dataIndex: 'orderCount', title: '总订单数', width: 122, align: 'center' },
  {
    dataIndex: 'paidOrderCount',
    title: '成功订单数',
    width: 122,
    align: 'center',
  },
  { key: 'successRate', title: '成功率', width: 163, align: 'center' },
  { key: 'requestedAmount', title: '订单总金额', width: 153, align: 'right' },
  { key: 'paidAmount', title: '成功总金额', width: 153, align: 'right' },
  { key: 'fee', title: '商户手续费', width: 153, align: 'right' },
  { key: 'income', title: '商户总收入', width: 153, align: 'right' },
];

const channelDailyRows = computed(() => {
  const response = channelDaily.value;
  if (!response) return [];
  return [
    ...response.items,
    {
      ...response.summary,
      channelCode: '-',
      channelName: '合计',
      failedOrderCount: response.summary.unpaidOrderCount,
    },
  ];
});

function formatRate(value: null | number | undefined) {
  return value === null || value === undefined
    ? '-'
    : `${(value * 100).toFixed(2)}%`;
}

function successRateLabel(
  level: 'critical' | 'good' | 'high' | 'low' | 'no_data' | 'normal',
) {
  return {
    critical: '成功率较低',
    low: '成功率偏低',
    normal: '成功率正常',
    good: '成功率较好',
    high: '成功率较高',
    no_data: '暂无数据',
  }[level];
}

function successRateColor(
  level: 'critical' | 'good' | 'high' | 'low' | 'no_data' | 'normal',
) {
  return {
    critical: '#f56c6c',
    low: '#fa8c16',
    normal: '#1677ff',
    good: '#52c41a',
    high: '#237804',
    no_data: '#d9d9d9',
  }[level];
}

function successRateTagColor(
  level: 'critical' | 'good' | 'high' | 'low' | 'no_data' | 'normal',
) {
  return {
    critical: 'error',
    low: 'warning',
    normal: 'processing',
    good: 'success',
    high: '#237804',
    no_data: 'default',
  }[level];
}

function applyQuickRange(value: StatisticQuickRange) {
  const now = nowShanghai();
  form.quickRange = value;
  if (value === 'today') form.range = [now.startOf('day'), now];
  else if (value === 'yesterday')
    form.range = [now.subtract(1, 'day').startOf('day'), now.startOf('day')];
  else if (value === 'dayBeforeYesterday')
    form.range = [
      now.subtract(2, 'day').startOf('day'),
      now.subtract(1, 'day').startOf('day'),
    ];
  else if (value === 'last3Days' || value === 'last7Days')
    form.range = [
      now.subtract(value === 'last3Days' ? 2 : 6, 'day').startOf('day'),
      now,
    ];
  else if (value === 'currentWeek')
    form.range = [now.subtract((now.day() + 6) % 7, 'day').startOf('day'), now];
  else if (value === 'currentMonth') form.range = [now.startOf('month'), now];
  else
    form.range = [
      now.subtract(1, 'month').startOf('month'),
      now.startOf('month'),
    ];
}

function statisticInput() {
  return {
    createdFrom: form.range[0].toISOString(),
    createdTo: form.range[1].toISOString(),
  };
}

async function refresh() {
  if (!canReadStatistics.value) return;
  loading.value = true;
  try {
    const input = statisticInput();
    if (pageType.value === 'channel-success') {
      channelSuccess.value = await listMerchantChannelSuccess(input);
    } else if (pageType.value === 'daily-statement') {
      dailyStatements.value = await listMerchantDailyStatements({
        ...input,
        page: dailyPage.value,
        pageSize: dailyPageSize.value,
      });
    } else {
      const [successResponse, dailyResponse] = await Promise.all([
        listMerchantChannelSuccess(input),
        listMerchantChannelDaily({
          ...input,
          channelCode: form.channelCode || undefined,
        }),
      ]);
      channelSuccess.value = successResponse;
      channelDaily.value = dailyResponse;
    }
  } finally {
    loading.value = false;
  }
}

function reset() {
  form.channelCode = '';
  form.quickRange = 'today';
  dailyPage.value = 1;
  applyQuickRange('today');
  void refresh();
}

function changeDailyPage(pagination: { current?: number; pageSize?: number }) {
  dailyPage.value = pagination.current ?? 1;
  dailyPageSize.value = pagination.pageSize ?? 10;
  void refresh();
}

watch(
  () => route.path,
  () => void refresh(),
);
onMounted(refresh);
</script>

<template>
  <main class="merchant-payin-page merchant-statistics-page">
    <div class="merchant-payin-page__heading">
      <div>
        <h1>
          {{
            pageType === 'channel-success'
              ? '通道成功率分析'
              : pageType === 'daily-statement'
                ? '商户对账单'
                : '通道简报'
          }}
        </h1>
        <p>
          {{
            pageType === 'channel-success'
              ? '查看各支付通道的订单成功情况'
              : pageType === 'daily-statement'
                ? '查看商户每日对账数据'
                : '查看各支付通道的日统计数据'
          }}
        </p>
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
    <a-alert
      v-if="!canReadStatistics"
      show-icon
      type="warning"
      message="当前账号未获统计查看权限"
      description="未授权时不会请求统计接口，也不会以 0 填充真实数据。"
    />
    <template v-else>
      <section class="merchant-payin-filter">
        <a-form layout="inline" @submit.prevent="refresh">
          <template v-if="pageType !== 'daily-statement'">
            <a-form-item label="时间范围">
              <a-select
                v-model:value="form.quickRange"
                class="statistics-range"
                :options="quickRangeOptions"
                @change="applyQuickRange"
              />
            </a-form-item>
          </template>
          <a-form-item label="开始时间">
            <a-date-picker
              v-model:value="form.range[0]"
              class="statistics-date"
              placeholder="请选择开始时间"
              format="YYYY-MM-DD HH:mm:ss"
              show-time
            />
          </a-form-item>
          <a-form-item label="结束时间">
            <a-date-picker
              v-model:value="form.range[1]"
              class="statistics-date"
              placeholder="请选择结束时间"
              format="YYYY-MM-DD HH:mm:ss"
              show-time
            />
          </a-form-item>
          <a-form-item v-if="pageType === 'channel-daily'" label="通道">
            <a-select
              v-model:value="form.channelCode"
              allow-clear
              class="statistics-channel"
              placeholder="请选择通道"
              :options="channelOptions"
            />
          </a-form-item>
          <a-form-item>
            <a-space>
              <a-button @click="reset">重置</a-button><a-button html-type="submit" type="primary"> 查询 </a-button>
            </a-space>
          </a-form-item>
          <a-form-item v-if="pageType === 'channel-daily'">
            <a-button type="link" @click="filtersCollapsed = !filtersCollapsed">
              {{ filtersCollapsed ? '展开' : '收起' }}
            </a-button>
          </a-form-item>
        </a-form>
      </section>

      <template v-if="pageType === 'channel-success'">
        <section class="statistics-summary-grid">
          <a-card size="small" title="总通道数" :loading="loading">
            <a-statistic :value="channelSuccess?.items.length ?? 0" /><span
              class="merchant-muted"
              >当前参与统计通道</span>
          </a-card>
          <a-card size="small" title="总订单数" :loading="loading">
            <a-statistic
              :value="channelSuccess?.summary.orderCount ?? 0"
            /><span class="merchant-muted">总金额：{{
                formatFen(channelSuccess?.summary.requestedAmountFen ?? 0)
              }}</span>
          </a-card>
          <a-card size="small" title="成功订单数" :loading="loading">
            <a-statistic
              :value="channelSuccess?.summary.paidOrderCount ?? 0"
            /><span class="merchant-muted">成功金额：{{
                formatFen(channelSuccess?.summary.paidAmountFen ?? 0)
              }}</span>
          </a-card>
          <a-card size="small" title="整体成功率" :loading="loading">
            <a-statistic
              :value="formatRate(channelSuccess?.summary.successRate)"
            /><a-tag
              v-if="channelSuccess?.summary.successRateLevel !== 'no_data'"
              :color="
                successRateTagColor(
                  channelSuccess?.summary.successRateLevel ?? 'no_data',
                )
              "
            >
              {{
                successRateLabel(
                  channelSuccess?.summary.successRateLevel ?? 'no_data',
                )
              }}
            </a-tag>
          </a-card>
        </section>
        <MerchantTableToolbar
          height-limited
          :loading="loading"
          :reload="refresh"
        >
          <template #default="{ bordered, tableClass, tableSize }">
            <a-table
              :bordered="bordered"
              :class="tableClass"
              :columns="channelSuccessColumns"
              :data-source="channelSuccess?.items ?? []"
              :loading="loading"
              :pagination="false"
              row-key="channelCode"
              :scroll="{ x: 1367 }"
              :size="tableSize"
            >
              <template #bodyCell="{ column, record }">
                <template v-if="column.key === 'channelInfo'">
                  <strong>{{ record.channelName }}</strong>
                  <div class="merchant-muted">
                    失败 {{ record.failedOrderCount }} / 手续费
                    {{ formatFen(record.merchantFeeFen) }}
                  </div>
                </template>
                <template v-else-if="column.key === 'orderCount'">
                  <strong>{{ record.orderCount }}</strong>
                  <div class="merchant-muted">
                    {{ formatFen(record.requestedAmountFen) }}
                  </div>
                </template>
                <template v-else-if="column.key === 'paidOrderCount'">
                  <strong>{{ record.paidOrderCount }}</strong>
                  <div class="merchant-muted">
                    {{ formatFen(record.paidAmountFen) }}
                  </div>
                </template>
                <template v-else-if="column.key === 'successRate'">
                  <span
                    :class="`statistics-rate--${record.successRateLevel}`"
                    >{{ formatRate(record.successRate) }}</span><a-tag
                    v-if="record.successRateLevel !== 'no_data'"
                    :color="successRateTagColor(record.successRateLevel)"
                  >
                    {{ successRateLabel(record.successRateLevel) }}
</a-tag><a-progress
                    class="merchant-danger-progress"
                    :percent="(record.successRate ?? 0) * 100"
                    :show-info="false"
                    :stroke-color="successRateColor(record.successRateLevel)"
                  />
                </template>
                <template v-else-if="column.key === 'amountPerformance'">
                  成功金额 {{ formatFen(record.paidAmountFen) }}<br />商户收入
                  {{ formatFen(record.merchantSettlementFen) }}
                </template>
              </template>
            </a-table>
          </template>
        </MerchantTableToolbar>
      </template>

      <template v-else-if="pageType === 'daily-statement'">
        <MerchantTableToolbar
          height-limited
          :loading="loading"
          :reload="refresh"
        >
          <template #default="{ bordered, tableClass, tableSize }">
            <a-table
              :bordered="bordered"
              :class="tableClass"
              :columns="statementColumns"
              :data-source="dailyStatements?.items ?? []"
              :loading="loading"
              :pagination="{
                current: dailyStatements?.pagination.page ?? dailyPage,
                pageSize: dailyStatements?.pagination.pageSize ?? dailyPageSize,
                total: dailyStatements?.pagination.total ?? 0,
                showSizeChanger: true,
                pageSizeOptions: ['10', '20', '30', '50', '100', '200'],
              }"
              row-key="businessDate"
              :scroll="{ x: 1357 }"
              :size="tableSize"
              @change="changeDailyPage"
            >
              <template #bodyCell="{ column, record }">
                <template v-if="column.key === 'requestedAmount'">
                  {{ formatFen(record.requestedAmountFen) }}
</template><template v-else-if="column.key === 'paidAmount'">
                  {{ formatFen(record.paidAmountFen) }}
</template><template v-else-if="column.key === 'unpaidAmount'">
                  {{ formatFen(record.unpaidAmountFen) }}
</template><template v-else-if="column.key === 'fee'">
                  {{ formatFen(record.merchantFeeFen) }}
</template><template v-else-if="column.key === 'successRate'">
                  <span :class="`statistics-rate--${record.successRateLevel}`">
                    {{ formatRate(record.successRate) }}
                  </span>
                  <a-tag
                    v-if="record.successRateLevel !== 'no_data'"
                    :color="successRateTagColor(record.successRateLevel)"
                  >
                    {{ successRateLabel(record.successRateLevel) }}
                  </a-tag>
                </template>
              </template>
            </a-table>
          </template>
        </MerchantTableToolbar>
      </template>

      <template v-else>
        <MerchantTableToolbar
          height-limited
          :loading="loading"
          :reload="refresh"
        >
          <template #default="{ bordered, tableClass, tableSize }">
            <a-table
              :bordered="bordered"
              :class="tableClass"
              :columns="channelDailyColumns"
              :data-source="channelDailyRows"
              :loading="loading"
              :pagination="false"
              row-key="channelCode"
              :scroll="{ x: 1354 }"
              :size="tableSize"
            >
              <template #bodyCell="{ column, record }">
                <template v-if="column.key === 'successRate'">
                  <span
                    :class="`statistics-rate--${record.successRateLevel}`"
                    >{{ formatRate(record.successRate) }}</span><a-progress
                    :percent="(record.successRate ?? 0) * 100"
                    :show-info="false"
                    :stroke-color="successRateColor(record.successRateLevel)"
                  />
</template><template v-else-if="column.key === 'requestedAmount'">
                  {{ formatFen(record.requestedAmountFen) }}
</template><template v-else-if="column.key === 'paidAmount'">
                  {{ formatFen(record.paidAmountFen) }}
</template><template v-else-if="column.key === 'fee'">
                  {{ formatFen(record.merchantFeeFen) }}
</template><template v-else-if="column.key === 'income'">
                  {{ formatFen(record.merchantSettlementFen) }}
                </template>
              </template>
            </a-table>
          </template>
        </MerchantTableToolbar>
      </template>
    </template>
  </main>
</template>

<style scoped>
.statistics-summary-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 16px;
  margin-bottom: 16px;
}

.statistics-summary-grid .ant-card {
  min-height: 124px;
}

.statistics-summary-grid .merchant-muted {
  display: block;
  margin-top: 8px;
  font-size: 12px;
}

.statistics-date {
  width: 163px;
}

.statistics-range {
  width: 163px;
}

.statistics-channel {
  width: 163px;
}

.statistics-rate--critical {
  color: #f56c6c;
}

.statistics-rate--low {
  color: #fa8c16;
}

.statistics-rate--normal {
  color: #1677ff;
}

.statistics-rate--good {
  color: #52c41a;
}

.statistics-rate--high {
  color: #237804;
}

.statistics-page :deep(.ant-progress) {
  width: 90%;
}

@media (max-width: 1100px) {
  .statistics-summary-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 720px) {
  .statistics-summary-grid {
    grid-template-columns: 1fr;
  }
}
</style>
