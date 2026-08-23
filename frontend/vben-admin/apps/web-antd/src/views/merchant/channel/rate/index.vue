<script lang="ts" setup>
import type { MerchantChannelRate, MerchantProduct } from '#/api';

import { computed, onMounted, reactive, ref } from 'vue';

import { listMerchantChannelRates, listMerchantProducts } from '#/api';
import { formatBps } from '#/views/portal/format';

const loading = ref(false);
const rates = ref<MerchantChannelRate[]>([]);
const products = ref<MerchantProduct[]>([]);
const paymentOpen = ref(false);
const filters = reactive({ channelCode: '', channelName: '' });
const paymentForm = reactive({
  amount: undefined as number | undefined,
  productCode: '',
});
const requestParameters = ref('');
const responseResult = ref('');
const paymentUrl = ref('');
const filteredRates = computed(() =>
  rates.value.filter(
    (item) =>
      (!filters.channelCode ||
        item.channelCode
          .toLowerCase()
          .includes(filters.channelCode.toLowerCase())) &&
      (!filters.channelName || item.channelName.includes(filters.channelName)),
  ),
);
const columns = [
  { key: 'channel', title: '通道', width: 568 },
  { key: 'rate', title: '通道费率', width: 120, align: 'center' },
  { key: 'limit', title: '限额', width: 463 },
  { key: 'status', title: '通道状态', width: 206, align: 'center' },
];

async function refresh() {
  loading.value = true;
  try {
    const [rateResponse, productResponse] = await Promise.all([
      listMerchantChannelRates(),
      listMerchantProducts({ page: 1, pageSize: 100 }),
    ]);
    rates.value = rateResponse.items;
    products.value = productResponse.items;
  } finally {
    loading.value = false;
  }
}

function reset() {
  Object.assign(filters, { channelCode: '', channelName: '' });
  void refresh();
}

function openPayment() {
  Object.assign(paymentForm, { amount: undefined, productCode: '' });
  requestParameters.value = '';
  responseResult.value = '';
  paymentUrl.value = '';
  paymentOpen.value = true;
}

onMounted(refresh);
</script>

<template>
  <main class="merchant-payin-page merchant-channel-rate-page">
    <div class="merchant-payin-page__heading">
      <div>
        <h1>通道费率</h1>
        <p>查看商户当前可用通道费率</p>
      </div>
    </div>
    <section class="merchant-payin-filter">
      <a-form layout="inline" @submit.prevent="refresh">
        <a-form-item label="通道编码">
          <a-input
            v-model:value="filters.channelCode"
            class="channel-rate-code"
          />
        </a-form-item>
        <a-form-item label="通道名称">
          <a-input
            v-model:value="filters.channelName"
            class="channel-rate-name"
          />
        </a-form-item>
        <a-form-item>
          <a-space>
            <a-button @click="reset">重置</a-button><a-button html-type="submit" type="primary"> 查询 </a-button>
          </a-space>
        </a-form-item>
      </a-form>
    </section>
    <section class="channel-rate-action">
      <a-button type="primary" @click="openPayment">手动创单</a-button>
    </section>
    <section class="merchant-payin-table-card">
      <a-table
        :columns="columns"
        :data-source="filteredRates"
        :loading="loading"
        :pagination="{ pageSize: 10, showSizeChanger: false }"
        row-key="channelCode"
        :scroll="{ x: 1357 }"
        size="middle"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'channel'">
            [{{ record.channelCode }}] {{ record.channelName }}
          </template>
          <span v-else-if="column.key === 'rate'" class="channel-rate-value">{{
            formatBps(record.merchantOperatingRateBps)
          }}</span>
          <span v-else-if="column.key === 'limit'" class="merchant-muted">—（当前 API 未返回限额字段）</span>
          <a-tag v-else-if="column.key === 'status'" class="channel-status-tag">
            开启
          </a-tag>
        </template>
      </a-table>
    </section>

    <a-modal
      v-model:open="paymentOpen"
      class="manual-payment-modal"
      :footer="null"
      title="手动创单"
    >
      <a-alert
        class="mb-4"
        show-icon
        type="warning"
        message="手动创单接口未开放"
        description="当前支付 API 仅接受签名请求，且服务端明确返回不可用状态；本页保留原站表单结构，未伪造请求参数、返回结果或支付链接。"
      />
      <a-form layout="vertical">
        <a-form-item label="支付金额">
          <a-input-number
            v-model:value="paymentForm.amount"
            :min="0.01"
            :precision="2"
            class="w-full"
            placeholder="请输入支付金额（元）"
          />
        </a-form-item>
        <a-form-item label="选择产品">
          <a-select
            v-model:value="paymentForm.productCode"
            class="w-full"
            placeholder="请选择代收产品"
            :options="
              products.map((item) => ({
                label: `[${item.productCode}] ${item.displayName}`,
                value: item.productCode,
              }))
            "
          />
        </a-form-item>
        <a-button block disabled type="primary">发起支付</a-button>
        <a-form-item class="manual-payment-result" label="请求参数">
          <a-textarea v-model:value="requestParameters" :rows="5" />
        </a-form-item>
        <a-form-item label="返回结果">
          <a-textarea v-model:value="responseResult" :rows="6" />
        </a-form-item>
        <a-form-item label="支付链接">
          <a-input v-model:value="paymentUrl" />
        </a-form-item>
        <a-button block @click="paymentOpen = false">返回</a-button>
      </a-form>
    </a-modal>
  </main>
</template>

<style scoped>
.channel-rate-code {
  width: 163px;
}

.channel-rate-name {
  width: 163px;
}

.channel-rate-action {
  margin-bottom: 12px;
}

.channel-rate-value {
  font-size: 14px;
  font-weight: 600;
  color: #409eff;
}

.channel-status-tag {
  padding: 2px 7px;
  color: #13deb9;
  background: #142825;
  border: 0;
  border-radius: 6px;
}

.manual-payment-result {
  margin-top: 20px;
}
</style>
