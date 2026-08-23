<script lang="ts" setup>
import type {
  SupplierConnectionVersionRecord,
  SupplierRecord,
} from '#/api/payment-platform';

import { computed, onMounted, reactive, ref } from 'vue';

import { useAccess } from '@vben/access';

import { message } from 'ant-design-vue';

import {
  activateSupplierConnectionVersion,
  createSupplier,
  listSupplierConnectionVersions,
  listSuppliers,
  submitSupplierConnectionVersion,
  suspendSupplier,
} from '#/api/payment-platform';
import { formatDate, formatStatus } from '#/views/portal/format';

const { hasAccessByCodes } = useAccess();
const canConfigure = computed(() => hasAccessByCodes(['channel:configure']));
const canActivate = computed(() => hasAccessByCodes(['channel:activate']));
const connections = ref<SupplierConnectionVersionRecord[]>([]);
const createOpen = ref(false);
const loading = ref(false);
const selectedSupplierId = ref<string>();
const suppliers = ref<SupplierRecord[]>([]);
const submitOpen = ref(false);
const activationOpen = ref(false);
const selectedConnection = ref<SupplierConnectionVersionRecord>();
const suspendOpen = ref(false);
const createForm = reactive({ displayName: '', reason: '', supplierCode: '' });
const connectionForm = reactive({
  callbackSourceIps: '',
  credentialRef: '',
  integrationProfileJson: '',
  orderEndpoint: '',
  queryEndpoint: '',
  reason: '',
});
const activationForm = reactive({ reason: '' });
const suspendForm = reactive({ reason: '' });
const supplierColumns = [
  { dataIndex: 'supplierCode', title: '供应商编码', width: 180 },
  { dataIndex: 'displayName', title: '供应商名称', width: 250 },
  { key: 'status', title: '状态', width: 120 },
];
const connectionColumns = [
  { dataIndex: 'version', title: '版本', width: 90 },
  { key: 'endpoints', title: '已审核端点', width: 360 },
  { dataIndex: 'profileChecksum', title: '配置校验值', width: 220 },
  { key: 'callbackIps', title: '回调固定 IP', width: 240 },
  { key: 'status', title: '状态', width: 120 },
  { key: 'createdAt', title: '提交时间（UTC+8）', width: 220 },
  { key: 'actions', fixed: 'right', title: '操作', width: 160 },
];

function selectSupplier(supplierId: string) {
  selectedSupplierId.value = supplierId;
  void refreshConnections();
}

function supplierRow(supplier: SupplierRecord) {
  return { onClick: () => selectSupplier(supplier.id) };
}

function supplierRowClass(supplier: SupplierRecord) {
  return supplier.id === selectedSupplierId.value ? 'bg-blue-50' : '';
}

async function refresh() {
  loading.value = true;
  try {
    const response = await listSuppliers();
    suppliers.value = response.items;
    if (
      !suppliers.value.some(
        (supplier) => supplier.id === selectedSupplierId.value,
      )
    ) {
      selectedSupplierId.value = suppliers.value[0]?.id;
    }
    await refreshConnections();
  } finally {
    loading.value = false;
  }
}

async function refreshConnections() {
  connections.value = [];
  if (!selectedSupplierId.value) return;
  loading.value = true;
  try {
    const response = await listSupplierConnectionVersions(
      selectedSupplierId.value,
    );
    connections.value = response.items;
  } finally {
    loading.value = false;
  }
}

async function submitSupplier() {
  await createSupplier({
    displayName: createForm.displayName,
    reason: createForm.reason,
    supplierCode: createForm.supplierCode,
  });
  message.success('供应商已创建并写入审计记录。');
  createOpen.value = false;
  Object.assign(createForm, { displayName: '', reason: '', supplierCode: '' });
  await refresh();
}

async function submitConnection() {
  if (!selectedSupplierId.value) return;
  let integrationProfile: Record<string, unknown>;
  try {
    const parsed = JSON.parse(connectionForm.integrationProfileJson) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new TypeError('配置必须是 JSON 对象。');
    }
    integrationProfile = parsed as Record<string, unknown>;
  } catch (error) {
    message.error(
      error instanceof Error ? error.message : '对接配置 JSON 无法解析。',
    );
    return;
  }
  const callbackSourceIps = connectionForm.callbackSourceIps
    .split(/[\n,]+/)
    .map((value) => value.trim())
    .filter(Boolean);
  if (callbackSourceIps.length === 0) {
    message.error('请至少填写一个代理回调固定 IP；不接受网段或泛 IP。');
    return;
  }
  await submitSupplierConnectionVersion(selectedSupplierId.value, {
    callbackSourceIps,
    credentialRef: connectionForm.credentialRef,
    integrationProfile,
    orderEndpoint: connectionForm.orderEndpoint,
    queryEndpoint: connectionForm.queryEndpoint,
    reason: connectionForm.reason,
  });
  message.success('对接版本已保存为关闭状态草稿，需超管或运维手动启用。');
  submitOpen.value = false;
  Object.assign(connectionForm, {
    callbackSourceIps: '',
    credentialRef: '',
    integrationProfileJson: '',
    orderEndpoint: '',
    queryEndpoint: '',
    reason: '',
  });
  await refreshConnections();
}

function openActivation(connection: SupplierConnectionVersionRecord) {
  selectedConnection.value = connection;
  Object.assign(activationForm, { reason: '' });
  activationOpen.value = true;
}

async function activateConnection() {
  if (!selectedSupplierId.value || !selectedConnection.value) return;
  await activateSupplierConnectionVersion(
    selectedSupplierId.value,
    selectedConnection.value.version,
    activationForm.reason,
  );
  message.success('代理通道已启用，并已写入审计记录。');
  activationOpen.value = false;
  await refresh();
}

async function suspendSelectedSupplier() {
  if (!selectedSupplierId.value) return;
  await suspendSupplier(selectedSupplierId.value, suspendForm.reason);
  message.success('代理通道已关闭；固定 IP 回调会立即被拒绝。');
  suspendOpen.value = false;
  await refresh();
}

onMounted(refresh);
</script>

<template>
  <main class="p-5">
    <a-card :bordered="false" title="供应商与对接版本">
      <template #extra>
        <a-space>
          <a-button :loading="loading" @click="refresh">刷新</a-button>
          <a-button
            v-if="canConfigure"
            type="primary"
            @click="createOpen = true"
          >
            新建供应商
          </a-button>
          <a-button
            v-if="canConfigure"
            :disabled="!selectedSupplierId"
            type="primary"
            @click="submitOpen = true"
          >
            配置固定 IP 草稿
          </a-button>
          <a-button
            v-if="canActivate && selectedSupplierId"
            danger
            @click="suspendOpen = true"
          >
            关闭代理通道
          </a-button>
        </a-space>
      </template>
      <a-alert
        class="mb-4"
        show-icon
        type="warning"
        message="代理回调仅信任固定 IP"
        description="新供应商和新对接版本默认关闭。每个草稿必须填写至少一个精确回调 IP，禁止 CIDR、网段和泛 IP；只有超管或运维才能启用。凭据仅允许 Vault 引用，界面永不回显。"
      />
      <a-row :gutter="16">
        <a-col :lg="8" :xs="24">
          <a-card size="small" title="供应商">
            <a-table
              :columns="supplierColumns"
              :custom-row="supplierRow"
              :data-source="suppliers"
              :loading="loading"
              :pagination="false"
              row-key="id"
              :row-class-name="supplierRowClass"
              :scroll="{ x: 560 }"
            >
              <template #bodyCell="{ column, record }">
                <a-tag
                  v-if="column.key === 'status'"
                  :color="record.status === 'active' ? 'green' : 'default'"
                >
                  {{ formatStatus(record.status) }}
                </a-tag>
              </template>
            </a-table>
          </a-card>
        </a-col>
        <a-col :lg="16" :xs="24">
          <a-card size="small" title="对接版本">
            <a-empty
              v-if="!selectedSupplierId"
              description="请选择供应商"
            /><a-table
              v-else
              :columns="connectionColumns"
              :data-source="connections"
              :loading="loading"
              :pagination="false"
              row-key="id"
              :scroll="{ x: 1400 }"
            >
              <template #bodyCell="{ column, record }">
                <template v-if="column.key === 'endpoints'">
                  <div>{{ record.orderEndpoint }}</div>
                  <div>{{ record.queryEndpoint }}</div>
</template><template v-else-if="column.key === 'callbackIps'">
                  {{ record.callbackSourceIps.join(', ') }}
</template><a-tag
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
</a-tag><template v-else-if="column.key === 'createdAt'">
                  {{ formatDate(record.createdAt) }}
</template><a-button
                  v-else-if="
                    column.key === 'actions' &&
                    canActivate &&
                    record.status === 'draft'
                  "
                  size="small"
                  @click="openActivation(record)"
                >
                  启用代理通道
                </a-button>
              </template>
            </a-table>
          </a-card>
        </a-col>
      </a-row>
    </a-card>
    <a-modal
      v-model:open="createOpen"
      title="新建供应商"
      :confirm-loading="loading"
      @ok="submitSupplier"
    >
      <a-form layout="vertical">
        <a-form-item label="供应商编码">
          <a-input
            v-model:value="createForm.supplierCode"
            placeholder="例如 supplier-main"
          />
</a-form-item><a-form-item label="供应商名称">
          <a-input v-model:value="createForm.displayName" />
</a-form-item><a-form-item label="变更理由">
          <a-textarea v-model:value="createForm.reason" :rows="3" />
        </a-form-item>
      </a-form>
    </a-modal>
    <a-modal
      v-model:open="submitOpen"
      title="配置固定 IP 代理对接草稿"
      :confirm-loading="loading"
      width="880px"
      @ok="submitConnection"
    >
      <a-form layout="vertical">
        <a-form-item label="凭据 Vault 引用">
          <a-input
            v-model:value="connectionForm.credentialRef"
            placeholder="vault://supplier/production-credential"
          />
</a-form-item><a-form-item label="下单 HTTPS 端点">
          <a-input
            v-model:value="connectionForm.orderEndpoint"
            placeholder="https://supplier.example/order"
          />
</a-form-item><a-form-item label="查单 HTTPS 端点">
          <a-input
            v-model:value="connectionForm.queryEndpoint"
            placeholder="https://supplier.example/query"
          />
</a-form-item><a-form-item label="代理回调固定 IP（逗号或换行分隔）">
          <a-textarea
            v-model:value="connectionForm.callbackSourceIps"
            :rows="3"
            placeholder="例如 172.18.0.10；禁止 CIDR、网段或泛 IP"
          />
</a-form-item><a-form-item label="integrationProfile v4 JSON">
          <a-textarea
            v-model:value="connectionForm.integrationProfileJson"
            :rows="12"
            placeholder="粘贴经代理正式契约核验的 v4 字段映射和回调成功应答配置；不允许明文凭据或回调签名规则。"
          />
</a-form-item><a-form-item label="变更理由">
          <a-textarea v-model:value="connectionForm.reason" :rows="3" />
        </a-form-item>
      </a-form>
    </a-modal>
    <a-modal
      v-model:open="activationOpen"
      title="启用代理通道"
      :confirm-loading="loading"
      @ok="activateConnection"
    >
      <a-alert
        class="mb-4"
        show-icon
        type="warning"
        message="启用将接受已配置精确 IP 的回调"
        description="系统会再次核验该版本已配置至少一个精确 IP，并将启用人、理由和来源 IP 写入审计。"
      /><a-form layout="vertical">
        <a-form-item label="变更理由">
          <a-textarea v-model:value="activationForm.reason" :rows="3" />
        </a-form-item>
      </a-form>
    </a-modal>
    <a-modal
      v-model:open="suspendOpen"
      title="关闭代理通道"
      :confirm-loading="loading"
      @ok="suspendSelectedSupplier"
    >
      <a-alert
        class="mb-4"
        show-icon
        type="warning"
        message="关闭后所有该代理的回调会被拒绝"
        description="恢复只能由超管或运维通过草稿版本的显式启用操作完成。"
      /><a-form layout="vertical">
        <a-form-item label="关闭理由">
          <a-textarea v-model:value="suspendForm.reason" :rows="3" />
        </a-form-item>
      </a-form>
    </a-modal>
  </main>
</template>
