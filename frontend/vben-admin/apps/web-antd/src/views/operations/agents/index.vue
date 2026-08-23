<script lang="ts" setup>
import type { ManageAgent } from '#/api';

import { computed, onMounted, reactive, ref } from 'vue';

import { useAccess } from '@vben/access';

import { message } from 'ant-design-vue';

import { listManageAgents, onboardManageAgent } from '#/api';
import { formatDate, formatStatus, statusOptions } from '#/views/portal/format';

const { hasAccessByCodes } = useAccess();
const agents = ref<ManageAgent[]>([]);
const loading = ref(false);
const onboardingOpen = ref(false);
const filters = reactive({
  agentNo: '',
  status: undefined as ManageAgent['status'] | undefined,
});
const onboardingForm = reactive({
  displayName: '',
  loginName: '',
  password: '',
});
const canOnboard = computed(() => hasAccessByCodes(['agent:write']));
const columns = [
  { dataIndex: 'agentNo', title: '代理号', width: 260 },
  { dataIndex: 'displayName', title: '代理名称', width: 220 },
  { key: 'primaryLoginName', title: '管理员登录账号', width: 220 },
  { key: 'status', title: '状态', width: 120 },
  { key: 'createdAt', title: '创建时间（UTC+8）', width: 210 },
];

function resetOnboardingForm() {
  Object.assign(onboardingForm, {
    displayName: '',
    loginName: '',
    password: '',
  });
}

async function refresh() {
  loading.value = true;
  try {
    const response = await listManageAgents({
      agentNo: filters.agentNo || undefined,
      status: filters.status,
    });
    agents.value = response.items;
  } finally {
    loading.value = false;
  }
}

async function onboardAgent() {
  if (
    !onboardingForm.displayName ||
    !onboardingForm.loginName ||
    !onboardingForm.password
  ) {
    throw new TypeError('请完整填写代理名称、登录用户名和初始密码。');
  }
  loading.value = true;
  try {
    const onboarded = await onboardManageAgent({
      displayName: onboardingForm.displayName,
      loginName: onboardingForm.loginName,
      password: onboardingForm.password,
    });
    onboardingOpen.value = false;
    resetOnboardingForm();
    await refresh();
    message.success(
      `代理 ${onboarded.agent.agentNo} 已创建；首次登录必须完成 MFA 绑定。`,
    );
  } finally {
    loading.value = false;
  }
}

onMounted(refresh);
</script>

<template>
  <main class="p-5">
    <a-card :bordered="false" title="一级代理与管理员账号">
      <template #extra>
        <a-button
          v-if="canOnboard"
          type="primary"
          @click="onboardingOpen = true"
        >
          代理开户
        </a-button>
      </template>
      <a-alert
        class="mb-4"
        show-icon
        type="info"
        message="代理层级固定，服务端生成代理号"
        description="超管或运维可创建一级代理及其管理员账号。系统自动授予仅限该代理树的只读角色；创建后不提供层级变更、跨树授权、平台成本或通道凭据访问。"
      />
      <a-form class="mb-4" layout="inline" @submit.prevent="refresh">
        <a-form-item label="代理号">
          <a-input v-model:value="filters.agentNo" placeholder="精确匹配" />
        </a-form-item>
        <a-form-item label="状态">
          <a-select
            v-model:value="filters.status"
            allow-clear
            class="min-w-32"
            :options="statusOptions(['active', 'suspended', 'archived'])"
          />
        </a-form-item>
        <a-button html-type="submit" :loading="loading" type="primary">
          查询
        </a-button>
      </a-form>
      <a-table
        :columns="columns"
        :data-source="agents"
        :loading="loading"
        :pagination="false"
        row-key="id"
        :scroll="{ x: 1030 }"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'primaryLoginName'">
            {{ record.primaryLoginName ?? '—' }}
          </template>
          <a-tag
            v-else-if="column.key === 'status'"
            :color="record.status === 'active' ? 'green' : 'default'"
          >
            {{ formatStatus(record.status) }}
          </a-tag>
          <template v-else-if="column.key === 'createdAt'">
            {{ formatDate(record.createdAt) }}
          </template>
        </template>
      </a-table>
    </a-card>

    <a-modal
      v-model:open="onboardingOpen"
      :confirm-loading="loading"
      title="一级代理开户"
      @cancel="resetOnboardingForm"
      @ok="onboardAgent"
    >
      <a-alert
        class="mb-4"
        show-icon
        type="warning"
        message="将立即创建可登录的代理管理员账号"
        description="代理号由服务端生成，且代理层级不可变。首次登录只能先完成 MFA 绑定；完成后仅能查看自己的代理树内数据。"
      />
      <a-form layout="vertical">
        <a-form-item label="代理名称">
          <a-input
            v-model:value="onboardingForm.displayName"
            :maxlength="160"
          />
        </a-form-item>
        <a-form-item label="代理管理员登录用户名">
          <a-input
            v-model:value="onboardingForm.loginName"
            placeholder="3-96 位字母、数字、._-"
          />
        </a-form-item>
        <a-form-item label="初始密码">
          <a-input-password
            v-model:value="onboardingForm.password"
            placeholder="至少 12 位，含大写、小写和数字"
          />
        </a-form-item>
      </a-form>
    </a-modal>
  </main>
</template>
