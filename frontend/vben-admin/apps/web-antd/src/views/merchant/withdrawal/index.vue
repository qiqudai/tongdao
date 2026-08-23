<script lang="ts" setup>
import type { MerchantWithdrawalRecord, PayoutDestination } from '#/api';

import { computed, onMounted, reactive, ref } from 'vue';

import { message } from 'ant-design-vue';

import {
  getMerchantAvailableBalance,
  listMerchantPayoutDestinations,
  listMerchantWithdrawals,
  requestMerchantWithdrawal,
} from '#/api';
import { formatDate, formatFen, formatStatus } from '#/views/portal/format';

const loading = ref(false);
const withdrawOpen = ref(false);
const availableAmountFen = ref(0);
const destinations = ref<PayoutDestination[]>([]);
const withdrawals = ref<MerchantWithdrawalRecord[]>([]);
const filters = reactive({
  state: '' as '' | MerchantWithdrawalRecord['state'],
  withdrawalNo: '',
});
const form = reactive({
  amountFen: '',
  payoutDestinationId: '',
  reason: '',
  withdrawalNo: `WITHDRAW-${Date.now()}`,
});
const canSubmit = computed(() => {
  const amountFen = Number(form.amountFen);
  return (
    Number.isSafeInteger(amountFen) &&
    amountFen > 0 &&
    Boolean(form.payoutDestinationId) &&
    form.reason.trim().length >= 5 &&
    /^[A-Za-z0-9._-]{1,96}$/.test(form.withdrawalNo.trim())
  );
});
const columns = [
  { dataIndex: 'withdrawalNo', title: '提现单号', width: 275 },
  { key: 'amount', title: '提现金额', width: 140, align: 'right' },
  { key: 'state', title: '状态', width: 120, align: 'center' },
  { key: 'createdAt', title: '申请时间', width: 259 },
  { key: 'approvedAt', title: '审核时间', width: 259 },
  { key: 'rejectionReason', title: '驳回原因', width: 304 },
];
const stateOptions = [
  { label: '待审核', value: 'pending_approval' },
  { label: '审核通过', value: 'approved' },
  { label: '审核驳回', value: 'rejected' },
  { label: '已取消', value: 'cancelled' },
];

async function refresh() {
  loading.value = true;
  try {
    const [balance, destinationResponse, withdrawalResponse] =
      await Promise.all([
        getMerchantAvailableBalance(),
        listMerchantPayoutDestinations(),
        listMerchantWithdrawals({
          page: 1,
          pageSize: 100,
          state: filters.state || undefined,
          withdrawalNo: filters.withdrawalNo || undefined,
        }),
      ]);
    availableAmountFen.value = balance.availableAmountFen;
    destinations.value = destinationResponse.items;
    withdrawals.value = withdrawalResponse.items;
  } finally {
    loading.value = false;
  }
}

function reset() {
  Object.assign(filters, { state: '', withdrawalNo: '' });
  void refresh();
}

function clearForm() {
  Object.assign(form, {
    amountFen: '',
    payoutDestinationId: '',
    reason: '',
    withdrawalNo: `WITHDRAW-${Date.now()}`,
  });
}

async function submit() {
  if (!canSubmit.value) return;
  loading.value = true;
  try {
    await requestMerchantWithdrawal({
      amountFen: Number(form.amountFen),
      payoutDestinationId: form.payoutDestinationId,
      reason: form.reason.trim(),
      withdrawalNo: form.withdrawalNo.trim(),
    });
    message.success('提现申请已提交，已冻结对应可提现额度。');
    withdrawOpen.value = false;
    clearForm();
    await refresh();
  } catch (error) {
    message.error(
      error instanceof Error ? error.message : '提现申请提交失败。',
    );
  } finally {
    loading.value = false;
  }
}

onMounted(refresh);
</script>

<template>
  <main class="merchant-payin-page merchant-withdrawal-page">
    <div class="merchant-payin-page__heading">
      <div>
        <h1>提现管理</h1>
        <p>查看和管理商户提现记录</p>
      </div>
      <a-button :loading="loading" @click="refresh">刷新</a-button>
    </div>
    <section class="withdrawal-balance-card">
      <span>当前可提现额度</span>
      <strong>{{ formatFen(availableAmountFen) }}</strong>
      <small>提交后进入待审批，不调用银行、代付或转账接口。</small>
    </section>
    <section class="merchant-payin-filter">
      <a-form layout="inline" @submit.prevent="refresh">
        <a-form-item label="提现单号">
          <a-input
            v-model:value="filters.withdrawalNo"
            class="withdrawal-no-input"
          />
        </a-form-item>
        <a-form-item label="状态">
          <a-select
            v-model:value="filters.state"
            allow-clear
            class="withdrawal-state-select"
            placeholder="状态"
            :options="stateOptions"
          />
        </a-form-item>
        <a-form-item>
          <a-space>
            <a-button @click="reset">重置</a-button><a-button html-type="submit" type="primary"> 查询 </a-button>
          </a-space>
        </a-form-item>
      </a-form>
    </section>
    <section class="withdrawal-action-row">
      <a-button
        data-testid="withdrawal-open"
        type="primary"
        @click="withdrawOpen = true"
      >
        申请提现
      </a-button>
    </section>
    <section class="merchant-payin-table-card">
      <a-table
        :columns="columns"
        :data-source="withdrawals"
        :loading="loading"
        :pagination="false"
        row-key="id"
        :scroll="{ x: 1357 }"
        size="middle"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'amount'">
            {{ formatFen(record.amountFen) }}
          </template>
          <a-tag
            v-else-if="column.key === 'state'"
            :color="
              record.state === 'approved' ||
              record.state === 'manual_transfer_confirmed'
                ? 'green'
                : record.state === 'rejected'
                  ? 'red'
                  : 'orange'
            "
          >
            {{ formatStatus(record.state) }}
          </a-tag>
          <template v-else-if="column.key === 'createdAt'">
            {{ formatDate(record.createdAt) }}
          </template>
          <template v-else-if="column.key === 'approvedAt'">
            {{ record.approvedAt ? formatDate(record.approvedAt) : '-' }}
          </template>
          <template v-else-if="column.key === 'rejectionReason'">
            {{ record.rejectionReason ?? '-' }}
          </template>
        </template>
        <template #emptyText>暂无数据</template>
      </a-table>
    </section>

    <a-modal
      v-model:open="withdrawOpen"
      :confirm-loading="loading"
      :ok-button-props="{ disabled: !canSubmit }"
      title="申请提现"
      @cancel="clearForm"
      @ok="submit"
    >
      <a-alert
        class="mb-4"
        show-icon
        type="warning"
        message="申请写入需要近期 MFA"
        description="本页面不收集谷歌验证码。服务端使用当前登录会话的近期 MFA 断言校验，提交后原子冻结可提现额度并进入待审批。"
      />
      <a-form layout="vertical">
        <a-form-item label="提现单号" required>
          <a-input
            data-testid="withdrawal-no"
            v-model:value="form.withdrawalNo"
            :maxlength="96"
          />
        </a-form-item>
        <a-form-item label="提现金额（分）" required>
          <a-input
            data-testid="withdrawal-amount"
            v-model:value="form.amountFen"
            inputmode="numeric"
            placeholder="请输入正整数分"
          />
        </a-form-item>
        <a-form-item label="收款账户" required>
          <a-select
            data-testid="withdrawal-destination"
            v-model:value="form.payoutDestinationId"
            :options="
              destinations.map((item) => ({
                label: item.displayName,
                value: item.id,
              }))
            "
            placeholder="请选择已发布收款账户"
          />
        </a-form-item>
        <a-form-item label="申请理由" required>
          <a-textarea
            data-testid="withdrawal-reason"
            v-model:value="form.reason"
            :maxlength="500"
            :show-count="true"
            :rows="3"
            placeholder="请输入至少5个字符的申请理由"
          />
        </a-form-item>
      </a-form>
    </a-modal>
  </main>
</template>

<style scoped>
.withdrawal-no-input {
  width: 163px;
}

.withdrawal-state-select {
  width: 106px;
}

.withdrawal-action-row {
  margin: 0 0 12px;
}

.withdrawal-balance-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 18px 20px;
  margin-bottom: 16px;
  background: #161618;
  border: 1px solid #26272f;
  border-radius: 8px;
}

.withdrawal-balance-card span {
  font-size: 13px;
  color: #a3a6ad;
}

.withdrawal-balance-card strong {
  font-size: 28px;
  color: #e5eaf3;
}

.withdrawal-balance-card small {
  color: #777b88;
}
</style>
