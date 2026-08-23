<script lang="ts" setup>
import type { ActiveConsoleSession } from '#/api';

import { onMounted, ref } from 'vue';

import { message } from 'ant-design-vue';

import {
  assertRecentMfa,
  getMfaOperationPolicyApi,
  listOwnActiveConsoleSessions,
  revokeOwnOtherConsoleSession,
} from '#/api';
import { portal } from '#/portal';
import { formatDate } from '#/views/portal/format';

const loading = ref(false);
const revokeOpen = ref(false);
const selectedSession = ref<ActiveConsoleSession>();
const mfaCode = ref('');
const sessions = ref<ActiveConsoleSession[]>([]);
const requireSessionMfa = ref(true);
const columns = [
  { key: 'source', title: '来源设备 / IP', width: 330 },
  { key: 'issuedAt', title: '登录时间（UTC+8）', width: 210 },
  { key: 'mfa', title: 'MFA 状态', width: 150 },
  { key: 'expiresAt', title: '到期时间（UTC+8）', width: 210 },
  { key: 'actions', title: '操作', fixed: 'right', width: 130 },
];

async function refresh() {
  loading.value = true;
  try {
    const response = await listOwnActiveConsoleSessions();
    sessions.value = response.items;
  } finally {
    loading.value = false;
  }
}

async function loadPolicy() {
  const policy = await getMfaOperationPolicyApi();
  requireSessionMfa.value = policy.requireMfaForSessionRevocation;
}

function openRevoke(session: ActiveConsoleSession) {
  selectedSession.value = session;
  mfaCode.value = '';
  revokeOpen.value = true;
}

async function revoke() {
  if (!selectedSession.value) return;
  if (requireSessionMfa.value) {
    if (!mfaCode.value) throw new TypeError('请输入当前 MFA 验证码。');
    await assertRecentMfa(mfaCode.value);
  }
  loading.value = true;
  try {
    await revokeOwnOtherConsoleSession(selectedSession.value.id);
    revokeOpen.value = false;
    message.success('其他设备会话已撤销，服务端已记录审计。');
    await refresh();
  } finally {
    loading.value = false;
  }
}

onMounted(async () => {
  await Promise.all([loadPolicy(), refresh()]);
});
</script>

<template>
  <main class="p-5">
    <a-card :bordered="false" title="登录设备与异地提醒">
      <template #extra>
        <a-button :loading="loading" @click="refresh">刷新</a-button>
      </template>
      <a-alert
        class="mb-4"
        show-icon
        type="info"
        :message="`${portal.portalName}的活跃会话`"
        :description="`列表仅显示当前账号自己的活跃会话，不含访问令牌。服务端在发现不同来源 IP 时会在登录结果中给出醒目提醒；如发现未知设备，${requireSessionMfa ? '请先完成当前 MFA 后' : '可直接'}撤销该会话。当前会话请通过退出登录结束。`"
      />
      <a-table
        :columns="columns"
        :data-source="sessions"
        :loading="loading"
        :pagination="false"
        row-key="id"
        :scroll="{ x: 1000 }"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'source'">
            <a-tag v-if="record.current" color="green">当前</a-tag>
            {{ record.sourceIp ?? '未知 IP' }}<br /><span
              class="text-gray-500"
              >{{ record.userAgent ?? '未记录客户端标识' }}</span>
          </template>
          <template v-else-if="column.key === 'issuedAt'">
            {{ formatDate(record.issuedAt) }}
          </template>
          <template v-else-if="column.key === 'mfa'">
            <a-tag :color="record.mfaVerifiedAt ? 'green' : 'orange'">
              {{ record.mfaVerifiedAt ? '已验证' : '待验证' }}
            </a-tag>
          </template>
          <template v-else-if="column.key === 'expiresAt'">
            {{ formatDate(record.expiresAt) }}
          </template>
          <a-button
            v-else-if="column.key === 'actions'"
            :disabled="record.current"
            danger
            size="small"
            @click="openRevoke(record)"
          >
            撤销会话
          </a-button>
        </template>
      </a-table>
    </a-card>
    <a-modal
      v-model:open="revokeOpen"
      :confirm-loading="loading"
      title="撤销其他设备会话"
      @ok="revoke"
    >
      <a-alert
        class="mb-4"
        show-icon
        type="warning"
        :message="
          requireSessionMfa
            ? '撤销后该设备需重新登录并通过 MFA'
            : '撤销后该设备需重新登录'
        "
      />
      <a-form layout="vertical">
        <a-form-item v-if="requireSessionMfa" label="当前 MFA 验证码">
          <a-input-password
            v-model:value="mfaCode"
            :maxlength="6"
            inputmode="numeric"
          />
        </a-form-item>
      </a-form>
    </a-modal>
  </main>
</template>
