<script lang="ts" setup>
import type {
  ChannelPartnerRecord,
  ChannelRateVersionRecord,
  ChannelRecord,
  SupplierConnectionVersionRecord,
  SupplierRecord,
} from '#/api/payment-platform';

import { computed, onMounted, reactive, ref } from 'vue';

import { useAccess } from '@vben/access';

import { message } from 'ant-design-vue';

import {
  createChannel,
  createChannelPartner,
  listChannelPartners,
  listChannelRateVersions,
  listChannels,
  listSupplierConnectionVersions,
  listSuppliers,
  submitChannelRateVersion,
} from '#/api/payment-platform';
import { formatStatus } from '#/views/portal/format';

const { hasAccessByCodes } = useAccess();
const canConfigure = computed(() => hasAccessByCodes(['channel:configure']));
const channels = ref<ChannelRecord[]>([]);
const channelPartners = ref<ChannelPartnerRecord[]>([]);
const connectionVersions = ref<SupplierConnectionVersionRecord[]>([]);
const loading = ref(false);
const selectedChannelId = ref<string>();
const suppliers = ref<SupplierRecord[]>([]);
const versions = ref<ChannelRateVersionRecord[]>([]);
const channelCreateOpen = ref(false);
const channelPartnerCreateOpen = ref(false);
const rateVersionCreateOpen = ref(false);

const channelPartnerForm = reactive({ displayName: '', reason: '' });
const channelForm = reactive({
  agentOperatingFixedFeeFen: 0,
  agentOperatingRateBps: 0,
  amountRuleType: 'range' as 'fixed' | 'range',
  channelCode: '',
  channelPartnerId: '',
  costFixedFeeFen: 0,
  costRateBps: 0,
  credentialRef: '',
  displayName: '',
  externalChannelCode: '',
  fixedAmountsFenText: '',
  maxAmountFen: 0,
  merchantOperatingFixedFeeFen: undefined as number | undefined,
  merchantOperatingRateBps: undefined as number | undefined,
  minAmountFen: 0,
  reason: '',
  supplierConnectionVersionId: '',
  supplierId: '',
});
const rateForm = reactive({
  agentOperatingFixedFeeFen: 0,
  agentOperatingRateBps: 0,
  amountRuleType: 'range' as 'fixed' | 'range',
  costFixedFeeFen: 0,
  costRateBps: 0,
  credentialRef: '',
  fixedAmountsFenText: '',
  maxAmountFen: 0,
  merchantOperatingFixedFeeFen: undefined as number | undefined,
  merchantOperatingRateBps: undefined as number | undefined,
  minAmountFen: 0,
  reason: '',
  supplierConnectionVersionId: '',
});

const selectedChannel = computed(() =>
  channels.value.find((channel) => channel.id === selectedChannelId.value),
);
const activeConnectionOptions = computed(() =>
  connectionVersions.value
    .filter((version) => version.status === 'published')
    .map((version) => ({
      label: `v${version.version} · ${version.orderEndpoint}`,
      value: version.id,
    })),
);
const supplierOptions = computed(() =>
  suppliers.value.map((supplier) => ({
    label: `${supplier.displayName} (${supplier.supplierCode})`,
    value: supplier.id,
  })),
);
const channelPartnerOptions = computed(() =>
  channelPartners.value
    .filter((partner) => partner.status === 'active')
    .map((partner) => ({
      label: `${partner.displayName} (${partner.channelPartnerNo})`,
      value: partner.id,
    })),
);

function formatFen(value: number) {
  return `¥${(value / 100).toFixed(2)}`;
}
function formatAmountRule(version: ChannelRateVersionRecord) {
  return version.amountRuleType === 'fixed'
    ? `固定金额：${version.fixedAmountsFen.map(formatFen).join('、')}`
    : `金额范围：${formatFen(version.minAmountFen ?? 0)} — ${formatFen(version.maxAmountFen ?? 0)}`;
}

function resetRateForm(
  form: typeof channelForm | typeof rateForm,
  connectionVersionId = '',
) {
  Object.assign(form, {
    agentOperatingFixedFeeFen: 0,
    agentOperatingRateBps: 0,
    amountRuleType: 'range',
    costFixedFeeFen: 0,
    costRateBps: 0,
    credentialRef: '',
    fixedAmountsFenText: '',
    maxAmountFen: 0,
    merchantOperatingFixedFeeFen: undefined,
    merchantOperatingRateBps: undefined,
    minAmountFen: 0,
    reason: '',
    supplierConnectionVersionId: connectionVersionId,
  });
}

function resetChannelForm() {
  Object.assign(channelForm, {
    channelCode: '',
    channelPartnerId: channelPartnerOptions.value[0]?.value ?? '',
    displayName: '',
    externalChannelCode: '',
    supplierId: suppliers.value[0]?.id ?? '',
  });
  resetRateForm(channelForm);
}

function parseFixedAmounts(value: string): number[] | undefined {
  const amounts = value
    .split(/[,，\s]+/)
    .filter(Boolean)
    .map(Number);
  if (
    amounts.length === 0 ||
    amounts.some((amount) => !Number.isSafeInteger(amount) || amount <= 0)
  ) {
    message.error('固定金额必须是至少一个正整数分，使用逗号或空格分隔。');
    return undefined;
  }
  if (new Set(amounts).size !== amounts.length) {
    message.error('固定金额不能重复。');
    return undefined;
  }
  return amounts;
}

function buildRateInput(form: typeof channelForm | typeof rateForm) {
  if (
    form.merchantOperatingRateBps === undefined ||
    form.merchantOperatingFixedFeeFen === undefined
  ) {
    message.error(
      '请填写运营费率及运营固定费用；它们决定商户端未来订单的手续费。',
    );
    return undefined;
  }
  const common = {
    agentOperatingFixedFeeFen: form.agentOperatingFixedFeeFen,
    agentOperatingRateBps: form.agentOperatingRateBps,
    costFixedFeeFen: form.costFixedFeeFen,
    costRateBps: form.costRateBps,
    credentialRef: form.credentialRef,
    merchantOperatingFixedFeeFen: form.merchantOperatingFixedFeeFen,
    merchantOperatingRateBps: form.merchantOperatingRateBps,
    reason: form.reason,
    supplierConnectionVersionId: form.supplierConnectionVersionId,
  };
  if (form.amountRuleType === 'fixed') {
    const fixedAmountsFen = parseFixedAmounts(form.fixedAmountsFenText);
    return fixedAmountsFen
      ? { ...common, amountRuleType: 'fixed' as const, fixedAmountsFen }
      : undefined;
  }
  return {
    ...common,
    amountRuleType: 'range' as const,
    maxAmountFen: form.maxAmountFen,
    minAmountFen: form.minAmountFen,
  };
}

async function loadConnectionVersions(supplierId: string) {
  if (!supplierId) {
    connectionVersions.value = [];
    return;
  }
  const response = await listSupplierConnectionVersions(supplierId);
  connectionVersions.value = response.items;
}

async function loadVersions() {
  if (!selectedChannelId.value) {
    versions.value = [];
    return;
  }
  const response = await listChannelRateVersions(selectedChannelId.value);
  versions.value = response.items;
}

async function refresh() {
  loading.value = true;
  try {
    const [supplierResponse, partnerResponse, channelResponse] =
      await Promise.all([
        listSuppliers(),
        listChannelPartners(),
        listChannels(),
      ]);
    suppliers.value = supplierResponse.items;
    channelPartners.value = partnerResponse.items;
    channels.value = channelResponse.items;
    if (
      !channels.value.some((channel) => channel.id === selectedChannelId.value)
    )
      selectedChannelId.value = channels.value[0]?.id;
    await loadVersions();
  } finally {
    loading.value = false;
  }
}

async function selectChannel(channelId: string) {
  selectedChannelId.value = channelId;
  await loadVersions();
}

async function openChannelCreate() {
  resetChannelForm();
  await loadConnectionVersions(channelForm.supplierId);
  channelForm.supplierConnectionVersionId =
    activeConnectionOptions.value[0]?.value ?? '';
  channelCreateOpen.value = true;
}

async function changeChannelSupplier() {
  await loadConnectionVersions(channelForm.supplierId);
  channelForm.supplierConnectionVersionId =
    activeConnectionOptions.value[0]?.value ?? '';
}

function openChannelPartnerCreate() {
  Object.assign(channelPartnerForm, { displayName: '', reason: '' });
  channelPartnerCreateOpen.value = true;
}

async function submitChannelPartner() {
  const partner = await createChannelPartner(channelPartnerForm);
  message.success('渠道商已创建；账户登录信息不在此页面生成。');
  channelPartnerCreateOpen.value = false;
  await refresh();
  channelForm.channelPartnerId = partner.id;
}

async function submitChannel() {
  const rate = buildRateInput(channelForm);
  if (!rate) return;
  const channel = await createChannel({
    ...rate,
    channelCode: channelForm.channelCode,
    channelPartnerId: channelForm.channelPartnerId,
    displayName: channelForm.displayName,
    externalChannelCode: channelForm.externalChannelCode,
    supplierId: channelForm.supplierId,
  });
  message.success('业务通道及首个费率版本已原子创建并写入审计记录。');
  channelCreateOpen.value = false;
  selectedChannelId.value = channel.id;
  await refresh();
}

async function openRateVersionCreate() {
  if (!selectedChannel.value) return;
  await loadConnectionVersions(selectedChannel.value.supplierId);
  resetRateForm(rateForm, activeConnectionOptions.value[0]?.value ?? '');
  rateVersionCreateOpen.value = true;
}

async function submitRateVersion() {
  if (!selectedChannelId.value) return;
  const rate = buildRateInput(rateForm);
  if (!rate) return;
  await submitChannelRateVersion(selectedChannelId.value, rate);
  message.success('新费率版本已立即生效，并已写入审计记录。');
  rateVersionCreateOpen.value = false;
  await loadVersions();
}

onMounted(refresh);
</script>

<template>
  <main class="p-5">
    <a-card :bordered="false" title="业务通道与费率">
      <template #extra>
        <a-space>
          <a-button :loading="loading" @click="refresh">刷新</a-button>
          <a-button
            v-if="canConfigure"
            :disabled="suppliers.length === 0"
            type="primary"
            @click="openChannelCreate"
          >
            新建业务通道
          </a-button>
          <a-button v-if="canConfigure" @click="openChannelPartnerCreate">
            新建渠道商
          </a-button>
          <a-button
            v-if="canConfigure"
            :disabled="!selectedChannelId"
            type="primary"
            @click="openRateVersionCreate"
          >
            新增费率版本
          </a-button>
        </a-space>
      </template>
      <a-alert
        class="mb-4"
        show-icon
        type="info"
        message="供应商 → 业务通道 → 不可变费率版本"
        description="每个业务通道均归属一个渠道商，并在创建时由服务端原子生成内部路由记录。门户不展示、也不能操作“子账号”；凭据仅以 Vault 引用提交且永不回显。"
      />
      <a-descriptions
        v-if="selectedChannel"
        class="mb-4"
        bordered
        :column="{ lg: 3, md: 2, sm: 1, xs: 1 }"
        size="small"
      >
        <a-descriptions-item label="业务通道">
          {{ selectedChannel.displayName }}（{{ selectedChannel.channelCode }}）
        </a-descriptions-item>
        <a-descriptions-item label="供应商外部编码">
          {{ selectedChannel.externalChannelCode }}
        </a-descriptions-item>
        <a-descriptions-item label="渠道商">
          {{ selectedChannel.channelPartnerDisplayName ?? '历史未归属' }}
        </a-descriptions-item>
        <a-descriptions-item label="状态">
          <a-tag
            :color="selectedChannel.status === 'active' ? 'green' : 'default'"
          >
            {{ formatStatus(selectedChannel.status) }}
          </a-tag>
        </a-descriptions-item>
      </a-descriptions>
      <a-row :gutter="16">
        <a-col :lg="8" :xs="24">
          <a-card size="small" title="业务通道">
            <a-list :data-source="channels" :loading="loading" size="small">
              <template #renderItem="{ item }">
                <a-list-item
                  class="cursor-pointer"
                  :class="{ 'bg-blue-50': item.id === selectedChannelId }"
                  @click="selectChannel(item.id)"
                >
                  <a-list-item-meta
                    :description="`${item.channelPartnerDisplayName ?? '历史未归属'} · ${item.externalChannelCode}`"
                    :title="`${item.displayName} · ${formatStatus(item.status)}`"
                  />
                </a-list-item>
              </template>
            </a-list>
          </a-card>
        </a-col>
        <a-col :lg="16" :xs="24">
          <a-card size="small" title="不可变费率版本">
            <a-empty
              v-if="!selectedChannelId"
              description="请选择业务通道"
            /><a-list v-else :data-source="versions" size="small">
              <template #renderItem="{ item }">
                <a-list-item>
                  <a-list-item-meta>
                    <template #title>
                      版本 {{ item.version }} ·
                      <a-tag
                        :color="
                          item.status === 'published'
                            ? 'green'
                            : item.status === 'draft'
                              ? 'orange'
                              : 'red'
                        "
                      >
                        {{ formatStatus(item.status) }}
                      </a-tag>
</template><template #description>
                      <span>{{ formatAmountRule(item) }}</span><br />商户运营费：{{
                        item.merchantOperatingRateBps ?? '历史配置'
                      }}
                      bps{{
                        item.merchantOperatingFixedFeeFen === null
                          ? ''
                          : ` + ${formatFen(item.merchantOperatingFixedFeeFen)}`
                      }}<br />渠道成本：{{ item.costRateBps }} bps +
                      {{ formatFen(item.costFixedFeeFen) }}<br />代理运营费：{{
                        item.agentOperatingRateBps
                      }}
                      bps +
                      {{ formatFen(item.agentOperatingFixedFeeFen) }}
                    </template>
                  </a-list-item-meta>
                </a-list-item>
              </template>
            </a-list>
          </a-card>
        </a-col>
      </a-row>
      <a-empty
        v-if="suppliers.length === 0"
        class="mt-4"
        description="请先在“供应商与对接版本”创建已启用供应商。"
      />
    </a-card>

    <a-modal
      v-model:open="channelCreateOpen"
      :confirm-loading="loading"
      title="新建业务通道"
      width="720px"
      @ok="submitChannel"
    >
      <a-form layout="vertical">
        <a-form-item label="供应商">
          <a-select
            v-model:value="channelForm.supplierId"
            :options="supplierOptions"
            @change="changeChannelSupplier"
          />
        </a-form-item>
        <a-form-item label="归属渠道商">
          <a-select
            v-model:value="channelForm.channelPartnerId"
            :options="channelPartnerOptions"
            placeholder="先选择或新建渠道商"
          />
        </a-form-item>
        <a-form-item label="通道编码">
          <a-input
            v-model:value="channelForm.channelCode"
            placeholder="例如 alipay-scan"
          />
        </a-form-item>
        <a-form-item label="通道名称">
          <a-input v-model:value="channelForm.displayName" />
        </a-form-item>
        <a-form-item label="供应商外部编码">
          <a-input v-model:value="channelForm.externalChannelCode" />
        </a-form-item>
        <a-alert
          class="mb-4"
          show-icon
          type="warning"
          message="版本不可修改或删除"
          description="商户运营费率必须严格大于渠道成本费率与代理费率之和；服务端会再次校验。"
        />
        <a-form-item label="已发布供应商连接版本">
          <a-select
            v-model:value="channelForm.supplierConnectionVersionId"
            :options="activeConnectionOptions"
            placeholder="选择已发布连接版本"
          />
        </a-form-item>
        <a-form-item label="凭据 Vault 引用">
          <a-input
            v-model:value="channelForm.credentialRef"
            placeholder="vault://channel/production-account"
          />
        </a-form-item>
        <a-form-item label="金额规则">
          <a-radio-group v-model:value="channelForm.amountRuleType">
            <a-radio value="range">范围</a-radio><a-radio value="fixed">固定金额</a-radio>
          </a-radio-group>
        </a-form-item>
        <template v-if="channelForm.amountRuleType === 'range'">
          <div class="grid grid-cols-1 gap-x-3 md:grid-cols-2">
            <a-form-item label="最小金额（分）">
              <a-input-number
                v-model:value="channelForm.minAmountFen"
                :min="1"
                class="w-full"
              />
</a-form-item><a-form-item label="最大金额（分）">
              <a-input-number
                v-model:value="channelForm.maxAmountFen"
                :min="1"
                class="w-full"
              />
            </a-form-item>
          </div>
        </template>
        <a-form-item v-else label="固定金额（分）">
          <a-input
            v-model:value="channelForm.fixedAmountsFenText"
            placeholder="例如 1000, 5000, 10000"
          />
        </a-form-item>
        <div class="grid grid-cols-1 gap-x-3 md:grid-cols-2">
          <a-form-item label="商户运营费率（bps）">
            <a-input-number
              v-model:value="channelForm.merchantOperatingRateBps"
              :max="10000"
              :min="0"
              class="w-full"
              placeholder="必填，例如 1800"
            />
</a-form-item><a-form-item label="商户运营固定费（分）">
            <a-input-number
              v-model:value="channelForm.merchantOperatingFixedFeeFen"
              :min="0"
              class="w-full"
              placeholder="必填，通常为 0"
            />
          </a-form-item>
        </div>
        <div class="grid grid-cols-1 gap-x-3 md:grid-cols-2">
          <a-form-item label="渠道成本费率（bps）">
            <a-input-number
              v-model:value="channelForm.costRateBps"
              :max="10000"
              :min="0"
              class="w-full"
            />
</a-form-item><a-form-item label="渠道固定成本（分）">
            <a-input-number
              v-model:value="channelForm.costFixedFeeFen"
              :min="0"
              class="w-full"
            />
          </a-form-item>
        </div>
        <div class="grid grid-cols-1 gap-x-3 md:grid-cols-2">
          <a-form-item label="代理运营费率（bps）">
            <a-input-number
              v-model:value="channelForm.agentOperatingRateBps"
              :max="10000"
              :min="0"
              class="w-full"
            />
</a-form-item><a-form-item label="代理固定运营费（分）">
            <a-input-number
              v-model:value="channelForm.agentOperatingFixedFeeFen"
              :min="0"
              class="w-full"
            />
          </a-form-item>
        </div>
        <a-form-item label="变更理由">
          <a-textarea v-model:value="channelForm.reason" :rows="3" />
        </a-form-item>
      </a-form>
    </a-modal>

    <a-modal
      v-model:open="channelPartnerCreateOpen"
      :confirm-loading="loading"
      title="新建渠道商"
      @ok="submitChannelPartner"
    >
      <a-alert
        class="mb-4"
        show-icon
        type="info"
        message="仅创建渠道商业务主体"
        description="此处不创建登录账户或密码；渠道端登录身份由独立权限配置流程处理。"
      /><a-form layout="vertical">
        <a-form-item label="渠道商名称">
          <a-input
            v-model:value="channelPartnerForm.displayName"
          />
</a-form-item><a-form-item label="创建理由">
          <a-textarea v-model:value="channelPartnerForm.reason" :rows="3" />
        </a-form-item>
      </a-form>
    </a-modal>

    <a-modal
      v-model:open="rateVersionCreateOpen"
      :confirm-loading="loading"
      title="新增业务通道费率版本"
      width="720px"
      @ok="submitRateVersion"
    >
      <a-form layout="vertical">
        <a-form-item label="业务通道">
          <a-input
            :value="selectedChannel?.displayName"
            disabled
          />
</a-form-item><a-alert
          class="mb-4"
          show-icon
          type="warning"
          message="版本不可修改或删除"
          description="商户运营费率必须严格大于渠道成本费率与代理费率之和；服务端会再次校验。"
        /><a-form-item label="已发布供应商连接版本">
          <a-select
            v-model:value="rateForm.supplierConnectionVersionId"
            :options="activeConnectionOptions"
            placeholder="选择已发布连接版本"
          />
</a-form-item><a-form-item label="凭据 Vault 引用">
          <a-input
            v-model:value="rateForm.credentialRef"
            placeholder="vault://channel/production-account"
          />
</a-form-item><a-form-item label="金额规则">
          <a-radio-group v-model:value="rateForm.amountRuleType">
            <a-radio value="range">范围</a-radio><a-radio value="fixed">固定金额</a-radio>
          </a-radio-group>
</a-form-item><template v-if="rateForm.amountRuleType === 'range'">
          <div class="grid grid-cols-1 gap-x-3 md:grid-cols-2">
            <a-form-item label="最小金额（分）">
              <a-input-number
                v-model:value="rateForm.minAmountFen"
                :min="1"
                class="w-full"
              />
</a-form-item><a-form-item label="最大金额（分）">
              <a-input-number
                v-model:value="rateForm.maxAmountFen"
                :min="1"
                class="w-full"
              />
            </a-form-item>
          </div>
</template><a-form-item v-else label="固定金额（分）">
          <a-input
            v-model:value="rateForm.fixedAmountsFenText"
            placeholder="例如 1000, 5000, 10000"
          />
        </a-form-item>
        <div class="grid grid-cols-1 gap-x-3 md:grid-cols-2">
          <a-form-item label="商户运营费率（bps）">
            <a-input-number
              v-model:value="rateForm.merchantOperatingRateBps"
              :max="10000"
              :min="0"
              class="w-full"
              placeholder="必填，例如 1800"
            />
</a-form-item><a-form-item label="商户运营固定费（分）">
            <a-input-number
              v-model:value="rateForm.merchantOperatingFixedFeeFen"
              :min="0"
              class="w-full"
              placeholder="必填，通常为 0"
            />
          </a-form-item>
        </div>
        <div class="grid grid-cols-1 gap-x-3 md:grid-cols-2">
          <a-form-item label="渠道成本费率（bps）">
            <a-input-number
              v-model:value="rateForm.costRateBps"
              :max="10000"
              :min="0"
              class="w-full"
            />
</a-form-item><a-form-item label="渠道固定成本（分）">
            <a-input-number
              v-model:value="rateForm.costFixedFeeFen"
              :min="0"
              class="w-full"
            />
          </a-form-item>
        </div>
        <div class="grid grid-cols-1 gap-x-3 md:grid-cols-2">
          <a-form-item label="代理运营费率（bps）">
            <a-input-number
              v-model:value="rateForm.agentOperatingRateBps"
              :max="10000"
              :min="0"
              class="w-full"
            />
</a-form-item><a-form-item label="代理固定运营费（分）">
            <a-input-number
              v-model:value="rateForm.agentOperatingFixedFeeFen"
              :min="0"
              class="w-full"
            />
          </a-form-item>
        </div>
        <a-form-item label="变更理由">
          <a-textarea v-model:value="rateForm.reason" :rows="3" />
        </a-form-item>
      </a-form>
    </a-modal>
  </main>
</template>
