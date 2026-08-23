<script lang="ts" setup>
import type { PartnerRate } from '#/api';

import { computed, onMounted, ref } from 'vue';

import { listPartnerRates } from '#/api';
import { portal } from '#/portal';

const items = ref<PartnerRate[]>([]);
const loading = ref(false);
const rateLabel = computed(() =>
  portal.subjectType === 'agent' ? '代理费率' : '渠道成本费率',
);

async function refresh() {
  loading.value = true;
  try {
    const response = await listPartnerRates();
    items.value = response.items;
  } finally {
    loading.value = false;
  }
}

onMounted(refresh);
</script>

<template>
  <main class="p-5">
    <a-card :bordered="false" title="通道费率">
      <template #extra>
        <a-button :loading="loading" @click="refresh">刷新</a-button>
</template><a-alert
        class="mb-4"
        show-icon
        type="info"
        :message="`仅展示${rateLabel}`"
        description="优先展示当前已发布的业务通道配置；没有现行配置的历史通道会明确标记为历史订单快照。当前门户只能看到本角色口径，订单仍以创建时冻结快照为准。"
      /><a-table
        :columns="[
          { dataIndex: 'channelName', title: '通道名称', width: 260 },
          { dataIndex: 'channelCode', title: '通道编码', width: 200 },
          { key: 'rate', title: rateLabel, width: 180 },
          { key: 'source', title: '数据来源', width: 180 },
        ]"
        :data-source="items"
        :loading="loading"
        :pagination="false"
        row-key="channelCode"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'rate'">
            {{ (record.rateBps / 100).toFixed(2) }}%
</template><a-tag
            v-else-if="column.key === 'source'"
            :color="record.rateSource === 'current_config' ? 'green' : 'orange'"
          >
            {{
              record.rateSource === 'current_config'
                ? '当前已发布配置'
                : '历史订单快照'
            }}
          </a-tag>
        </template>
      </a-table>
    </a-card>
  </main>
</template>
