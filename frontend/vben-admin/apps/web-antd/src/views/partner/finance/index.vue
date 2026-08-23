<script lang="ts" setup>
import type { PartnerFinanceEntry } from '#/api';

import { computed, onMounted, reactive, ref } from 'vue';

import { listPartnerFinanceEntries } from '#/api';
import { isChannelPortal } from '#/portal';
import { formatDate, formatFenString } from '#/views/portal/format';

const entries = ref<PartnerFinanceEntry[]>([]);
const loading = ref(false);
const page = ref(1);
const pageSize = ref(20);
const total = ref(0);
const filters = reactive({
  entryType: '',
  occurredFrom: '',
  occurredTo: '',
  referenceNo: '',
});
const canSearchReference = computed(() => isChannelPortal);
const entryTypeOptions = [
  { label: '收款入账', value: 'collection_credit' },
  { label: '提现冻结', value: 'withdrawal_reserve_debit' },
  { label: '提现冻结释放', value: 'withdrawal_release_credit' },
];

async function refresh(resetPage = false) {
  if (resetPage) page.value = 1;
  loading.value = true;
  try {
    const response = await listPartnerFinanceEntries({
      entryType: (filters.entryType as never) || undefined,
      occurredFrom: filters.occurredFrom || undefined,
      occurredTo: filters.occurredTo || undefined,
      page: page.value,
      pageSize: pageSize.value,
      referenceNo: canSearchReference.value
        ? filters.referenceNo || undefined
        : undefined,
    });
    entries.value = response.items;
    total.value = response.pagination.total;
  } finally {
    loading.value = false;
  }
}

function reset() {
  Object.assign(filters, {
    entryType: '',
    occurredFrom: '',
    occurredTo: '',
    referenceNo: '',
  });
  void refresh(true);
}

function changePage(nextPage: number, nextPageSize: number) {
  page.value = nextPage;
  pageSize.value = nextPageSize;
  void refresh();
}

onMounted(() => void refresh(true));
</script>

<template>
  <main class="p-5">
    <a-card :bordered="false" title="资金变动记录">
      <template #extra>
        <a-button :loading="loading" @click="refresh">刷新</a-button>
      </template>
      <a-alert
        class="mb-4"
        show-icon
        type="info"
        message="不可变资金账簿"
        description="每一笔金额均由收款成功或提现状态迁移写入；变动前余额 + 调整金额 = 变动后余额。代理端订单关联号由服务端脱敏，不能用原始订单号检索。"
      />
      <a-form class="mb-4" layout="inline" @submit.prevent="refresh(true)">
        <a-form-item label="流水类型">
          <a-select
            v-model:value="filters.entryType"
            allow-clear
            class="w-48"
            :options="entryTypeOptions"
          />
        </a-form-item>
        <a-form-item v-if="canSearchReference" label="关联单号">
          <a-input v-model:value="filters.referenceNo" class="w-64" />
        </a-form-item>
        <a-form-item label="发生开始">
          <a-date-picker
            v-model:value="filters.occurredFrom"
            class="w-64"
            format="YYYY-MM-DD HH:mm:ss"
            show-time
            value-format="YYYY-MM-DDTHH:mm:ss.SSSZ"
          />
        </a-form-item>
        <a-form-item label="发生结束">
          <a-date-picker
            v-model:value="filters.occurredTo"
            class="w-64"
            format="YYYY-MM-DD HH:mm:ss"
            show-time
            value-format="YYYY-MM-DDTHH:mm:ss.SSSZ"
          />
        </a-form-item>
        <a-form-item>
          <a-space>
            <a-button html-type="submit" type="primary">查询</a-button><a-button @click="reset">重置</a-button>
          </a-space>
        </a-form-item>
      </a-form>
      <a-table
        :columns="[
          { key: 'type', title: '流水类型', width: 170 },
          { key: 'reference', title: '关联单号', width: 240 },
          { key: 'before', title: '变动前余额', width: 150 },
          { key: 'amount', title: '调整金额', width: 150 },
          { key: 'after', title: '变动后余额', width: 150 },
          { key: 'time', title: '发生时间（UTC+8）', width: 210 },
          { dataIndex: 'description', title: '备注', width: 300 },
        ]"
        :data-source="entries"
        :loading="loading"
        :pagination="false"
        row-key="id"
        :scroll="{ x: 1370 }"
      >
        <template #bodyCell="{ column, record }">
          <a-tag
            v-if="column.key === 'type'"
            :color="record.signedAmountFen.startsWith('-') ? 'orange' : 'green'"
          >
            {{
              entryTypeOptions.find((item) => item.value === record.entryType)
                ?.label ?? record.entryType
            }}
          </a-tag>
          <template v-else-if="column.key === 'reference'">
            {{ record.referenceNo ?? '-' }}
          </template>
          <template v-else-if="column.key === 'before'">
            {{ formatFenString(record.balanceBeforeFen) }}
          </template>
          <span
            v-else-if="column.key === 'amount'"
            :class="
              record.signedAmountFen.startsWith('-')
                ? 'text-orange-600'
                : 'text-green-600'
            "
            >{{ record.signedAmountFen.startsWith('-') ? '-' : '+'
            }}{{
              formatFenString(record.signedAmountFen.replace('-', ''))
            }}</span>
          <template v-else-if="column.key === 'after'">
            {{ formatFenString(record.balanceAfterFen) }}
          </template>
          <template v-else-if="column.key === 'time'">
            {{ formatDate(record.occurredAt) }}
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
    </a-card>
  </main>
</template>
