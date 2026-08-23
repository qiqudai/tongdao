<script lang="ts" setup>
import type { PlatformAgentSettlement } from '#/api/payment-platform';

import { computed, onMounted, reactive, ref } from 'vue';

import { useAccess } from '@vben/access';

import { message } from 'ant-design-vue';

import {
  confirmAgentSettlement,
  getAgentSettlementPolicy,
  listPlatformAgentSettlements,
  runDueAgentSettlements,
  updateAgentSettlementPolicy,
} from '#/api/payment-platform';
import { formatDate, formatFenString } from '#/views/portal/format';

const { hasAccessByCodes } = useAccess();
const canConfigure = computed(() =>
  hasAccessByCodes(['agent:settlement:configure']),
);
const canConfirm = computed(() =>
  hasAccessByCodes(['agent:settlement:confirm']),
);
const canRun = computed(() => hasAccessByCodes(['agent:settlement:run']));
const loading = ref(false);
const policy = ref<{
  minimumSettlementFen: number;
  updatedAt: string;
  updatedByUserId: null | string;
}>();
const settlements = ref<PlatformAgentSettlement[]>([]);
const policyOpen = ref(false);
const confirmOpen = ref(false);
const selected = ref<PlatformAgentSettlement>();
const filters = reactive({
  agentNo: '',
  businessDate: '',
  state: undefined as PlatformAgentSettlement['state'] | undefined,
});
const policyForm = reactive({ minimumSettlementFen: 100 });

const columns = [
  { key: 'agent', title: '代理', width: 220 },
  { dataIndex: 'businessDate', title: '结算日（UTC+8）', width: 150 },
  { key: 'amount', title: '应结算金额', width: 150 },
  { dataIndex: 'earningEntryCount', title: '成功订单收益', width: 130 },
  { key: 'period', title: '归集区间', width: 330 },
  { key: 'state', title: '状态', width: 150 },
  { key: 'actions', title: '操作', fixed: 'right', width: 130 },
];

async function refresh() {
  loading.value = true;
  try {
    const [policyResponse, settlementsResponse] = await Promise.all([
      getAgentSettlementPolicy(),
      listPlatformAgentSettlements({
        agentNo: filters.agentNo || undefined,
        businessDate: filters.businessDate || undefined,
        state: filters.state,
      }),
    ]);
    policy.value = policyResponse;
    settlements.value = settlementsResponse.items;
  } finally {
    loading.value = false;
  }
}

function openPolicy() {
  policyForm.minimumSettlementFen = policy.value?.minimumSettlementFen ?? 100;
  policyOpen.value = true;
}

function openConfirm(settlement: PlatformAgentSettlement) {
  selected.value = settlement;
  confirmOpen.value = true;
}

async function submitPolicy() {
  await updateAgentSettlementPolicy(policyForm.minimumSettlementFen);
  message.success('代理日结最低金额已立即生效，并保留审计记录。');
  policyOpen.value = false;
  await refresh();
}

async function submitConfirm() {
  if (!selected.value) return;
  await confirmAgentSettlement(selected.value.id);
  message.success('代理日结已按人工确认规则登记。');
  confirmOpen.value = false;
  await refresh();
}

async function runDue() {
  const result = await runDueAgentSettlements();
  message.success(
    `已检查 ${result.businessDate} 日结，生成 ${result.createdCount} 条待确认记录。`,
  );
  await refresh();
}

onMounted(refresh);
</script>

<template>
  <main class="p-5">
    <a-card :bordered="false" title="代理日结">
      <template #extra>
        <a-space>
          <a-button :loading="loading" @click="refresh">刷新</a-button>
          <a-popconfirm
            v-if="canRun"
            title="运行上一 UTC+8 自然日的补偿日结？"
            @confirm="runDue"
          >
            <a-button>补偿运行</a-button>
          </a-popconfirm>
          <a-button v-if="canConfigure" type="primary" @click="openPolicy">
            日结设置
          </a-button>
        </a-space>
      </template>
      <a-alert
        class="mb-4"
        show-icon
        type="info"
        message="每天 UTC+8 00:00 汇总成功回调收益"
        description="仅已成功支付且已写入不可变代理收益账本的订单参与结算；不足最低金额的收益自动留存至下一次。此页面不保存银行账户，也不调用外部打款接口，财务或超管以人工确认完成记录。"
      />
      <a-descriptions
        v-if="policy"
        class="mb-4"
        bordered
        :column="2"
        size="small"
      >
        <a-descriptions-item label="最低日结金额">
          {{ formatFenString(String(policy.minimumSettlementFen)) }}
        </a-descriptions-item>
        <a-descriptions-item label="最近设置时间">
          {{ formatDate(policy.updatedAt) }}
        </a-descriptions-item>
      </a-descriptions>
      <a-form class="mb-4" layout="inline" @submit.prevent="refresh">
        <a-form-item label="代理号">
          <a-input v-model:value="filters.agentNo" />
        </a-form-item>
        <a-form-item label="结算日">
          <a-input
            v-model:value="filters.businessDate"
            placeholder="YYYY-MM-DD"
          />
        </a-form-item>
        <a-form-item label="状态">
          <a-select v-model:value="filters.state" allow-clear class="w-44">
            <a-select-option value="pending_confirmation">
              待人工确认
</a-select-option><a-select-option value="confirmed"> 已确认 </a-select-option>
          </a-select>
        </a-form-item>
        <a-form-item>
          <a-button html-type="submit" type="primary"> 查询 </a-button>
        </a-form-item>
      </a-form>
      <a-table
        :columns="columns"
        :data-source="settlements"
        :loading="loading"
        :pagination="false"
        row-key="id"
        :scroll="{ x: 1280 }"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'agent'">
            {{ record.agentDisplayName }}（{{ record.agentNo }}）
          </template>
          <template v-else-if="column.key === 'amount'">
            {{ formatFenString(record.amountFen) }}
          </template>
          <template v-else-if="column.key === 'period'">
            {{ formatDate(record.periodStartedAt) }} 至
            {{ formatDate(record.periodEndedAt) }}
          </template>
          <a-tag
            v-else-if="column.key === 'state'"
            :color="record.state === 'confirmed' ? 'green' : 'orange'"
          >
            {{ record.state === 'confirmed' ? '已人工确认' : '待人工确认' }}
          </a-tag>
          <a-button
            v-else-if="
              column.key === 'actions' &&
              canConfirm &&
              record.state === 'pending_confirmation'
            "
            size="small"
            type="primary"
            @click="openConfirm(record)"
          >
            人工确认
          </a-button>
        </template>
      </a-table>
    </a-card>
    <a-modal v-model:open="policyOpen" title="代理日结设置" @ok="submitPolicy">
      <a-form layout="vertical">
        <a-form-item label="最低日结金额（分）">
          <a-input-number
            v-model:value="policyForm.minimumSettlementFen"
            :min="1"
            class="w-full"
          />
        </a-form-item>
      </a-form>
    </a-modal>
    <a-modal
      v-model:open="confirmOpen"
      title="人工确认代理日结"
      @ok="submitConfirm"
    >
      <a-alert
        class="mb-4"
        show-icon
        type="warning"
        message="无需上传凭证"
        description="确认后仅记录处理人、金额和时间；系统不会调用外部打款接口。"
      />
    </a-modal>
  </main>
</template>
