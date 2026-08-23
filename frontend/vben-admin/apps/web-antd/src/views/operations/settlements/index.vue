<script lang="ts" setup>
import type {
  ManageMerchant,
  PlatformManualAdjustment,
  PlatformPayoutDestination,
  PlatformSettlement,
} from '#/api/payment-platform';

import { computed, onMounted, reactive, ref } from 'vue';

import { useAccess } from '@vben/access';

import { message } from 'ant-design-vue';

import {
  approvePlatformSettlement,
  assertRecentMfa,
  cancelPlatformSettlement,
  configurePlatformPayoutDestination,
  confirmPlatformTransfer,
  listManageMerchants,
  listPlatformManualAdjustments,
  listPlatformPayoutDestinations,
  listPlatformSettlements,
  recordPlatformManualAdjustment,
  rejectPlatformSettlement,
} from '#/api/payment-platform';
import {
  formatDate,
  formatFen,
  formatStatus,
  statusOptions,
} from '#/views/portal/format';

type SettlementAction = 'approve' | 'cancel' | 'confirm' | 'reject';

const { hasAccessByCodes } = useAccess();
const canConfigureDestination = computed(() =>
  hasAccessByCodes(['settlement:destination:configure']),
);
const canReadMerchants = computed(() => hasAccessByCodes(['merchant:read']));
const canApproveSettlement = computed(() =>
  hasAccessByCodes(['settlement:application:approve']),
);
const canCancelSettlement = computed(() =>
  hasAccessByCodes(['settlement:application:cancel']),
);
const canRejectSettlement = computed(() =>
  hasAccessByCodes(['settlement:application:reject']),
);
const canConfirmTransfer = computed(() =>
  hasAccessByCodes(['settlement:transfer:confirm']),
);
const canWriteManualAdjustment = computed(() =>
  hasAccessByCodes(['settlement:adjustment:write']),
);

const adjustmentCreateOpen = ref(false);
const adjustments = ref<PlatformManualAdjustment[]>([]);
const destinationCreateOpen = ref(false);
const destinations = ref<PlatformPayoutDestination[]>([]);
const loading = ref(false);
const merchants = ref<ManageMerchant[]>([]);
const selectedSettlement = ref<PlatformSettlement>();
const settlementFilters = reactive({
  merchantNo: '',
  state: undefined as PlatformSettlement['state'] | undefined,
});
const settlements = ref<PlatformSettlement[]>([]);
const settlementAction = ref<SettlementAction>('approve');
const transferOpen = ref(false);
const adjustmentForm = reactive({
  idempotencyKey: '',
  merchantId: '',
  mfaCode: '',
  reason: '',
  signedAmountFen: undefined as number | undefined,
});
const destinationForm = reactive({
  destinationFingerprint: '',
  destinationRef: '',
  displayName: '',
  merchantId: '',
  reason: '',
});
const transferForm = reactive({ internalNote: '', reason: '' });

const settlementColumns = [
  { key: 'merchant', title: '商户', width: 220 },
  { dataIndex: 'withdrawalNo', title: '结算申请号', width: 190 },
  { key: 'amount', title: '金额', width: 130 },
  {
    dataIndex: 'payoutDestinationDisplayName',
    title: '收款账户摘要',
    width: 200,
  },
  { key: 'state', title: '申请 / 外部记录状态', width: 245 },
  { key: 'createdAt', title: '申请时间（UTC+8）', width: 205 },
  { key: 'actions', title: '操作', fixed: 'right', width: 200 },
];
const destinationColumns = [
  { key: 'merchant', title: '商户', width: 220 },
  { dataIndex: 'displayName', title: '收款账户摘要', width: 220 },
  { key: 'fingerprint', title: '指纹', width: 220 },
  { key: 'status', title: '状态', width: 130 },
  { key: 'createdAt', title: '创建时间（UTC+8）', width: 205 },
];
const adjustmentColumns = [
  { key: 'merchant', title: '商户', width: 220 },
  { key: 'amount', title: '调整金额', width: 160 },
  { dataIndex: 'reason', title: '调整理由', width: 360 },
  { key: 'createdAt', title: '记录时间（UTC+8）', width: 205 },
];

async function refresh() {
  loading.value = true;
  try {
    const [
      settlementResponse,
      destinationResponse,
      merchantResponse,
      adjustmentResponse,
    ] = await Promise.all([
      listPlatformSettlements(settlementFilters),
      listPlatformPayoutDestinations(),
      canReadMerchants.value
        ? listManageMerchants()
        : Promise.resolve(undefined),
      listPlatformManualAdjustments({
        merchantNo: settlementFilters.merchantNo || undefined,
      }),
    ]);
    settlements.value = settlementResponse.items;
    destinations.value = destinationResponse.items;
    merchants.value = merchantResponse?.items ?? [];
    adjustments.value = adjustmentResponse.items;
  } finally {
    loading.value = false;
  }
}

function openManualAdjustment() {
  Object.assign(adjustmentForm, {
    idempotencyKey: `manual-adjustment:${crypto.randomUUID()}`,
    merchantId: '',
    mfaCode: '',
    reason: '',
    signedAmountFen: undefined,
  });
  adjustmentCreateOpen.value = true;
}

async function submitManualAdjustment() {
  if (
    !adjustmentForm.merchantId ||
    adjustmentForm.signedAmountFen === undefined ||
    adjustmentForm.signedAmountFen === 0
  ) {
    throw new TypeError('请选择商户并输入非零调整金额。');
  }
  await assertRecentMfa(adjustmentForm.mfaCode);
  await recordPlatformManualAdjustment(adjustmentForm.merchantId, {
    idempotencyKey: adjustmentForm.idempotencyKey,
    reason: adjustmentForm.reason,
    signedAmountFen: adjustmentForm.signedAmountFen,
  });
  message.success('不可变账务调整已记录，未修改任何订单支付状态。');
  adjustmentCreateOpen.value = false;
  await refresh();
}

function openSettlementAction(
  settlement: PlatformSettlement,
  action: SettlementAction,
) {
  selectedSettlement.value = settlement;
  settlementAction.value = action;
  transferForm.internalNote = '';
  transferForm.reason = '';
  transferOpen.value = true;
}

async function submitDestination() {
  await configurePlatformPayoutDestination(destinationForm.merchantId, {
    destinationFingerprint: destinationForm.destinationFingerprint,
    destinationRef: destinationForm.destinationRef,
    displayName: destinationForm.displayName,
    reason: destinationForm.reason,
  });
  message.success('收款账户已立即生效并写入不可变审计。');
  destinationCreateOpen.value = false;
  Object.assign(destinationForm, {
    destinationFingerprint: '',
    destinationRef: '',
    displayName: '',
    merchantId: '',
    reason: '',
  });
  await refresh();
}

async function submitTransferAction() {
  if (!selectedSettlement.value) return;
  if (settlementAction.value === 'approve') {
    await approvePlatformSettlement(selectedSettlement.value.id);
    message.success('结算申请已审批，可在系统外完成打款后进行人工确认。');
  } else if (settlementAction.value === 'cancel') {
    const reason = transferForm.reason.trim();
    if (reason.length < 5 || reason.length > 500) {
      throw new TypeError('撤销理由须为 5 至 500 个字符。');
    }
    await cancelPlatformSettlement(selectedSettlement.value.id, { reason });
    message.success('结算申请已撤销，冻结的可提现额度已释放。');
  } else if (settlementAction.value === 'reject') {
    const reason = transferForm.reason.trim();
    if (reason.length < 5 || reason.length > 500) {
      throw new TypeError('商户可见驳回理由须为 5 至 500 个字符。');
    }
    const internalNote = transferForm.internalNote.trim();
    if (internalNote.length > 1000) {
      throw new TypeError('内部备注不能超过 1000 个字符。');
    }
    await rejectPlatformSettlement(selectedSettlement.value.id, {
      internalNote: internalNote || undefined,
      reason,
    });
    message.success('结算申请已驳回，冻结的可提现额度已释放。');
  } else {
    await confirmPlatformTransfer(selectedSettlement.value.id);
    message.success('外部打款已按人工确认规则登记。');
  }
  transferOpen.value = false;
  await refresh();
}

onMounted(refresh);
</script>

<template>
  <main class="p-5">
    <a-card :bordered="false" title="结算与资金">
      <template #extra>
        <a-space>
          <a-button :loading="loading" @click="refresh">刷新</a-button>
          <a-button
            v-if="canWriteManualAdjustment"
            @click="openManualAdjustment"
          >
            人工账务调整
          </a-button>
          <a-button
            v-if="canConfigureDestination"
            type="primary"
            @click="destinationCreateOpen = true"
          >
            新增收款账户
          </a-button>
        </a-space>
      </template>
      <a-alert
        class="mb-4"
        show-icon
        type="warning"
        message="本系统不调用银行、代付或转账接口"
        description="商户申请会先冻结可提现额度并进入待审批；财务或超管审批后，12 小时内可撤销。系统外打款由财务或超管人工确认，不要求上传凭证或录入外部流水号；列表不返回完整银行信息或 Vault 引用。"
      />
      <a-form class="mb-4" layout="inline" @submit.prevent="refresh">
        <a-form-item label="商户号">
          <a-input v-model:value="settlementFilters.merchantNo" />
        </a-form-item>
        <a-form-item label="结算状态">
          <a-select
            v-model:value="settlementFilters.state"
            allow-clear
            class="w-52"
            :options="
              statusOptions([
                'pending_approval',
                'approved',
                'manual_transfer_confirmed',
                'cancelled',
                'rejected',
                'exception',
              ])
            "
          />
        </a-form-item>
        <a-form-item>
          <a-button html-type="submit" type="primary"> 查询 </a-button>
        </a-form-item>
      </a-form>
      <a-table
        :columns="settlementColumns"
        :data-source="settlements"
        :loading="loading"
        :pagination="false"
        row-key="id"
        :scroll="{ x: 1420 }"
        size="small"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'merchant'">
            {{ record.merchantDisplayName }}（{{ record.merchantNo }}）
          </template>
          <template v-else-if="column.key === 'amount'">
            {{ formatFen(record.amountFen) }}
          </template>
          <template v-else-if="column.key === 'state'">
            <a-tag
              :color="
                record.state === 'manual_transfer_confirmed'
                  ? 'green'
                  : record.state === 'rejected'
                    ? 'red'
                    : 'orange'
              "
            >
              {{ formatStatus(record.state) }}
            </a-tag>
            <span class="block text-gray-500">{{
              record.externalPayoutState
                ? `${formatStatus(record.externalPayoutState)}${record.externalPayoutRecordedAt ? ` · ${formatDate(record.externalPayoutRecordedAt)}` : ''}`
                : '尚无外部打款登记'
            }}</span>
            <span v-if="record.rejectionReason" class="block text-red-600">商户可见理由：{{ record.rejectionReason }}</span>
            <span
              v-if="record.rejectionInternalNote"
              class="block text-gray-500"
              >内部备注：{{ record.rejectionInternalNote }}</span>
          </template>
          <template v-else-if="column.key === 'createdAt'">
            {{ formatDate(record.createdAt) }}
          </template>
          <a-space v-else-if="column.key === 'actions'">
            <a-button
              v-if="canApproveSettlement && record.state === 'pending_approval'"
              size="small"
              type="primary"
              @click="openSettlementAction(record, 'approve')"
            >
              审批
            </a-button>
            <a-button
              v-if="canRejectSettlement && record.state === 'pending_approval'"
              danger
              size="small"
              @click="openSettlementAction(record, 'reject')"
            >
              驳回
            </a-button>
            <a-button
              v-if="canConfirmTransfer && record.state === 'approved'"
              size="small"
              type="primary"
              @click="openSettlementAction(record, 'confirm')"
            >
              人工确认打款
            </a-button>
            <a-button
              v-if="
                canCancelSettlement &&
                (record.state === 'pending_approval' ||
                  record.state === 'approved')
              "
              danger
              size="small"
              @click="openSettlementAction(record, 'cancel')"
            >
              撤销
            </a-button>
          </a-space>
        </template>
      </a-table>

      <a-divider>商户收款账户（安全摘要）</a-divider>
      <a-table
        :columns="destinationColumns"
        :data-source="destinations"
        :loading="loading"
        :pagination="false"
        row-key="id"
        :scroll="{ x: 1040 }"
        size="small"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'merchant'">
            {{ record.merchantDisplayName }}（{{ record.merchantNo }}）
          </template>
          <a-typography-text v-else-if="column.key === 'fingerprint'" code>
            {{ record.fingerprint }}
          </a-typography-text>
          <a-tag
            v-else-if="column.key === 'status'"
            :color="
              record.status === 'published'
                ? 'green'
                : record.status === 'rejected'
                  ? 'red'
                  : 'orange'
            "
          >
            {{ formatStatus(record.status) }}
          </a-tag>
          <template v-else-if="column.key === 'createdAt'">
            {{ formatDate(record.createdAt) }}
          </template>
        </template>
      </a-table>

      <a-divider>人工账务调整（不可变）</a-divider>
      <a-table
        :columns="adjustmentColumns"
        :data-source="adjustments"
        :loading="loading"
        :pagination="false"
        row-key="id"
        :scroll="{ x: 980 }"
        size="small"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'merchant'">
            {{ record.merchantDisplayName }}（{{ record.merchantNo }}）
          </template>
          <a-typography-text
            v-else-if="column.key === 'amount'"
            :type="record.signedAmountFen < 0 ? 'danger' : 'success'"
          >
            {{ record.signedAmountFen > 0 ? '+' : ''
            }}{{ formatFen(record.signedAmountFen) }}
          </a-typography-text>
          <template v-else-if="column.key === 'createdAt'">
            {{ formatDate(record.createdAt) }}
          </template>
        </template>
      </a-table>
    </a-card>

    <a-modal
      v-model:open="destinationCreateOpen"
      :confirm-loading="loading"
      title="新增商户收款账户"
      @ok="submitDestination"
    >
      <a-alert
        class="mb-4"
        show-icon
        type="warning"
        message="仅接受受控 Vault 引用与已核验指纹"
        description="页面不会保存或显示完整银行账号。具备配置权限即可提交，账户立即生效并写入审计；不会调用银行或转账接口。"
      />
      <a-form layout="vertical">
        <a-form-item label="商户">
          <a-select
            v-if="canReadMerchants"
            v-model:value="destinationForm.merchantId"
            show-search
            :options="
              merchants.map((item) => ({
                label: `${item.displayName}（${item.merchantNo}）`,
                value: item.id,
              }))
            "
          />
          <a-input
            v-else
            v-model:value="destinationForm.merchantId"
            placeholder="商户 UUID（当前角色无商户目录读取权限）"
          />
        </a-form-item>
        <a-form-item label="账户显示摘要">
          <a-input v-model:value="destinationForm.displayName" />
        </a-form-item>
        <a-form-item label="账户指纹（64 位十六进制）">
          <a-input v-model:value="destinationForm.destinationFingerprint" />
        </a-form-item>
        <a-form-item label="Vault 引用">
          <a-input
            v-model:value="destinationForm.destinationRef"
            placeholder="vault://settlement/merchant-destination"
          />
        </a-form-item>
        <a-form-item label="变更理由">
          <a-textarea v-model:value="destinationForm.reason" :rows="3" />
        </a-form-item>
      </a-form>
    </a-modal>

    <a-modal
      v-model:open="adjustmentCreateOpen"
      :confirm-loading="loading"
      title="人工账务调整"
      @ok="submitManualAdjustment"
    >
      <a-alert
        class="mb-4"
        show-icon
        type="warning"
        message="仅限超管或财务，且必须先完成当前会话 MFA 验证"
        description="正数增加商户可提现余额，负数减少余额；服务端写入不可变调整事实和审计记录，不修改订单金额、支付状态或结算申请。"
      />
      <a-form layout="vertical">
        <a-form-item label="商户">
          <a-select
            v-if="canReadMerchants"
            v-model:value="adjustmentForm.merchantId"
            show-search
            :options="
              merchants.map((item) => ({
                label: `${item.displayName}（${item.merchantNo}）`,
                value: item.id,
              }))
            "
          />
          <a-input
            v-else
            v-model:value="adjustmentForm.merchantId"
            placeholder="商户 UUID（当前角色无商户目录读取权限）"
          />
        </a-form-item>
        <a-form-item label="调整金额（分，正数增加、负数减少）">
          <a-input-number
            v-model:value="adjustmentForm.signedAmountFen"
            class="w-full"
            :precision="0"
          />
        </a-form-item>
        <a-form-item label="调整理由">
          <a-textarea v-model:value="adjustmentForm.reason" :rows="3" />
        </a-form-item>
        <a-form-item label="当前会话 MFA 验证码">
          <a-input-password
            v-model:value="adjustmentForm.mfaCode"
            :maxlength="6"
            inputmode="numeric"
          />
        </a-form-item>
      </a-form>
    </a-modal>

    <a-modal
      v-model:open="transferOpen"
      :confirm-loading="loading"
      :title="
        settlementAction === 'approve'
          ? '审批结算申请'
          : settlementAction === 'cancel'
            ? '撤销结算申请'
            : settlementAction === 'reject'
              ? '驳回结算申请'
              : '人工确认系统外打款'
      "
      @ok="submitTransferAction"
    >
      <a-alert
        v-if="settlementAction === 'approve'"
        class="mb-4"
        show-icon
        type="warning"
        message="审批后保留 12 小时撤销窗口"
        description="审批不会调用任何银行、代付或转账接口；该申请的冻结额度继续保留，直至撤销或人工确认。"
      />
      <a-alert
        v-else-if="settlementAction === 'cancel'"
        class="mb-4"
        show-icon
        type="error"
        message="撤销会立即释放冻结额度"
        description="待审批申请可撤销；已审批申请只能在审批后 12 小时内且不存在外部打款记录时撤销。"
      />
      <a-alert
        v-else-if="settlementAction === 'reject'"
        class="mb-4"
        show-icon
        type="error"
        message="驳回会立即释放冻结额度"
        description="仅待审批且无外部打款登记的申请可驳回。商户只能看到驳回理由；内部备注不会下发商户，原申请不能重新打开。"
      />
      <a-alert
        v-else
        class="mb-4"
        show-icon
        type="warning"
        message="人工确认无需凭证字段"
        description="仅在系统外已完成实际打款后确认。服务端从既有申请快照取得商户、金额和时间，记录当前处理人并写入审计。"
      />
      <a-form layout="vertical">
        <a-form-item
          v-if="settlementAction === 'cancel'"
          label="撤销理由"
          required
        >
          <a-textarea
            v-model:value="transferForm.reason"
            :maxlength="500"
            :rows="3"
          />
        </a-form-item>
        <template v-else-if="settlementAction === 'reject'">
          <a-form-item label="商户可见驳回理由" required>
            <a-textarea
              v-model:value="transferForm.reason"
              :maxlength="500"
              :rows="3"
            />
          </a-form-item>
          <a-form-item label="内部备注（不下发商户）">
            <a-textarea
              v-model:value="transferForm.internalNote"
              :maxlength="1000"
              :rows="3"
            />
          </a-form-item>
        </template>
      </a-form>
    </a-modal>
  </main>
</template>
