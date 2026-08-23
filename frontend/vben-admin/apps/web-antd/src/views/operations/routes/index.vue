<script lang="ts" setup>
import type {
  ChannelRateVersionRecord,
  ProductChannelRouteRecord,
  ProductRecord,
  SupplierConnectionVersionRecord,
} from '#/api/payment-platform';

import { computed, onMounted, reactive, ref } from 'vue';

import { useAccess } from '@vben/access';

import { message } from 'ant-design-vue';

import {
  activateLegacyProductChannelRoute,
  listChannelRateVersions,
  listChannels,
  listProductChannelRoutes,
  listProducts,
  listSupplierConnectionVersions,
  listSuppliers,
  submitProductChannelRoute,
} from '#/api/payment-platform';
import { formatStatus } from '#/views/portal/format';

type RouteSourceKind = 'channel' | 'connection';
interface RouteSourceOption {
  label: string;
  value: string;
}

const { hasAccessByCodes } = useAccess();
const canConfigure = computed(() => hasAccessByCodes(['channel:configure']));
const createOpen = ref(false);
const legacyActivationOpen = ref(false);
const loading = ref(false);
const products = ref<ProductRecord[]>([]);
const channelSourceOptions = ref<RouteSourceOption[]>([]);
const connectionSourceOptions = ref<RouteSourceOption[]>([]);
const selectedLegacyRoute = ref<ProductChannelRouteRecord>();
const routeDraft = reactive({
  priority: 100,
  reason: '',
  sourceId: '',
  sourceKind: 'channel' as RouteSourceKind,
  weight: 100,
});
const legacyActivationForm = reactive({ reason: '' });
const routes = ref<ProductChannelRouteRecord[]>([]);
const selectedProductId = ref<string>();
const routeColumns = [
  { dataIndex: 'version', title: '路由版本', width: 110 },
  { key: 'merchantId', title: '作用域', width: 220 },
  { key: 'source', title: '唯一来源', width: 330 },
  { dataIndex: 'priority', title: '优先级', width: 110 },
  { dataIndex: 'weight', title: '权重', width: 100 },
  { key: 'status', title: '状态', width: 130 },
  { key: 'actions', fixed: 'right', title: '操作', width: 150 },
];

const selectedProduct = computed(() =>
  products.value.find((product) => product.id === selectedProductId.value),
);
const currentSourceOptions = computed(() =>
  routeDraft.sourceKind === 'channel'
    ? channelSourceOptions.value
    : connectionSourceOptions.value,
);

function sourceSummary(route: ProductChannelRouteRecord) {
  return route.channelAccountVersionId
    ? `业务通道费率版本 ${route.channelAccountVersionId}`
    : `直接连接 ${route.supplierConnectionVersionId}`;
}

function resetRouteDraft() {
  Object.assign(routeDraft, {
    priority: 100,
    reason: '',
    sourceId: channelSourceOptions.value[0]?.value ?? '',
    sourceKind: 'channel',
    weight: 100,
  });
  if (!routeDraft.sourceId) {
    routeDraft.sourceKind = 'connection';
    routeDraft.sourceId = connectionSourceOptions.value[0]?.value ?? '';
  }
}

function resetSourceSelection() {
  routeDraft.sourceId = currentSourceOptions.value[0]?.value ?? '';
}

async function refreshProducts() {
  const response = await listProducts();
  products.value = response.items;
  if (
    !products.value.some((product) => product.id === selectedProductId.value)
  ) {
    selectedProductId.value = products.value[0]?.id;
  }
  await refreshRoutes();
}

async function refreshRoutes() {
  routes.value = [];
  if (!selectedProductId.value) return;
  const response = await listProductChannelRoutes(selectedProductId.value);
  routes.value = response.items;
}

async function refresh() {
  loading.value = true;
  try {
    await refreshProducts();
  } finally {
    loading.value = false;
  }
}

async function loadRouteSources() {
  const [supplierResponse, channelResponse] = await Promise.all([
    listSuppliers(),
    listChannels(),
  ]);
  const connectionResults = await Promise.all(
    supplierResponse.items.map(async (supplier) => {
      const response = await listSupplierConnectionVersions(supplier.id);
      return { supplier, versions: response.items };
    }),
  );
  const connectionLabels = new Map<string, string>();
  const connectionVersions: SupplierConnectionVersionRecord[] = [];
  for (const result of connectionResults) {
    for (const version of result.versions) {
      connectionVersions.push(version);
      connectionLabels.set(
        version.id,
        `${result.supplier.displayName} · 连接 v${version.version} · ${version.orderEndpoint}`,
      );
    }
  }
  connectionSourceOptions.value = connectionVersions
    .filter((version) => version.status === 'published')
    .map((version) => ({
      label: connectionLabels.get(version.id) ?? version.id,
      value: version.id,
    }));

  const rateVersionResults = await Promise.all(
    channelResponse.items.map(async (channel) => {
      const response = await listChannelRateVersions(channel.id);
      return { channel, versions: response.items };
    }),
  );
  const channelVersions: Array<{
    channelName: string;
    version: ChannelRateVersionRecord;
  }> = [];
  for (const result of rateVersionResults) {
    for (const version of result.versions) {
      channelVersions.push({
        channelName: result.channel.displayName,
        version,
      });
    }
  }
  channelSourceOptions.value = channelVersions
    .filter((result) => result.version.status === 'published')
    .map((result) => ({
      label: `${result.channelName} · 费率版本 v${result.version.version}`,
      value: result.version.id,
    }));
}

async function openCreate() {
  loading.value = true;
  try {
    await loadRouteSources();
    resetRouteDraft();
    createOpen.value = true;
  } finally {
    loading.value = false;
  }
}

async function submitRoute() {
  if (!selectedProductId.value) return;
  await submitProductChannelRoute(selectedProductId.value, {
    ...(routeDraft.sourceKind === 'channel'
      ? { channelAccountVersionId: routeDraft.sourceId }
      : { supplierConnectionVersionId: routeDraft.sourceId }),
    priority: routeDraft.priority,
    reason: routeDraft.reason,
    weight: routeDraft.weight,
  });
  message.success('路由版本已立即生效，并已写入审计记录。');
  createOpen.value = false;
  await refresh();
}

function openLegacyActivation(route: ProductChannelRouteRecord) {
  selectedLegacyRoute.value = route;
  Object.assign(legacyActivationForm, { reason: '' });
  legacyActivationOpen.value = true;
}

async function activateLegacyRoute() {
  if (!selectedProductId.value || !selectedLegacyRoute.value) return;
  await activateLegacyProductChannelRoute(
    selectedProductId.value,
    selectedLegacyRoute.value.id,
    legacyActivationForm.reason,
  );
  message.success('历史路由草稿已显式激活，并已写入审计记录。');
  legacyActivationOpen.value = false;
  await refresh();
}

onMounted(refresh);
</script>

<template>
  <main class="p-5">
    <a-card :bordered="false" title="产品通道路由">
      <template #extra>
        <a-space>
          <a-select
            v-model:value="selectedProductId"
            :options="
              products.map((product) => ({
                label: `${product.displayName} (${product.productCode})`,
                value: product.id,
              }))
            "
            class="min-w-64"
            placeholder="选择支付产品"
            @change="refresh"
          />
          <a-button :loading="loading" @click="refresh">刷新</a-button>
          <a-button
            v-if="canConfigure"
            :disabled="!selectedProductId"
            type="primary"
            @click="openCreate"
          >
            配置并立即生效
          </a-button>
        </a-space>
      </template>
      <a-alert
        class="mb-4"
        show-icon
        type="warning"
        message="路由选择只影响未来内部订单登记"
        description="每条路由精确选择一个已发布来源。服务端仍会复核业务通道链路、金额规则和不可变审计；配置立即影响后续订单，不会派发或执行任何支付。"
      />
      <a-empty v-if="!selectedProduct" description="尚无可展示产品" />
      <a-table
        v-else
        :columns="routeColumns"
        :data-source="routes"
        :loading="loading"
        :pagination="false"
        row-key="id"
        :scroll="{ x: 1180 }"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'merchantId'">
            {{ record.merchantId ?? '平台默认' }}
          </template>
          <template v-else-if="column.key === 'source'">
            {{ sourceSummary(record) }}
          </template>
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
          <a-button
            v-else-if="
              column.key === 'actions' &&
              canConfigure &&
              record.status === 'draft'
            "
            size="small"
            @click="openLegacyActivation(record)"
          >
            激活历史草稿
          </a-button>
        </template>
      </a-table>
    </a-card>

    <a-modal
      v-model:open="createOpen"
      :confirm-loading="loading"
      title="配置产品通道路由并立即生效"
      @ok="submitRoute"
    >
      <a-form layout="vertical">
        <a-alert
          class="mb-4"
          show-icon
          type="info"
          message="只显示可用的已发布来源"
          description="前端选择器仅提供当前读取到的安全摘要；服务端会再次验证，前端选项不是授权或最终事实。"
        />
        <a-form-item label="产品">
          <a-input :value="selectedProduct?.displayName" disabled />
        </a-form-item>
        <a-form-item label="来源类型">
          <a-radio-group
            v-model:value="routeDraft.sourceKind"
            @change="resetSourceSelection"
          >
            <a-radio value="channel">已发布业务通道费率版本</a-radio><a-radio value="connection"> 已发布供应商连接 </a-radio>
          </a-radio-group>
        </a-form-item>
        <a-form-item label="唯一来源">
          <a-select
            v-model:value="routeDraft.sourceId"
            :options="currentSourceOptions"
            :disabled="currentSourceOptions.length === 0"
            placeholder="选择一个已发布来源"
          />
        </a-form-item>
        <a-empty
          v-if="currentSourceOptions.length === 0"
          class="mb-4"
          description="没有可用于该类型的已发布来源，请先完成供应商连接或业务通道费率版本配置。"
        />
        <div class="grid grid-cols-1 gap-x-3 md:grid-cols-2">
          <a-form-item label="优先级">
            <a-input-number
              v-model:value="routeDraft.priority"
              :max="10000"
              :min="0"
              class="w-full"
            />
</a-form-item><a-form-item label="权重">
            <a-input-number
              v-model:value="routeDraft.weight"
              :max="10000"
              :min="1"
              class="w-full"
            />
          </a-form-item>
        </div>
        <a-form-item label="变更理由">
          <a-textarea v-model:value="routeDraft.reason" :rows="3" />
        </a-form-item>
      </a-form>
    </a-modal>

    <a-modal
      v-model:open="legacyActivationOpen"
      :confirm-loading="loading"
      title="激活历史路由草稿"
      @ok="activateLegacyRoute"
    >
      <a-alert
        class="mb-4"
        show-icon
        type="warning"
        message="这是历史兼容操作，不是审批"
        description="策略生效前的草稿不会被静默启用；操作会重新核对来源并写入审计。"
      />
      <a-form layout="vertical">
        <a-form-item label="变更理由">
          <a-textarea v-model:value="legacyActivationForm.reason" :rows="3" />
        </a-form-item>
      </a-form>
    </a-modal>
  </main>
</template>
