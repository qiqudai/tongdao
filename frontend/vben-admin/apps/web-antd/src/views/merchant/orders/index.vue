<script lang="ts" setup>
import type {
  MerchantExportTask,
  MerchantOrder,
  MerchantOrderDetail,
} from '#/api';

import { onMounted, reactive, ref } from 'vue';

import { message } from 'ant-design-vue';
import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';

import {
  cancelMerchantExport,
  createMerchantOrderExport,
  downloadMerchantExport,
  getMerchantOrder,
  listMerchantExports,
  listMerchantOrders,
  listMerchantProducts,
} from '#/api';
import { formatDate, formatFen, formatStatus } from '#/views/portal/format';

import MerchantTableToolbar from '../components/merchant-table-toolbar.vue';

dayjs.extend(utc);
dayjs.extend(timezone);

type MerchantOrderDetailWithPaymentTiming = MerchantOrderDetail & {
  paidAt: null | string;
  paymentDurationSeconds: null | number;
};
type QuickRange =
  | 'currentMonth'
  | 'currentWeek'
  | 'custom'
  | 'last1Hour'
  | 'last1Minute'
  | 'last3Days'
  | 'last5Minutes'
  | 'last7Days'
  | 'last15Minutes'
  | 'last30Minutes'
  | 'lastMonth'
  | 'today'
  | 'yesterday';

const detail = ref<MerchantOrderDetailWithPaymentTiming>();
const detailOpen = ref(false);
const exportLoading = ref(false);
const exportOpen = ref(false);
const exportTasks = ref<MerchantExportTask[]>([]);
const filtersCollapsed = ref(false);
const loading = ref(false);
const orders = ref<MerchantOrder[]>([]);
const productOptions = ref<{ label: string; value: string }[]>([]);
const page = ref(1);
const pageSize = ref(20);
const total = ref(0);
const initialRange = quickRangeBounds('today');
const filters = reactive({
  appId: '',
  createdFrom: initialRange[0],
  createdTo: initialRange[1],
  notificationStatus: '',
  crossDayNotification: '' as '' | 'false' | 'true',
  orderNo: '',
  orderSource: '' as '' | 'api' | 'manual_test' | 'test',
  orderStatus: '',
  repairStatus: '' as
    | ''
    | 'applied'
    | 'approved'
    | 'none'
    | 'rejected'
    | 'requested',
  paidFrom: '',
  paidTo: '',
  productCode: '',
  channelCode: '',
  quickRange: 'today' as QuickRange,
});
const orderSourceOptions = [
  { label: 'API', value: 'api' },
  { label: '手动测试', value: 'manual_test' },
  { label: '测试', value: 'test' },
];
const crossDayNotificationOptions = [
  { label: '是', value: 'true' },
  { label: '否', value: 'false' },
];
const quickRangeOptions = [
  { label: '请选择', value: 'custom' },
  { label: '1分钟', value: 'last1Minute' },
  { label: '5分钟', value: 'last5Minutes' },
  { label: '15分钟', value: 'last15Minutes' },
  { label: '30分钟', value: 'last30Minutes' },
  { label: '1小时', value: 'last1Hour' },
  { label: '今天', value: 'today' },
  { label: '昨天', value: 'yesterday' },
  { label: '近三天', value: 'last3Days' },
  { label: '近七天', value: 'last7Days' },
  { label: '本周（周一至今）', value: 'currentWeek' },
  { label: '本月', value: 'currentMonth' },
  { label: '上月', value: 'lastMonth' },
  { label: '自定义', value: 'custom' },
];
const columns = [
  { dataIndex: 'merchantOrderNo', title: '商户订单号', width: 180 },
  { dataIndex: 'platformOrderId', title: '系统订单号', width: 180 },
  { key: 'channel', title: '支付通道', width: 180, align: 'center' },
  { key: 'amount', title: '订单金额', width: 110, align: 'right' },
  { key: 'status', title: '订单状态', width: 140, align: 'center' },
  { key: 'notification', title: '回调状态', width: 140, align: 'center' },
  { key: 'rate', title: '费率', width: 90, align: 'right' },
  { key: 'fee', title: '手续费', width: 100, align: 'right' },
  { key: 'createdAt', title: '创建时间', width: 160 },
  { key: 'paidAt', title: '支付时间', width: 160 },
  { key: 'paymentDuration', title: '支付耗时', width: 100 },
];

function columnsFor(fixedActionColumn: boolean) {
  return columns.map((column) =>
    column.key === 'actions' && !fixedActionColumn
      ? { ...column, fixed: undefined }
      : column,
  );
}

function formatDuration(seconds: null | number) {
  if (seconds === null) return '-';
  const sign = seconds < 0 ? '-' : '';
  const absolute = Math.abs(seconds);
  return `${sign}${Math.floor(absolute / 60)}分${absolute % 60}秒`;
}

function formatRate(rateBps: number) {
  return `${(rateBps / 100).toFixed(2)}%`;
}

function formatRepairStatus(status: string) {
  return (
    (
      {
        applied: '已完成',
        approved: '已通过',
        none: '未补单',
        rejected: '已拒绝',
        requested: '申请中',
      } as Record<string, string>
    )[status] ?? status
  );
}

function channelMark(order: MerchantOrder) {
  const channel = `${order.channelCode ?? ''} ${order.channelName ?? ''}`;
  if (channel.includes('微信') || channel.includes('778')) return '微';
  if (channel.includes('银联') || channel.includes('779')) return '银';
  return '支';
}

function quickRangeBounds(
  value: Exclude<QuickRange, 'custom'>,
): [string, string] {
  const now = dayjs().tz('Asia/Shanghai');
  if (value === 'last1Minute')
    return [now.subtract(1, 'minute').toISOString(), now.toISOString()];
  if (value === 'last5Minutes')
    return [now.subtract(5, 'minute').toISOString(), now.toISOString()];
  if (value === 'last15Minutes')
    return [now.subtract(15, 'minute').toISOString(), now.toISOString()];
  if (value === 'last30Minutes')
    return [now.subtract(30, 'minute').toISOString(), now.toISOString()];
  if (value === 'last1Hour')
    return [now.subtract(1, 'hour').toISOString(), now.toISOString()];
  if (value === 'today')
    return [now.startOf('day').toISOString(), now.toISOString()];
  if (value === 'yesterday')
    return [
      now.subtract(1, 'day').startOf('day').toISOString(),
      now.startOf('day').toISOString(),
    ];
  if (value === 'last3Days')
    return [
      now.subtract(2, 'day').startOf('day').toISOString(),
      now.toISOString(),
    ];
  if (value === 'last7Days')
    return [
      now.subtract(6, 'day').startOf('day').toISOString(),
      now.toISOString(),
    ];
  if (value === 'currentWeek') {
    const monday = now.startOf('day').subtract((now.day() + 6) % 7, 'day');
    return [monday.toISOString(), now.toISOString()];
  }
  if (value === 'currentMonth')
    return [now.startOf('month').toISOString(), now.toISOString()];
  return [
    now.subtract(1, 'month').startOf('month').toISOString(),
    now.startOf('month').toISOString(),
  ];
}

function applyQuickRange(value: QuickRange) {
  filters.quickRange = value;
  if (value === 'custom') return;
  const [from, to] = quickRangeBounds(value);
  filters.createdFrom = from;
  filters.createdTo = to;
  filters.paidFrom = '';
  filters.paidTo = '';
}

async function refresh(resetPage = false) {
  if (resetPage) page.value = 1;
  loading.value = true;
  try {
    const response = await listMerchantOrders({
      appId: filters.appId || undefined,
      channelCode: filters.channelCode || undefined,
      createdFrom: filters.createdFrom || undefined,
      createdTo: filters.createdTo || undefined,
      isCrossDayNotification:
        filters.crossDayNotification === ''
          ? undefined
          : filters.crossDayNotification === 'true',
      notificationStatus: filters.notificationStatus || undefined,
      orderNo: filters.orderNo || undefined,
      orderSource: filters.orderSource || undefined,
      orderStatus: filters.orderStatus || undefined,
      repairStatus: filters.repairStatus || undefined,
      page: page.value,
      pageSize: pageSize.value,
      paidFrom: filters.paidFrom || undefined,
      paidTo: filters.paidTo || undefined,
      productCode: filters.productCode || undefined,
    });
    orders.value = response.items;
    total.value = response.pagination?.total ?? response.items.length;
  } finally {
    loading.value = false;
  }
}

async function refreshExports() {
  const response = await listMerchantExports();
  exportTasks.value = response.items.filter(
    (item) => item.exportType === 'orders',
  );
}

function saveCsv(blob: Blob, exportId: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `支付订单-${exportId}.csv`;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

async function createExport() {
  exportLoading.value = true;
  try {
    const task = await createMerchantOrderExport({
      appId: filters.appId || undefined,
      channelCode: filters.channelCode || undefined,
      createdFrom: filters.createdFrom || undefined,
      createdTo: filters.createdTo || undefined,
      isCrossDayNotification:
        filters.crossDayNotification === ''
          ? undefined
          : filters.crossDayNotification === 'true',
      notificationStatus: filters.notificationStatus as
        | 'delivered'
        | 'failed'
        | 'inflight'
        | 'pending'
        | 'stopped'
        | undefined,
      orderNo: filters.orderNo || undefined,
      orderSource: filters.orderSource || undefined,
      orderStatus: filters.orderStatus || undefined,
      repairStatus: filters.repairStatus || undefined,
      paidFrom: filters.paidFrom || undefined,
      paidTo: filters.paidTo || undefined,
      productCode: filters.productCode || undefined,
    });
    exportTasks.value = [
      task,
      ...exportTasks.value.filter((item) => item.exportId !== task.exportId),
    ];
    exportOpen.value = true;
    message.success('已创建异步导出任务，可在导出任务面板查看状态。');
  } finally {
    exportLoading.value = false;
  }
}

async function cancelExport(task: MerchantExportTask) {
  await cancelMerchantExport(task.exportId);
  await refreshExports();
}

async function downloadExport(task: MerchantExportTask) {
  const blob = await downloadMerchantExport(task.exportId);
  saveCsv(blob, task.exportId);
  await refreshExports();
}

function reset() {
  const range = quickRangeBounds('today');
  Object.assign(filters, {
    appId: '',
    createdFrom: range[0],
    createdTo: range[1],
    notificationStatus: '',
    crossDayNotification: '',
    orderNo: '',
    orderSource: '',
    orderStatus: '',
    repairStatus: '',
    paidFrom: '',
    paidTo: '',
    productCode: '',
    channelCode: '',
    quickRange: 'today',
  });
  void refresh(true);
}

function changePage(nextPage: number, nextPageSize: number) {
  page.value = nextPage;
  pageSize.value = nextPageSize;
  void refresh();
}

async function openDetail(order: MerchantOrder) {
  loading.value = true;
  try {
    detail.value = await getMerchantOrder(order.platformOrderId);
    detailOpen.value = true;
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  void refresh(true);
  void refreshExports();
  void listMerchantProducts().then((response) => {
    productOptions.value = response.items.map((item) => ({
      label: `[${item.productCode}] ${item.displayName}`,
      value: item.productCode,
    }));
  });
});
</script>

<template>
  <main class="merchant-payin-page merchant-orders-page">
    <div class="merchant-payin-page__heading">
      <div>
        <h1>订单管理</h1>
        <p>查询和跟踪商户支付订单</p>
      </div>
    </div>
    <section class="merchant-payin-filter">
      <a-form layout="inline" @submit.prevent="refresh(true)">
        <a-form-item label="商户/系统订单号">
          <a-input
            v-model:value="filters.orderNo"
            class="merchant-order-no-input"
          />
        </a-form-item>
        <a-form-item label="支付产品">
          <a-select
            v-model:value="filters.productCode"
            allow-clear
            class="merchant-order-select"
            :options="productOptions"
          />
        </a-form-item>
        <a-form-item label="订单状态">
          <a-select
            v-model:value="filters.orderStatus"
            allow-clear
            class="merchant-order-select"
            :options="[
              { label: '等待支付', value: 'awaiting_payment' },
              { label: '支付成功', value: 'paid' },
              { label: '支付失败', value: 'failed' },
              { label: '测试冲正', value: 'test_reversal', disabled: true },
              { label: '未出码', value: 'unknown' },
              { label: '超时关闭', value: 'expired' },
            ]"
          />
        </a-form-item>
        <a-form-item label="回调状态">
          <a-select
            v-model:value="filters.notificationStatus"
            allow-clear
            class="merchant-order-select"
            :options="[
              { label: '待回调', value: 'pending' },
              { label: '成功', value: 'delivered' },
              { label: '失败', value: 'failed' },
              { label: '超过重试', value: 'stopped' },
            ]"
          />
        </a-form-item>
        <a-form-item label="类型">
          <a-select
            v-model:value="filters.orderSource"
            allow-clear
            class="merchant-order-select"
            :options="orderSourceOptions"
          />
        </a-form-item>
        <a-form-item label="补单状态">
          <a-select
            v-model:value="filters.repairStatus"
            allow-clear
            class="merchant-order-select"
            placeholder="全部"
            :options="[
              { label: '未补单', value: 'none' },
              { label: '申请中', value: 'requested' },
              { label: '已通过', value: 'approved' },
              { label: '已拒绝', value: 'rejected' },
              { label: '已完成', value: 'applied' },
            ]"
          />
        </a-form-item>
        <a-form-item label="是否隔日回调">
          <a-select
            v-model:value="filters.crossDayNotification"
            allow-clear
            class="merchant-order-select"
            placeholder="全部"
            :options="crossDayNotificationOptions"
          />
        </a-form-item>
        <a-form-item label="时间范围">
          <a-select
            v-model:value="filters.quickRange"
            class="merchant-order-select"
            :options="quickRangeOptions"
            @change="applyQuickRange"
          />
        </a-form-item>
        <a-form-item label="创建开始时间">
          <a-date-picker
            v-model:value="filters.createdFrom"
            class="merchant-order-date"
            format="YYYY-MM-DD HH:mm:ss"
            show-time
            value-format="YYYY-MM-DDTHH:mm:ss.SSSZ"
          />
        </a-form-item>
        <a-form-item label="创建结束时间">
          <a-date-picker
            v-model:value="filters.createdTo"
            class="merchant-order-date"
            format="YYYY-MM-DD HH:mm:ss"
            show-time
            value-format="YYYY-MM-DDTHH:mm:ss.SSSZ"
          />
        </a-form-item>
        <div v-show="!filtersCollapsed" class="merchant-order-filter-advanced">
          <a-form-item label="支付开始时间">
            <a-date-picker
              v-model:value="filters.paidFrom"
              class="merchant-order-date"
              format="YYYY-MM-DD HH:mm:ss"
              show-time
              value-format="YYYY-MM-DDTHH:mm:ss.SSSZ"
            />
          </a-form-item>
          <a-form-item label="支付结束时间">
            <a-date-picker
              v-model:value="filters.paidTo"
              class="merchant-order-date"
              format="YYYY-MM-DD HH:mm:ss"
              show-time
              value-format="YYYY-MM-DDTHH:mm:ss.SSSZ"
            />
          </a-form-item>
          <a-form-item>
            <a-space>
              <a-button @click="reset">重置</a-button><a-button html-type="submit" type="primary"> 查询 </a-button>
            </a-space>
          </a-form-item>
        </div>
        <a-form-item class="merchant-order-filter-collapse">
          <a-button
            data-testid="merchant-order-filter-collapse"
            type="link"
            @click="filtersCollapsed = !filtersCollapsed"
          >
            {{ filtersCollapsed ? '展开' : '收起' }}
          </a-button>
        </a-form-item>
      </a-form>
    </section>
    <section class="merchant-payin-table-card">
      <a-button
        class="merchant-order-export"
        :loading="exportLoading"
        data-testid="merchant-order-export"
        type="primary"
        @click="createExport"
      >
        导出
      </a-button>
      <MerchantTableToolbar :loading="loading" :reload="refresh">
        <template
          #default="{ bordered, fixedActionColumn, tableClass, tableSize }"
        >
          <a-table
            :bordered="bordered"
            :class="tableClass"
            :columns="columnsFor(fixedActionColumn)"
            :data-source="orders"
            :loading="loading"
            :pagination="false"
            row-key="platformOrderId"
            :scroll="{ x: 1540 }"
            :size="tableSize"
          >
            <template #bodyCell="{ column, record }">
              <template v-if="column.key === 'createdAt'">
                {{ formatDate(record.createdAt) }}
              </template>
              <template v-else-if="column.key === 'paidAt'">
                {{ record.paidAt ? formatDate(record.paidAt) : '-' }}
              </template>
              <template v-else-if="column.key === 'paymentDuration'">
                {{ formatDuration(record.paymentDurationSeconds) }}
              </template>
              <template v-else-if="column.key === 'amount'">
                {{ formatFen(record.amountFen) }}
              </template>
              <template v-else-if="column.key === 'channel'">
                <span class="merchant-channel-mark">{{
                  channelMark(record)
                }}</span><span class="merchant-channel-product">{{
                  record.productCode
                }}</span><span>{{
                  record.channelName ?? record.channelCode ?? '-'
                }}</span>
              </template>
              <a-tag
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
              </a-tag>
              <a-tag
                v-else-if="column.key === 'notification'"
                :color="
                  record.notificationStatus === 'delivered'
                    ? 'green'
                    : record.notificationStatus === 'failed' ||
                        record.notificationStatus === 'stopped'
                      ? 'red'
                      : 'default'
                "
              >
                {{ formatStatus(record.notificationStatus) }}
              </a-tag>
              <template v-else-if="column.key === 'rate'">
                {{ formatRate(record.merchantRateBps) }}
              </template>
              <template v-else-if="column.key === 'fee'">
                {{ formatFen(record.merchantFeeFen) }}
              </template>
              <a-button
                v-else-if="column.key === 'actions'"
                size="small"
                @click="openDetail(record)"
              >
                详情
              </a-button>
            </template>
          </a-table>
          <a-pagination
            class="mt-4"
            :current="page"
            :page-size="pageSize"
            :page-size-options="['10', '20', '30', '50', '100', '200']"
            :show-size-changer="true"
            :show-total="(value: number) => `共 ${value} 条`"
            :total="total"
            @change="changePage"
            @show-size-change="changePage"
          />
        </template>
      </MerchantTableToolbar>
    </section>
    <a-drawer
      v-model:open="detailOpen"
      placement="right"
      size="large"
      title="订单详情"
    >
      <a-empty v-if="!detail" />
      <template v-else>
        <a-descriptions bordered :column="1" size="small">
          <a-descriptions-item label="平台订单号">
            {{ detail.platformOrderId }}
          </a-descriptions-item>
          <a-descriptions-item label="金额">
            {{ formatFen(detail.amountFen) }}
          </a-descriptions-item>
          <a-descriptions-item label="订单状态">
            {{ formatStatus(detail.orderStatus) }}
          </a-descriptions-item>
          <a-descriptions-item label="支付时间">
            {{ detail.paidAt ? formatDate(detail.paidAt) : '-' }}
          </a-descriptions-item>
          <a-descriptions-item label="支付耗时">
            {{ formatDuration(detail.paymentDurationSeconds) }}
          </a-descriptions-item>
          <a-descriptions-item label="商户费率">
            {{ formatRate(detail.merchantRateBps) }}
          </a-descriptions-item>
          <a-descriptions-item label="通道快照">
            {{ detail.channelName ?? detail.channelCode ?? '未知通道' }}
          </a-descriptions-item>
          <a-descriptions-item label="订单来源">
            {{ detail.orderSource }}
          </a-descriptions-item>
          <a-descriptions-item label="商户通知状态">
            {{ formatStatus(detail.notificationStatus) }}
          </a-descriptions-item>
          <a-descriptions-item label="对账状态">
            {{ formatStatus(detail.reconciliationStatus) }}
          </a-descriptions-item>
          <a-descriptions-item label="补单状态">
            {{ formatRepairStatus(detail.repairStatus) }}
          </a-descriptions-item>
          <a-descriptions-item label="通知送达时间">
            {{
              detail.notificationDeliveredAt
                ? formatDate(detail.notificationDeliveredAt)
                : '-'
            }}
          </a-descriptions-item>
          <a-descriptions-item label="是否隔日通知">
            {{ detail.isCrossDayNotification ? '是' : '否' }}
          </a-descriptions-item>
          <a-descriptions-item label="通知尝试次数">
            {{ detail.notificationAttemptCount }}
          </a-descriptions-item>
          <a-descriptions-item label="最后通知尝试">
            {{
              detail.latestNotificationAttemptAt
                ? formatDate(detail.latestNotificationAttemptAt)
                : '-'
            }}
          </a-descriptions-item>
          <a-descriptions-item label="商户手续费">
            {{ formatFen(detail.merchantFeeFen) }}
          </a-descriptions-item>
          <a-descriptions-item label="商户应结算快照">
            {{ formatFen(detail.merchantSettlementFen) }}
          </a-descriptions-item>
        </a-descriptions>
        <a-divider>事件时间线</a-divider>
        <a-timeline>
          <a-timeline-item
            v-for="event in detail.events"
            :key="`${event.occurredAt}-${event.eventType}`"
          >
            <strong>{{ event.eventType }}</strong> · {{ event.source }}<br />{{
              formatStatus(event.fromStatus)
            }}
            → {{ formatStatus(event.toStatus) }} ·
            {{ formatDate(event.occurredAt) }}
          </a-timeline-item>
        </a-timeline>
      </template>
    </a-drawer>
    <a-drawer
      v-model:open="exportOpen"
      placement="right"
      size="large"
      title="订单导出任务"
    >
      <template #extra>
        <a-button :loading="exportLoading" @click="refreshExports">
          刷新状态
        </a-button>
      </template>
      <a-alert
        class="mb-4"
        show-icon
        type="info"
        message="异步 CSV 导出"
        description="任务固化当前筛选与快照，仅导出实时库最近 31 天数据。文件 24 小时后会被安全删除；下载令牌仅能使用一次。"
      />
      <a-list :data-source="exportTasks" item-layout="vertical">
        <template #renderItem="{ item }">
          <a-list-item>
            <a-list-item-meta
              :description="`行数 ${item.rowCount} · 创建于 ${formatDate(item.createdAt)}`"
              :title="`${item.state} · ${item.exportId}`"
            />
            <p v-if="item.failure" class="text-red-600">
              {{ item.failure.code }}：{{ item.failure.message }}
            </p>
            <a-space>
              <a-button
                :disabled="!item.downloadAvailable"
                size="small"
                type="primary"
                @click="downloadExport(item)"
              >
                下载
              </a-button>
              <a-button
                :disabled="!['queued', 'processing'].includes(item.state)"
                size="small"
                @click="cancelExport(item)"
              >
                取消
              </a-button>
            </a-space>
          </a-list-item>
        </template>
      </a-list>
    </a-drawer>
  </main>
</template>

<style scoped>
.merchant-order-filter-advanced {
  display: contents;
}

.merchant-orders-page .merchant-payin-filter :deep(.ant-form-item) {
  margin-bottom: 12px;
}

.merchant-order-no-input {
  width: 163px;
}

.merchant-order-select {
  width: 106px;
}

.merchant-order-date {
  width: 163px;
}

.merchant-order-filter-collapse {
  margin-left: auto;
}

.merchant-order-export {
  margin-bottom: 12px;
}

.merchant-channel-mark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 20px;
  margin-right: 6px;
  font-size: 11px;
  color: #fff;
  background: #5d87ff;
  border-radius: 5px;
}

.merchant-channel-product {
  margin-right: 6px;
  font-weight: 600;
  color: #67c23a;
}
</style>
