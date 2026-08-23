<script lang="ts" setup>
import type { MerchantExportTask, MerchantFinanceEntry } from '#/api';

import { onMounted, reactive, ref } from 'vue';

import { message } from 'ant-design-vue';

import {
  cancelMerchantExport,
  createMerchantFinanceEntryExport,
  downloadMerchantExport,
  listMerchantExports,
  listMerchantFinanceEntries,
} from '#/api';
import { formatDate, formatFen } from '#/views/portal/format';

import MerchantTableToolbar from '../components/merchant-table-toolbar.vue';

const entries = ref<MerchantFinanceEntry[]>([]);
const exportLoading = ref(false);
const exportOpen = ref(false);
const exportTasks = ref<MerchantExportTask[]>([]);
const filtersCollapsed = ref(false);
const loading = ref(false);
const page = ref(1);
const pageSize = ref(20);
const total = ref(0);
const filters = reactive({
  entryType: '' as '' | MerchantFinanceEntry['entryType'],
  occurredFrom: '',
  occurredTo: '',
  orderNo: '',
});
const entryTypeOptions = [
  { label: '收款入账', value: 'collection_credit' },
  { label: '收款退款扣减', value: 'collection_refund_debit' },
  { label: '人工加款', value: 'manual_credit' },
  { label: '人工扣款', value: 'manual_debit' },
  { label: '提现冻结', value: 'withdrawal_reserve_debit' },
  { label: '提现冻结释放', value: 'withdrawal_release_credit' },
  { disabled: true, label: '商户总预付', value: 'unsupported_prepaid' },
  {
    disabled: true,
    label: '商户余额增加(冲销)',
    value: 'unsupported_reversal',
  },
  {
    disabled: true,
    label: '商户余额清零(清算)',
    value: 'unsupported_clearance',
  },
];
const entryTypeLabels = Object.fromEntries(
  entryTypeOptions.map((item) => [item.value, item.label]),
);
const columns = [
  { key: 'entryType', title: '流水类型', width: 157 },
  { dataIndex: 'merchantOrderNo', title: '商户订单号', width: 229 },
  { key: 'balanceBefore', title: '原始金额', width: 131, align: 'right' },
  { key: 'adjustment', title: '调整金额', width: 131, align: 'right' },
  { key: 'balanceAfter', title: '更新后金额', width: 131, align: 'right' },
  {
    dataIndex: 'platformOrderId',
    title: '系统订单号',
    width: 164,
    align: 'center',
  },
  { key: 'occurredAt', title: '变动时间', width: 196 },
  { dataIndex: 'description', title: '备注', width: 218 },
];

function formatSignedFen(value: number) {
  return `${value > 0 ? '+' : ''}${formatFen(value)}`;
}

async function refresh(resetPage = false) {
  if (resetPage) page.value = 1;
  loading.value = true;
  try {
    const response = await listMerchantFinanceEntries({
      entryType: filters.entryType || undefined,
      occurredFrom: filters.occurredFrom || undefined,
      occurredTo: filters.occurredTo || undefined,
      orderNo: filters.orderNo || undefined,
      page: page.value,
      pageSize: pageSize.value,
    });
    entries.value = response.items;
    total.value = response.pagination.total;
  } finally {
    loading.value = false;
  }
}

async function refreshExports() {
  const response = await listMerchantExports();
  exportTasks.value = response.items.filter(
    (item) => item.exportType === 'finance_entries',
  );
}

function saveCsv(blob: Blob, exportId: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `资金变动记录-${exportId}.csv`;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

async function createExport() {
  exportLoading.value = true;
  try {
    const task = await createMerchantFinanceEntryExport({
      entryType: filters.entryType || undefined,
      occurredFrom: filters.occurredFrom || undefined,
      occurredTo: filters.occurredTo || undefined,
      orderNo: filters.orderNo || undefined,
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
  Object.assign(filters, {
    entryType: '',
    occurredFrom: '',
    occurredTo: '',
    orderNo: '',
  });
  void refresh(true);
}

function changePage(nextPage: number, nextPageSize: number) {
  page.value = nextPage;
  pageSize.value = nextPageSize;
  void refresh();
}

onMounted(() => {
  void refresh(true);
  void refreshExports();
});
</script>

<template>
  <main class="merchant-payin-page merchant-finance-entries-page">
    <div class="merchant-payin-page__heading">
      <div>
        <h1>资金变动记录</h1>
        <p>查看商户余额变动明细</p>
      </div>
    </div>
    <section class="merchant-payin-filter">
      <a-form layout="inline" @submit.prevent="refresh(true)">
        <a-form-item label="流水类型">
          <a-select
            v-model:value="filters.entryType"
            allow-clear
            class="finance-entry-type"
            placeholder="请选择流水类型"
            :options="entryTypeOptions"
          />
        </a-form-item>
        <a-form-item label="商户/系统订单号">
          <a-input
            v-model:value="filters.orderNo"
            class="finance-entry-order"
          />
        </a-form-item>
        <a-form-item label="开始时间">
          <a-date-picker
            v-model:value="filters.occurredFrom"
            class="finance-entry-date"
            data-testid="finance-entry-occurred-from"
            format="YYYY-MM-DD HH:mm:ss"
            placeholder="请输入开始时间"
            show-time
            value-format="YYYY-MM-DDTHH:mm:ss.SSSZ"
          />
        </a-form-item>
        <a-form-item label="结束时间">
          <a-date-picker
            v-model:value="filters.occurredTo"
            class="finance-entry-date"
            data-testid="finance-entry-occurred-to"
            format="YYYY-MM-DD HH:mm:ss"
            placeholder="请输入结束时间"
            show-time
            value-format="YYYY-MM-DDTHH:mm:ss.SSSZ"
          />
        </a-form-item>
        <a-form-item>
          <a-space>
            <a-button @click="reset">重置</a-button><a-button html-type="submit" type="primary"> 查询 </a-button>
          </a-space>
        </a-form-item>
        <a-form-item>
          <a-button
            data-testid="merchant-finance-filter-collapse"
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
        class="merchant-finance-export"
        :loading="exportLoading"
        data-testid="merchant-finance-export"
        type="primary"
        @click="createExport"
      >
        导出
      </a-button>
      <MerchantTableToolbar height-limited :loading="loading" :reload="refresh">
        <template #default="{ bordered, tableClass, tableSize }">
          <a-table
            :bordered="bordered"
            :class="tableClass"
            :columns="columns"
            :data-source="entries"
            :loading="loading"
            :pagination="false"
            row-key="entryId"
            :scroll="{ x: 1357 }"
            :size="tableSize"
          >
            <template #bodyCell="{ column, record }">
              <a-tag
                v-if="column.key === 'entryType'"
                :color="record.signedAmountFen > 0 ? 'green' : 'orange'"
              >
                {{ entryTypeLabels[record.entryType] ?? record.entryType }}
              </a-tag>
              <template v-else-if="column.dataIndex === 'merchantOrderNo'">
                {{ record.merchantOrderNo ?? '-' }}
              </template>
              <template v-else-if="column.key === 'balanceBefore'">
                {{ formatFen(record.balanceBeforeFen) }}
              </template>
              <span
                v-else-if="column.key === 'adjustment'"
                :class="{
                  'merchant-amount-positive': record.signedAmountFen > 0,
                }"
                >{{ formatSignedFen(record.signedAmountFen) }}</span>
              <template v-else-if="column.key === 'balanceAfter'">
                {{ formatFen(record.balanceAfterFen) }}
              </template>
              <template v-else-if="column.key === 'occurredAt'">
                {{ formatDate(record.occurredAt) }}
              </template>
              <template v-else-if="column.dataIndex === 'platformOrderId'">
                {{ record.platformOrderId ?? '-' }}
              </template>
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
      v-model:open="exportOpen"
      placement="right"
      size="large"
      title="资金流水导出任务"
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
.finance-entry-type {
  width: 163px;
}

.finance-entry-order {
  width: 163px;
}

.finance-entry-date {
  width: 220px;
}

.merchant-finance-export {
  margin-bottom: 12px;
}
</style>
