<script lang="ts" setup>
import type { ChannelOrder } from '#/api';

import { onMounted, reactive, ref } from 'vue';

import { listChannelOrders } from '#/api';
import {
  formatDate,
  formatFenString,
  formatStatus,
  lastDayRange,
} from '#/views/portal/format';

const range = lastDayRange();
const filters = reactive({
  createdFrom: range.createdFrom,
  createdTo: range.createdTo,
  merchantOrderNo: '',
  orderStatus: '',
  platformOrderId: '',
});
const items = ref<ChannelOrder[]>([]);
const loading = ref(false);
const page = ref(1);
const pageSize = ref(20);
const total = ref(0);

async function refresh(resetPage = false) {
  if (resetPage) page.value = 1;
  loading.value = true;
  try {
    const response = await listChannelOrders({
      createdFrom: filters.createdFrom,
      createdTo: filters.createdTo,
      merchantOrderNo: filters.merchantOrderNo || undefined,
      orderStatus: (filters.orderStatus as never) || undefined,
      page: page.value,
      pageSize: pageSize.value,
      platformOrderId: filters.platformOrderId || undefined,
    });
    items.value = response.items;
    total.value = response.pagination.total;
  } finally {
    loading.value = false;
  }
}

function reset() {
  const value = lastDayRange();
  Object.assign(filters, {
    ...value,
    merchantOrderNo: '',
    orderStatus: '',
    platformOrderId: '',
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
    <a-card :bordered="false" title="订单管理">
      <template #extra>
        <a-button :loading="loading" @click="refresh">刷新</a-button>
</template><a-alert
        class="mb-4"
        show-icon
        type="info"
        message="渠道端订单号和金额遵循渠道归属快照"
        description="系统订单号由平台生成，商户订单号来自商户 API 请求；渠道端只能查询自己通道的原文订单号，收入仅为渠道成本收益且手续费显示为零。"
      /><a-form class="mb-4" layout="inline" @submit.prevent="refresh(true)">
        <a-form-item label="创建开始">
          <a-date-picker
            v-model:value="filters.createdFrom"
            class="w-64"
            format="YYYY-MM-DD HH:mm:ss"
            show-time
            value-format="YYYY-MM-DDTHH:mm:ss.SSSZ"
          />
</a-form-item><a-form-item label="创建结束">
          <a-date-picker
            v-model:value="filters.createdTo"
            class="w-64"
            format="YYYY-MM-DD HH:mm:ss"
            show-time
            value-format="YYYY-MM-DDTHH:mm:ss.SSSZ"
          />
</a-form-item><a-form-item label="系统订单号">
          <a-input
            v-model:value="filters.platformOrderId"
            class="w-64"
          />
</a-form-item><a-form-item label="商户订单号">
          <a-input
            v-model:value="filters.merchantOrderNo"
            class="w-56"
          />
</a-form-item><a-form-item label="订单状态">
          <a-select
            v-model:value="filters.orderStatus"
            allow-clear
            class="w-40"
            :options="[
              { label: '创建', value: 'created' },
              { label: '路由中', value: 'routing' },
              { label: '待支付', value: 'awaiting_payment' },
              { label: '成功', value: 'paid' },
              { label: '失败', value: 'failed' },
              { label: '过期', value: 'expired' },
              { label: '关闭', value: 'closed' },
            ]"
          />
</a-form-item><a-form-item>
          <a-space>
            <a-button html-type="submit" type="primary">查询</a-button><a-button @click="reset">重置</a-button>
          </a-space>
        </a-form-item>
</a-form><a-table
        :columns="[
          { key: 'created', title: '创建时间（UTC+8）', width: 210 },
          { dataIndex: 'platformOrderId', title: '系统订单号', width: 260 },
          { dataIndex: 'merchantOrderNo', title: '商户订单号', width: 220 },
          { key: 'merchant', title: '商户', width: 220 },
          { dataIndex: 'productCode', title: '产品', width: 160 },
          { key: 'channel', title: '通道', width: 190 },
          { key: 'income', title: '渠道收入', width: 150 },
          { key: 'rate', title: '成本费率', width: 130 },
          { key: 'status', title: '订单状态', width: 150 },
        ]"
        :data-source="items"
        :loading="loading"
        :pagination="false"
        row-key="platformOrderId"
        :scroll="{ x: 1700 }"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'created'">
            {{ formatDate(record.createdAt) }}
</template><template v-else-if="column.key === 'merchant'">
            {{ record.merchantDisplayName }}（{{
              record.merchantNo
            }}）
</template><template v-else-if="column.key === 'channel'">
            {{ record.channelName ?? '-' }}（{{
              record.channelCode ?? '-'
            }}）
</template><template v-else-if="column.key === 'income'">
            {{ formatFenString(record.incomeFen) }}
</template><template v-else-if="column.key === 'rate'">
            {{
              record.channelCostRateBps === null
                ? '-'
                : `${(record.channelCostRateBps / 100).toFixed(2)}%`
            }}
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
          </a-tag>
        </template>
</a-table><a-pagination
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
