<script lang="ts" setup>
import type {
  ManageAgent,
  ManageMerchant,
  ManageMerchantApplication,
  ManageMerchantCredentials,
  ManageMerchantProduct,
} from '#/api';

import { computed, onMounted, reactive, ref } from 'vue';

import { useAccess } from '@vben/access';

import { message } from 'ant-design-vue';

import {
  assertRecentMfa,
  getManageMerchant,
  listManageAgents,
  listManageMerchantApplications,
  listManageMerchantProducts,
  listManageMerchants,
  onboardManageMerchant,
  recordPlatformManualAdjustment,
  revealManageMerchantCredentials,
  rotateManageMerchantCredentials,
  updateManageMerchant,
} from '#/api';
import {
  formatDate,
  formatFen,
  formatStatus,
  statusOptions,
} from '#/views/portal/format';

const { hasAccessByCodes } = useAccess();
const applications = ref<ManageMerchantApplication[]>([]);
const agents = ref<ManageAgent[]>([]);
const balanceAdjustmentForm = reactive({
  merchantId: '',
  mfaCode: '',
  reason: '',
  signedAmountFen: undefined as number | undefined,
});
const balanceAdjustmentOpen = ref(false);
const credentialAction = ref<'reveal' | 'rotate'>('reveal');
const credentialActionOpen = ref(false);
const credentialForm = reactive({ mfaCode: '' });
const credentialRevealOpen = ref(false);
const detail = ref<ManageMerchant>();
const detailOpen = ref(false);
const filters = reactive({
  merchantNo: '',
  status: undefined as ManageMerchant['status'] | undefined,
});
const loading = ref(false);
const merchants = ref<ManageMerchant[]>([]);
const merchantEditForm = reactive({
  agentId: undefined as string | undefined,
  displayName: '',
  merchantId: '',
});
const merchantEditOpen = ref(false);
const onboardingForm = reactive({
  displayName: '',
  loginName: '',
  mfaCode: '',
  password: '',
});
const onboardingOpen = ref(false);
const products = ref<ManageMerchantProduct[]>([]);
const revealedCredentials = ref<ManageMerchantCredentials>();
const selectedApplication = ref<ManageMerchantApplication>();
const pendingToggle = ref<{
  field: 'payoutEnabled' | 'status';
  merchant: ManageMerchant;
  value: boolean;
}>();
const toggleOpen = ref(false);
const canOnboard = computed(() => hasAccessByCodes(['merchant:write']));
const canAdjustBalance = computed(() =>
  hasAccessByCodes(['settlement:adjustment:write']),
);
const canEdit = computed(() => hasAccessByCodes(['merchant:write']));
const canRevealCredentials = computed(() =>
  hasAccessByCodes(['merchant:credential:read']),
);
const canRotateCredentials = computed(() =>
  hasAccessByCodes(['merchant:credential:rotate']),
);
const credentialActionTitle = computed(() =>
  credentialAction.value === 'reveal' ? '查看当前应用凭据' : '轮换应用凭据',
);
const columns = [
  { dataIndex: 'merchantNo', title: '商户号', width: 120 },
  { dataIndex: 'displayName', title: '商户名称', width: 220 },
  { key: 'agent', title: '所属代理', width: 220 },
  { key: 'status', title: '状态', width: 130 },
  { key: 'payoutEnabled', title: '代付权限', width: 140 },
  { key: 'balance', title: '可用余额', width: 150 },
  { key: 'createdAt', title: '开户时间（UTC+8）', width: 210 },
  { key: 'actions', fixed: 'right', title: '操作', width: 180 },
];

function clearRevealedCredentials() {
  revealedCredentials.value = undefined;
}

function closeCredentialAction() {
  credentialActionOpen.value = false;
  credentialForm.mfaCode = '';
  selectedApplication.value = undefined;
}

function resetOnboardingForm() {
  Object.assign(onboardingForm, {
    displayName: '',
    loginName: '',
    mfaCode: '',
    password: '',
  });
}

async function refresh() {
  loading.value = true;
  try {
    const response = await listManageMerchants({
      merchantNo: filters.merchantNo || undefined,
      status: filters.status,
    });
    merchants.value = response.items;
  } finally {
    loading.value = false;
  }
}

async function loadAgents() {
  const allAgents: ManageAgent[] = [];
  let afterAgentNo: string | undefined;
  do {
    const response = await listManageAgents({ afterAgentNo, limit: 100 });
    allAgents.push(...response.items);
    afterAgentNo = response.nextAfterAgentNo ?? undefined;
  } while (afterAgentNo);
  agents.value = allAgents;
}

function applyMerchantUpdate(updated: ManageMerchant) {
  merchants.value = merchants.value.map((merchant) =>
    merchant.id === updated.id ? updated : merchant,
  );
  if (detail.value?.id === updated.id) detail.value = updated;
}

function openMerchantEdit(merchant: ManageMerchant) {
  merchantEditForm.merchantId = merchant.id;
  merchantEditForm.displayName = merchant.displayName;
  merchantEditForm.agentId = merchant.agentNo
    ? agents.value.find((agent) => agent.agentNo === merchant.agentNo)?.id
    : undefined;
  merchantEditOpen.value = true;
}

async function submitMerchantEdit() {
  if (!merchantEditForm.merchantId || !merchantEditForm.displayName)
    throw new TypeError('请填写商户名称。');
  loading.value = true;
  try {
    const updated = await updateManageMerchant(merchantEditForm.merchantId, {
      agentId: merchantEditForm.agentId ?? null,
      displayName: merchantEditForm.displayName,
    });
    applyMerchantUpdate(updated);
    merchantEditOpen.value = false;
    message.success('商户名称和所属代理已实时生效。');
  } finally {
    loading.value = false;
  }
}

function requestMerchantSwitch(
  merchant: ManageMerchant,
  field: 'payoutEnabled' | 'status',
  value: boolean,
) {
  if (
    !canEdit.value ||
    (merchant.status !== 'active' && merchant.status !== 'suspended')
  )
    return;
  pendingToggle.value = { field, merchant, value };
  toggleOpen.value = true;
}

async function submitMerchantSwitch() {
  const pending = pendingToggle.value;
  if (!pending) throw new TypeError('请先选择要修改的开关。');
  loading.value = true;
  try {
    const updated = await updateManageMerchant(
      pending.merchant.id,
      pending.field === 'status'
        ? { status: pending.value ? 'active' : 'suspended' }
        : { payoutEnabled: pending.value },
    );
    applyMerchantUpdate(updated);
    toggleOpen.value = false;
    pendingToggle.value = undefined;
    message.success(
      pending.field === 'status'
        ? '商户状态已实时生效。'
        : '代付权限已实时生效。',
    );
  } finally {
    loading.value = false;
  }
}

function openBalanceAdjustment(merchant: ManageMerchant) {
  Object.assign(balanceAdjustmentForm, {
    merchantId: merchant.id,
    mfaCode: '',
    reason: '',
    signedAmountFen: undefined,
  });
  balanceAdjustmentOpen.value = true;
}

async function submitBalanceAdjustment() {
  if (
    !balanceAdjustmentForm.merchantId ||
    !balanceAdjustmentForm.reason ||
    balanceAdjustmentForm.signedAmountFen === undefined ||
    balanceAdjustmentForm.signedAmountFen === 0
  ) {
    throw new TypeError('请填写非零调整金额和调整原因。');
  }
  await assertRecentMfa(balanceAdjustmentForm.mfaCode);
  loading.value = true;
  try {
    await recordPlatformManualAdjustment(balanceAdjustmentForm.merchantId, {
      idempotencyKey: `merchant-list-adjustment:${crypto.randomUUID()}`,
      reason: balanceAdjustmentForm.reason,
      signedAmountFen: balanceAdjustmentForm.signedAmountFen,
    });
    const updated = await getManageMerchant(balanceAdjustmentForm.merchantId);
    applyMerchantUpdate(updated);
    balanceAdjustmentOpen.value = false;
    message.success('余额已调整，并已写入不可变内部账务流水。');
  } finally {
    loading.value = false;
  }
}

async function openDetail(merchant: ManageMerchant) {
  loading.value = true;
  try {
    const [merchantDetail, applicationResponse, productResponse] =
      await Promise.all([
        getManageMerchant(merchant.id),
        listManageMerchantApplications(merchant.id),
        listManageMerchantProducts(merchant.id),
      ]);
    detail.value = merchantDetail;
    applications.value = applicationResponse.items;
    products.value = productResponse.items;
    detailOpen.value = true;
  } finally {
    loading.value = false;
  }
}

async function onboardMerchant() {
  if (
    !onboardingForm.displayName ||
    !onboardingForm.loginName ||
    !onboardingForm.password
  ) {
    throw new TypeError('请完整填写商户名称、登录用户名和初始密码。');
  }
  await assertRecentMfa(onboardingForm.mfaCode);
  loading.value = true;
  try {
    const onboarded = await onboardManageMerchant({
      displayName: onboardingForm.displayName,
      loginName: onboardingForm.loginName,
      password: onboardingForm.password,
    });
    onboardingOpen.value = false;
    resetOnboardingForm();
    await refresh();
    await openDetail(onboarded.merchant);
    message.success(
      '商户已开户。商户号、App ID 和凭据已由服务端生成；商户首次登录必须绑定 MFA。',
    );
  } finally {
    loading.value = false;
  }
}

function openCredentialAction(
  application: ManageMerchantApplication,
  action: 'reveal' | 'rotate',
) {
  selectedApplication.value = application;
  credentialAction.value = action;
  credentialForm.mfaCode = '';
  credentialActionOpen.value = true;
}

async function submitCredentialAction() {
  if (!detail.value || !selectedApplication.value)
    throw new TypeError('请先选择一个商户应用。');
  await assertRecentMfa(credentialForm.mfaCode);
  loading.value = true;
  try {
    if (credentialAction.value === 'reveal') {
      revealedCredentials.value = await revealManageMerchantCredentials(
        detail.value.id,
        selectedApplication.value.id,
      );
      credentialActionOpen.value = false;
      credentialRevealOpen.value = true;
      credentialForm.mfaCode = '';
      message.warning('凭据仅在当前弹窗中显示；关闭后会从页面内存清除。');
    } else {
      await rotateManageMerchantCredentials(
        detail.value.id,
        selectedApplication.value.id,
      );
      credentialActionOpen.value = false;
      credentialForm.mfaCode = '';
      await openDetail(detail.value);
      message.success(
        '凭据已轮换，旧 API Key 已立即失效。请使用“查看凭据”在当前 MFA 会话中获取新的凭据。',
      );
    }
  } finally {
    loading.value = false;
  }
}

onMounted(async () => {
  await Promise.all([refresh(), loadAgents()]);
});
</script>

<template>
  <main class="p-5">
    <a-card :bordered="false" title="商户、应用与产品">
      <template #extra>
        <a-button
          v-if="canOnboard"
          type="primary"
          @click="onboardingOpen = true"
        >
          商户开户
        </a-button>
      </template>
      <a-alert
        class="mb-4"
        show-icon
        type="info"
        message="真实商户目录、开户与受控凭据操作"
        description="商户号即数字数据库 ID：优先随机分配 10000–19999，全部用尽后才分配六位号。名称、状态、代付权限和代理归属修改无需 MFA；余额调整仍要求 MFA 并只写入内部订单账务流水，不录入银行账单、票据或流水。"
      />
      <a-form class="mb-4" layout="inline" @submit.prevent="refresh">
        <a-form-item label="商户号">
          <a-input v-model:value="filters.merchantNo" placeholder="精确匹配" />
        </a-form-item>
        <a-form-item label="状态">
          <a-select
            v-model:value="filters.status"
            allow-clear
            class="min-w-32"
            :options="
              statusOptions(['pending', 'active', 'suspended', 'archived'])
            "
          />
        </a-form-item>
        <a-button html-type="submit" :loading="loading" type="primary">
          查询
        </a-button>
      </a-form>
      <a-table
        :columns="columns"
        :data-source="merchants"
        :loading="loading"
        :pagination="false"
        row-key="id"
        :scroll="{ x: 1440 }"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'agent'">
            {{
              record.agentNo
                ? `${record.agentNo} · ${record.agentDisplayName}`
                : '未绑定代理'
            }}
          </template>
          <a-space v-else-if="column.key === 'status'">
            <a-switch
              v-if="record.status === 'active' || record.status === 'suspended'"
              :checked="record.status === 'active'"
              :disabled="!canEdit || loading"
              checked-children="启用"
              un-checked-children="暂停"
              @change="
                (checked: boolean) =>
                  requestMerchantSwitch(record, 'status', checked)
              "
            />
            <a-tag
              v-else
              :color="record.status === 'active' ? 'green' : 'default'"
            >
              {{ formatStatus(record.status) }}
            </a-tag>
          </a-space>
          <a-switch
            v-else-if="column.key === 'payoutEnabled'"
            :checked="record.payoutEnabled"
            :disabled="
              !canEdit ||
              loading ||
              (record.status !== 'active' && record.status !== 'suspended')
            "
            checked-children="已启用"
            un-checked-children="未启用"
            @change="
              (checked: boolean) =>
                requestMerchantSwitch(record, 'payoutEnabled', checked)
            "
          />
          <a-space v-else-if="column.key === 'balance'">
            <span>{{ formatFen(record.availableAmountFen) }}</span>
          </a-space>
          <template v-else-if="column.key === 'createdAt'">
            {{ formatDate(record.createdAt) }}
          </template>
          <a-space v-else-if="column.key === 'actions'">
            <a-button size="small" @click="openDetail(record)">详情</a-button>
            <a-button
              v-if="canEdit"
              size="small"
              @click="openMerchantEdit(record)"
            >
              编辑
            </a-button>
            <a-button
              v-if="canAdjustBalance"
              size="small"
              @click="openBalanceAdjustment(record)"
            >
              调账
            </a-button>
          </a-space>
        </template>
      </a-table>
    </a-card>

    <a-drawer
      v-model:open="detailOpen"
      placement="right"
      size="large"
      title="商户详情"
    >
      <a-empty v-if="!detail" />
      <template v-else>
        <a-descriptions bordered :column="1" size="small">
          <a-descriptions-item label="商户号 / 名称">
            {{ detail.merchantNo }} ·
            {{ detail.displayName }}
          </a-descriptions-item>
          <a-descriptions-item label="状态">
            {{ formatStatus(detail.status) }}
          </a-descriptions-item>
          <a-descriptions-item label="所属代理">
            {{
              detail.agentNo
                ? `${detail.agentNo} · ${detail.agentDisplayName}`
                : '未绑定代理'
            }}
          </a-descriptions-item>
          <a-descriptions-item label="代付权限">
            {{
              detail.payoutEnabled ? '已启用（真实出款仍受通道门禁）' : '未启用'
            }}
          </a-descriptions-item>
          <a-descriptions-item label="可用余额">
            {{ formatFen(detail.availableAmountFen) }}
          </a-descriptions-item>
          <a-descriptions-item label="创建时间">
            {{ formatDate(detail.createdAt) }}
          </a-descriptions-item>
        </a-descriptions>
        <a-space class="mt-3" v-if="canEdit || canAdjustBalance">
          <a-button v-if="canEdit" @click="openMerchantEdit(detail)">
            编辑名称与所属代理
          </a-button>
          <a-button
            v-if="canAdjustBalance"
            @click="openBalanceAdjustment(detail)"
          >
            调整余额
          </a-button>
        </a-space>
        <a-divider>应用</a-divider>
        <a-table
          :data-source="applications"
          :pagination="false"
          row-key="id"
          size="small"
        >
          <a-table-column data-index="appId" title="App ID" />
          <a-table-column data-index="displayName" title="应用名称" />
          <a-table-column data-index="signingKeyVersion" title="签名密钥版本" />
          <a-table-column data-index="credentialVersion" title="凭据版本" />
          <a-table-column title="状态">
            <template #default="{ record }">
              {{ formatStatus(record.status) }}
            </template>
          </a-table-column>
          <a-table-column
            v-if="canRevealCredentials || canRotateCredentials"
            title="凭据操作"
            width="180"
          >
            <template #default="{ record }">
              <a-space>
                <a-button
                  v-if="canRevealCredentials"
                  size="small"
                  @click="openCredentialAction(record, 'reveal')"
                >
                  查看
                </a-button>
                <a-button
                  v-if="canRotateCredentials"
                  danger
                  size="small"
                  @click="openCredentialAction(record, 'rotate')"
                >
                  轮换
                </a-button>
              </a-space>
            </template>
          </a-table-column>
        </a-table>
        <a-divider>已配置产品与已发布费率</a-divider>
        <a-table
          :data-source="products"
          :pagination="false"
          row-key="id"
          size="small"
        >
          <a-table-column data-index="productCode" title="产品" />
          <a-table-column data-index="paymentMethod" title="方式" />
          <a-table-column title="金额范围">
            <template #default="{ record }">
              {{ formatFen(record.minAmountFen) }} —
              {{
                record.maxAmountFen === undefined
                  ? '未设上限'
                  : formatFen(record.maxAmountFen)
              }}
            </template>
          </a-table-column>
          <a-table-column title="当前已发布费率">
            <template #default="{ record }">
              <template v-if="record.pricing">
                v{{ record.pricing.version }} ·
                {{ record.pricing.merchantRateBps }} bps +
                {{ formatFen(record.pricing.merchantFixedFeeFen) }} ·
                {{ record.pricing.roundingMode }}
              </template>
              <template v-else>尚未发布</template>
            </template>
          </a-table-column>
        </a-table>
      </template>
    </a-drawer>

    <a-modal
      v-model:open="merchantEditOpen"
      :confirm-loading="loading"
      title="编辑商户"
      @ok="submitMerchantEdit"
    >
      <a-alert
        class="mb-4"
        show-icon
        type="info"
        message="仅可修改名称与所属代理"
        description="只能分配启用中的代理账号；保存后立即生效并写入不可变审计。"
      />
      <a-form layout="vertical">
        <a-form-item label="商户名称">
          <a-input
            v-model:value="merchantEditForm.displayName"
            :maxlength="160"
          />
        </a-form-item>
        <a-form-item label="所属代理">
          <a-select
            v-model:value="merchantEditForm.agentId"
            allow-clear
            placeholder="不绑定代理"
          >
            <a-select-option
              v-for="agent in agents"
              :key="agent.id"
              :disabled="agent.status !== 'active'"
              :value="agent.id"
            >
              {{ agent.agentNo }} · {{ agent.displayName }}（{{
                formatStatus(agent.status)
              }}）
            </a-select-option>
          </a-select>
        </a-form-item>
      </a-form>
    </a-modal>

    <a-modal
      v-model:open="toggleOpen"
      :confirm-loading="loading"
      :title="
        pendingToggle?.field === 'status'
          ? '确认切换商户状态'
          : '确认切换商户代付权限'
      "
      @ok="submitMerchantSwitch"
    >
      <a-alert
        class="mb-4"
        show-icon
        type="warning"
        message="变更会立即生效"
        :description="
          pendingToggle?.field === 'status'
            ? '暂停会立即撤销该商户已有控制台会话，并阻止后续登录和支付接口使用。'
            : '代付权限仅影响新的代付申请，通道固定 IP 与其他安全门禁仍会继续校验。'
        "
      />
      <a-form layout="vertical" />
    </a-modal>

    <a-modal
      v-model:open="balanceAdjustmentOpen"
      :confirm-loading="loading"
      title="调整商户余额"
      @ok="submitBalanceAdjustment"
    >
      <a-alert
        class="mb-4"
        show-icon
        type="warning"
        message="只产生内部账务流水"
        description="正数增加余额，负数减少余额。操作具备幂等键、不可变调整记录和审计，不录入银行账单、票据或外部流水。"
      />
      <a-form layout="vertical">
        <a-form-item label="调整金额（分）">
          <a-input-number
            v-model:value="balanceAdjustmentForm.signedAmountFen"
            :precision="0"
            class="w-full"
          />
        </a-form-item>
        <a-form-item label="调整原因">
          <a-textarea
            v-model:value="balanceAdjustmentForm.reason"
            :maxlength="500"
            :rows="3"
          />
        </a-form-item>
        <a-form-item label="当前会话 MFA 验证码">
          <a-input-password
            v-model:value="balanceAdjustmentForm.mfaCode"
            :maxlength="6"
            inputmode="numeric"
          />
        </a-form-item>
      </a-form>
    </a-modal>

    <a-modal
      v-model:open="onboardingOpen"
      :confirm-loading="loading"
      title="商户开户"
      @cancel="resetOnboardingForm"
      @ok="onboardMerchant"
    >
      <a-alert
        class="mb-4"
        show-icon
        type="warning"
        message="开户将立即创建可登录商户账号"
        description="商户号、App ID、API Key 和 MD5 签名密钥由服务端自动生成并加密保存；商户首次登录必须绑定 MFA。原始密钥不会在开户响应中显示。"
      />
      <a-form layout="vertical">
        <a-form-item label="商户名称">
          <a-input
            v-model:value="onboardingForm.displayName"
            :maxlength="160"
          />
        </a-form-item>
        <a-form-item label="商户登录用户名">
          <a-input
            v-model:value="onboardingForm.loginName"
            placeholder="3-96 位字母、数字、._-"
          />
        </a-form-item>
        <a-form-item label="商户初始密码">
          <a-input-password
            v-model:value="onboardingForm.password"
            placeholder="至少 12 位，含大写、小写和数字"
          />
        </a-form-item>
        <a-form-item label="当前会话 MFA 验证码">
          <a-input-password
            v-model:value="onboardingForm.mfaCode"
            :maxlength="6"
            inputmode="numeric"
          />
        </a-form-item>
      </a-form>
    </a-modal>

    <a-modal
      v-model:open="credentialActionOpen"
      :confirm-loading="loading"
      :title="credentialActionTitle"
      @cancel="closeCredentialAction"
      @ok="submitCredentialAction"
    >
      <a-alert
        class="mb-4"
        show-icon
        :type="credentialAction === 'rotate' ? 'error' : 'warning'"
        :message="
          credentialAction === 'rotate'
            ? '高风险操作：立即使旧 API Key 失效'
            : '高敏操作：显示当前应用凭据'
        "
        :description="
          credentialAction === 'rotate'
            ? '轮换会原子替换 API Key 与 MD5 签名密钥；旧 API Key 立即无法鉴权。操作无审批流，但要求近期 MFA 并写入不可变审计。'
            : '凭据仅在随后的一次性弹窗中显示，不会写入列表、详情、日志或浏览器持久化存储。'
        "
      />
      <a-form layout="vertical">
        <a-form-item label="当前会话 MFA 验证码">
          <a-input-password
            v-model:value="credentialForm.mfaCode"
            :maxlength="6"
            inputmode="numeric"
          />
        </a-form-item>
      </a-form>
    </a-modal>

    <a-modal
      v-model:open="credentialRevealOpen"
      :footer="null"
      destroy-on-close
      title="一次性显示应用凭据"
      @after-close="clearRevealedCredentials"
    >
      <a-alert
        class="mb-4"
        show-icon
        type="error"
        message="请在安全渠道交付，关闭弹窗后页面将清除原始凭据"
        description="不要截图、复制到工单、聊天群或浏览器持久化存储。此次查看已写入不可变审计。"
      />
      <a-descriptions
        v-if="revealedCredentials"
        bordered
        :column="1"
        size="small"
      >
        <a-descriptions-item label="App ID">
          {{ revealedCredentials.application.appId }}
        </a-descriptions-item>
        <a-descriptions-item label="API Key">
          <a-textarea
            :auto-size="{ minRows: 2 }"
            readonly
            :value="revealedCredentials.apiKey"
          />
        </a-descriptions-item>
        <a-descriptions-item label="签名算法">
          {{ revealedCredentials.signing.algorithm.toUpperCase() }} ·
          {{ revealedCredentials.signing.version }}
        </a-descriptions-item>
        <a-descriptions-item label="MD5 签名密钥">
          <a-textarea
            :auto-size="{ minRows: 2 }"
            readonly
            :value="revealedCredentials.signing.key"
          />
        </a-descriptions-item>
      </a-descriptions>
    </a-modal>
  </main>
</template>
