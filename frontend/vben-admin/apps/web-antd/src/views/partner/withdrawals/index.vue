<script lang="ts" setup>
import type { PartnerPayoutDestination, PartnerWithdrawal } from '#/api';

import { computed, onMounted, reactive, ref } from 'vue';

import {
  getPartnerAvailableBalance,
  listPartnerPayoutDestinations,
  listPartnerWithdrawals,
  requestPartnerWithdrawal,
} from '#/api';
import { portal } from '#/portal';
import {
  formatDate,
  formatFenString,
  formatStatus,
} from '#/views/portal/format';

const amountFen = ref('0');
const destinations = ref<PartnerPayoutDestination[]>([]);
const loading = ref(false);
const page = ref(1);
const pageSize = ref(20);
const total = ref(0);
const withdrawOpen = ref(false);
const withdrawals = ref<PartnerWithdrawal[]>([]);
const form = reactive({
  amountFen: '',
  payoutDestinationId: '',
  reason: '',
  withdrawalNo: '',
});
const filters = reactive({
  createdFrom: '',
  createdTo: '',
  state: '',
  withdrawalNo: '',
});
const canSubmit = computed(() =>
  Boolean(
    form.amountFen &&
    form.payoutDestinationId &&
    form.reason.trim().length >= 5 &&
    form.withdrawalNo,
  ),
);
const title = computed(
  () => `${portal.subjectType === 'agent' ? '代理' : '渠道'}提现管理`,
);

async function refresh(resetPage = false) {
  if (resetPage) page.value = 1;
  loading.value = true;
  try {
    const [balance, destinationResponse, withdrawalResponse] =
      await Promise.all([
        getPartnerAvailableBalance(),
        listPartnerPayoutDestinations(),
        listPartnerWithdrawals({
          createdFrom: filters.createdFrom || undefined,
          createdTo: filters.createdTo || undefined,
          page: page.value,
          pageSize: pageSize.value,
          state: (filters.state as never) || undefined,
          withdrawalNo: filters.withdrawalNo || undefined,
        }),
      ]);
    amountFen.value = balance.amountFen;
    destinations.value = destinationResponse.items;
    withdrawals.value = withdrawalResponse.items;
    total.value = withdrawalResponse.pagination.total;
  } finally {
    loading.value = false;
  }
}

function reset() {
  Object.assign(filters, {
    createdFrom: '',
    createdTo: '',
    state: '',
    withdrawalNo: '',
  });
  void refresh(true);
}

function changePage(nextPage: number, nextPageSize: number) {
  page.value = nextPage;
  pageSize.value = nextPageSize;
  void refresh();
}

async function submit() {
  const value = Number(form.amountFen);
  if (!Number.isSafeInteger(value) || value <= 0)
    throw new TypeError('提现金额必须是正整数分。');
  await requestPartnerWithdrawal({
    amountFen: value,
    payoutDestinationId: form.payoutDestinationId,
    reason: form.reason,
    withdrawalNo: form.withdrawalNo,
  });
  Object.assign(form, {
    amountFen: '',
    payoutDestinationId: '',
    reason: '',
    withdrawalNo: '',
  });
  withdrawOpen.value = false;
  await refresh(true);
}

onMounted(() => void refresh(true));
</script>

<template>
  <main class="p-5">
    <a-card :bordered="false" :title="title">
      <template #extra>
        <a-space>
          <a-button :loading="loading" @click="refresh">刷新</a-button><a-button type="primary" @click="withdrawOpen = true">
            申请提现
          </a-button>
        </a-space>
</template><a-alert
        class="mb-4"
        show-icon
        type="warning"
        message="余额冻结、审核和人工打款是三个独立事实"
        description="提交申请会在同一事务内锁定余额并写入不可变账簿；审核通过后仅允许平台人工确认外部打款，平台不得向门户返回收款账户原文或外部参考号。"
      /><a-statistic
        title="当前可提现余额"
        :value="formatFenString(amountFen)"
      /><a-divider> 已发布收款账户（安全摘要） </a-divider><a-list bordered :data-source="destinations" :loading="loading">
        <template #renderItem="{ item }">
          <a-list-item>
            <a-list-item-meta
              :description="`指纹：${item.destinationFingerprint}`"
              :title="item.displayName"
            />
          </a-list-item>
        </template>
</a-list><a-divider>提现记录</a-divider><a-form class="mb-4" layout="inline" @submit.prevent="refresh(true)">
        <a-form-item label="提现单号">
          <a-input
            v-model:value="filters.withdrawalNo"
            class="w-52"
          />
</a-form-item><a-form-item label="状态">
          <a-select
            v-model:value="filters.state"
            allow-clear
            class="w-44"
            :options="[
              { label: '待审批', value: 'pending_approval' },
              { label: '已审批', value: 'approved' },
              { label: '人工确认打款', value: 'manual_transfer_confirmed' },
              { label: '已取消', value: 'cancelled' },
              { label: '已驳回', value: 'rejected' },
            ]"
          />
</a-form-item><a-form-item label="申请开始">
          <a-date-picker
            v-model:value="filters.createdFrom"
            class="w-64"
            format="YYYY-MM-DD HH:mm:ss"
            show-time
            value-format="YYYY-MM-DDTHH:mm:ss.SSSZ"
          />
</a-form-item><a-form-item label="申请结束">
          <a-date-picker
            v-model:value="filters.createdTo"
            class="w-64"
            format="YYYY-MM-DD HH:mm:ss"
            show-time
            value-format="YYYY-MM-DDTHH:mm:ss.SSSZ"
          />
</a-form-item><a-form-item>
          <a-space>
            <a-button html-type="submit" type="primary">查询</a-button><a-button @click="reset">重置</a-button>
          </a-space>
        </a-form-item>
</a-form><a-table
        :columns="[
          { dataIndex: 'withdrawalNo', title: '提现单号', width: 200 },
          { key: 'amount', title: '申请金额', width: 140 },
          {
            dataIndex: 'payoutDestinationDisplayName',
            title: '收款账户摘要',
            width: 210,
          },
          { key: 'state', title: '状态', width: 180 },
          { key: 'review', title: '审核/撤销原因', width: 260 },
          { key: 'created', title: '申请时间（UTC+8）', width: 210 },
        ]"
        :data-source="withdrawals"
        :loading="loading"
        :pagination="false"
        row-key="id"
        :scroll="{ x: 1200 }"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'amount'">
            {{ formatFenString(record.requestedAmountFen) }}
</template><a-tag
            v-else-if="column.key === 'state'"
            :color="
              record.state === 'manual_transfer_confirmed'
                ? 'green'
                : record.state === 'rejected'
                  ? 'red'
                  : 'orange'
            "
          >
            {{ formatStatus(record.state) }}
</a-tag><template v-else-if="column.key === 'review'">
            {{
              record.cancellationReason ??
              record.rejectionReason ??
              (record.approvedAt
                ? `已审核 · ${formatDate(record.approvedAt)}`
                : '-')
            }}
</template><template v-else-if="column.key === 'created'">
            {{ formatDate(record.createdAt) }}
          </template>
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
</a-card><a-modal
      v-model:open="withdrawOpen"
      :confirm-loading="loading"
      title="申请提现"
      :ok-button-props="{ disabled: !canSubmit }"
      @ok="submit"
    >
      <a-form layout="vertical">
        <a-form-item label="幂等提现单号">
          <a-input v-model:value="form.withdrawalNo" />
</a-form-item><a-form-item label="提现金额（分）">
          <a-input
            v-model:value="form.amountFen"
            inputmode="numeric"
          />
</a-form-item><a-form-item label="已发布收款账户">
          <a-select
            v-model:value="form.payoutDestinationId"
            :options="
              destinations.map((item) => ({
                label: item.displayName,
                value: item.id,
              }))
            "
          />
</a-form-item><a-form-item label="申请备注">
          <a-textarea
            v-model:value="form.reason"
            :maxlength="500"
            :rows="3"
            show-count
          />
        </a-form-item>
      </a-form>
    </a-modal>
  </main>
</template>
