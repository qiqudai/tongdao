<script lang="ts" setup>
import { computed } from 'vue';
import { useRoute } from 'vue-router';

const route = useRoute();
const capability = computed(() =>
  typeof route.meta.capability === 'string'
    ? route.meta.capability
    : '此功能尚未由服务端开放。',
);
</script>

<template>
  <main class="p-5">
    <a-result status="info" title="服务端能力尚未启用">
      <template #subTitle>{{ capability }}</template>
      <template #extra>
        <a-alert
          show-icon
          type="warning"
          message="当前不会显示模拟资金、模拟订单或静态成功状态"
          description="页面保留在导航中以反映产品范围。功能会在对应 API、权限、审计与测试全部就绪后接入真实数据。"
        />
      </template>
    </a-result>
  </main>
</template>
