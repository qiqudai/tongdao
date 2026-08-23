<script lang="ts" setup>
import type { ConsolePlatformUser, ConsolePlatformUserStatus } from '#/api';

import { computed, onMounted, reactive, ref } from 'vue';

import { useAccess } from '@vben/access';
import { useUserStore } from '@vben/stores';

import { message } from 'ant-design-vue';

import {
  assertRecentMfa,
  createConsolePlatformUser,
  getConsoleSecurityPolicy,
  listConsolePlatformRoles,
  listConsolePlatformUsers,
  resetConsolePlatformUserPassword,
  resetConsoleUserMfa,
  updateConsolePlatformUser,
} from '#/api';
import { formatStatus, statusOptions } from '#/views/portal/format';

const { hasAccessByCodes } = useAccess();
const userStore = useUserStore();
const canManageUsers = computed(() =>
  hasAccessByCodes(['security:user:write']),
);
const canResetMfa = computed(() => hasAccessByCodes(['security:mfa:reset']));
const canReadPolicy = computed(() =>
  hasAccessByCodes(['security:policy:read']),
);
const createOpen = ref(false);
const editOpen = ref(false);
const loading = ref(false);
const mfaResetOpen = ref(false);
const passwordResetOpen = ref(false);
const roles = ref<
  Awaited<ReturnType<typeof listConsolePlatformRoles>>['items']
>([]);
const selectedUser = ref<ConsolePlatformUser>();
const users = ref<ConsolePlatformUser[]>([]);
const requireSecurityMfa = ref(true);
const createForm = reactive({
  displayName: '',
  loginName: '',
  mfaCode: '',
  password: '',
  roleCodes: [] as string[],
});
const editForm = reactive({
  displayName: '',
  mfaCode: '',
  roleCodes: [] as string[],
  status: 'active' as ConsolePlatformUserStatus,
});
const mfaResetForm = reactive({
  acknowledged: false,
  mfaCode: '',
  reason: '',
});
const passwordResetForm = reactive({
  confirmation: '',
  mfaCode: '',
  newPassword: '',
  reason: '',
});
const columns = [
  { dataIndex: 'loginName', title: '登录账号', width: 190 },
  { dataIndex: 'displayName', title: '名称', width: 180 },
  { key: 'roles', title: '角色', width: 280 },
  { key: 'mfa', title: 'MFA', width: 150 },
  { key: 'status', title: '状态', width: 120 },
  { key: 'passwordChangedAt', title: '密码更新时间（UTC+8）', width: 210 },
  { key: 'actions', fixed: 'right', title: '操作', width: 230 },
];
const roleOptions = computed(() =>
  roles.value.map((role) => ({
    disabled:
      role.code === 'platform.shareholder' &&
      createForm.roleCodes.length > 0 &&
      !createForm.roleCodes.includes(role.code),
    label: role.displayName,
    value: role.code,
  })),
);
const currentUserId = computed(() => userStore.userInfo?.userId);

function formatDate(value: string) {
  return new Intl.DateTimeFormat('zh-CN', {
    dateStyle: 'medium',
    timeStyle: 'medium',
    timeZone: 'Asia/Shanghai',
  }).format(new Date(value));
}

function normalizeShareholderRole(roleCodes: string[]): string[] {
  return roleCodes.includes('platform.shareholder')
    ? ['platform.shareholder']
    : roleCodes;
}

async function loadSecurityPolicy() {
  if (!canReadPolicy.value) return;
  const policy = await getConsoleSecurityPolicy();
  requireSecurityMfa.value = policy.requireMfaForSecurityOperations;
}

async function ensureSecurityMfa(code: string) {
  if (requireSecurityMfa.value) await assertRecentMfa(code);
}

async function refresh() {
  loading.value = true;
  try {
    const [roleResponse, userResponse] = await Promise.all([
      listConsolePlatformRoles(),
      listConsolePlatformUsers(),
    ]);
    roles.value = roleResponse.items;
    users.value = userResponse.items;
  } finally {
    loading.value = false;
  }
}

async function createUser() {
  if (!createForm.password) throw new TypeError('请输入初始密码。');
  await ensureSecurityMfa(createForm.mfaCode);
  loading.value = true;
  try {
    await createConsolePlatformUser({
      displayName: createForm.displayName,
      loginName: createForm.loginName,
      password: createForm.password,
      roleCodes: normalizeShareholderRole(createForm.roleCodes),
    });
    Object.assign(createForm, {
      displayName: '',
      loginName: '',
      mfaCode: '',
      password: '',
      roleCodes: [],
    });
    createOpen.value = false;
    message.success('运营用户已创建；首次登录必须完成 MFA 绑定。');
    await refresh();
  } finally {
    loading.value = false;
  }
}

function openEdit(user: ConsolePlatformUser) {
  selectedUser.value = user;
  Object.assign(editForm, {
    displayName: user.displayName ?? user.loginName,
    mfaCode: '',
    roleCodes: [...user.roleCodes],
    status: user.status,
  });
  editOpen.value = true;
}

async function saveUser() {
  if (!selectedUser.value) return;
  await ensureSecurityMfa(editForm.mfaCode);
  loading.value = true;
  try {
    await updateConsolePlatformUser(selectedUser.value.id, {
      displayName: editForm.displayName,
      roleCodes: normalizeShareholderRole(editForm.roleCodes),
      status: editForm.status,
    });
    editOpen.value = false;
    message.success('用户状态和角色已更新；目标用户的会话已按服务端规则处理。');
    await refresh();
  } finally {
    loading.value = false;
  }
}

function openMfaReset(user: ConsolePlatformUser) {
  selectedUser.value = user;
  Object.assign(mfaResetForm, { acknowledged: false, mfaCode: '', reason: '' });
  mfaResetOpen.value = true;
}

async function resetMfa() {
  if (!selectedUser.value || !mfaResetForm.acknowledged) {
    throw new TypeError('请确认已理解 MFA 重置影响。');
  }
  await ensureSecurityMfa(mfaResetForm.mfaCode);
  loading.value = true;
  try {
    await resetConsoleUserMfa(selectedUser.value.id, mfaResetForm.reason);
    mfaResetOpen.value = false;
    message.success(
      'MFA 已置空。目标用户所有会话已撤销，下一次登录必须重新绑定。',
    );
    await refresh();
  } finally {
    loading.value = false;
  }
}

function openPasswordReset(user: ConsolePlatformUser) {
  selectedUser.value = user;
  Object.assign(passwordResetForm, {
    confirmation: '',
    mfaCode: '',
    newPassword: '',
    reason: '',
  });
  passwordResetOpen.value = true;
}

async function resetPassword() {
  if (!selectedUser.value) return;
  if (passwordResetForm.newPassword !== passwordResetForm.confirmation) {
    throw new TypeError('两次输入的新密码不一致。');
  }
  await ensureSecurityMfa(passwordResetForm.mfaCode);
  loading.value = true;
  try {
    await resetConsolePlatformUserPassword(selectedUser.value.id, {
      newPassword: passwordResetForm.newPassword,
      reason: passwordResetForm.reason,
    });
    passwordResetOpen.value = false;
    message.success('密码已重置，目标用户此前会话已被撤销。');
  } finally {
    loading.value = false;
  }
}

function updateCreateRoles(value: string[]) {
  createForm.roleCodes = normalizeShareholderRole(value);
}

function updateEditRoles(value: string[]) {
  editForm.roleCodes = normalizeShareholderRole(value);
}

onMounted(async () => {
  await Promise.all([loadSecurityPolicy(), refresh()]);
});
</script>

<template>
  <main class="p-5">
    <a-card :bordered="false" title="运营用户与角色">
      <template #extra>
        <a-space>
          <a-button :loading="loading" @click="refresh">刷新</a-button>
          <a-button
            v-if="canManageUsers"
            type="primary"
            @click="createOpen = true"
          >
            新建运营用户
          </a-button>
        </a-space>
      </template>
      <a-alert
        class="mb-4"
        show-icon
        type="warning"
        message="本系统仅通过角色授予权限，不支持对单个用户追加直接权限"
        :description="
          requireSecurityMfa
            ? '股东角色为只读且必须独占；当前策略要求用户管理、密码重置和 MFA 重置先完成 MFA，服务端会再次校验权限、主体、会话与审计。'
            : '当前后台策略已关闭用户管理、密码重置和 MFA 重置的 MFA 验证；服务端仍会校验权限、主体、会话与审计。'
        "
      />
      <a-table
        :columns="columns"
        :data-source="users"
        :loading="loading"
        :pagination="false"
        row-key="id"
        :scroll="{ x: 1360 }"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'roles'">
            <a-tag v-for="roleCode in record.roleCodes" :key="roleCode">
              {{
                roles.find((role) => role.code === roleCode)?.displayName ??
                roleCode
              }}
            </a-tag>
          </template>
          <a-tag
            v-else-if="column.key === 'mfa'"
            :color="record.mfaStatus === 'enabled' ? 'green' : 'orange'"
          >
            {{ record.mfaStatus === 'enabled' ? '已绑定' : '待绑定' }}
          </a-tag>
          <a-tag
            v-else-if="column.key === 'status'"
            :color="record.status === 'active' ? 'green' : 'default'"
          >
            {{ formatStatus(record.status) }}
          </a-tag>
          <template v-else-if="column.key === 'passwordChangedAt'">
            {{ formatDate(record.passwordChangedAt) }}
          </template>
          <a-space v-else-if="column.key === 'actions'" size="small">
            <a-button
              v-if="canManageUsers && record.id !== currentUserId"
              size="small"
              @click="openEdit(record)"
            >
              编辑
            </a-button>
            <a-button
              v-if="canManageUsers && record.id !== currentUserId"
              size="small"
              @click="openPasswordReset(record)"
            >
              重置密码
            </a-button>
            <a-button
              v-if="canResetMfa"
              danger
              size="small"
              @click="openMfaReset(record)"
            >
              重置 MFA
            </a-button>
          </a-space>
        </template>
      </a-table>
    </a-card>

    <a-modal
      v-model:open="createOpen"
      :confirm-loading="loading"
      title="新建运营用户"
      @ok="createUser"
    >
      <a-form layout="vertical">
        <a-form-item label="登录账号">
          <a-input
            v-model:value="createForm.loginName"
            autocomplete="username"
            placeholder="字母、数字、.、_ 或 -"
          />
        </a-form-item>
        <a-form-item label="显示名称">
          <a-input v-model:value="createForm.displayName" />
        </a-form-item>
        <a-form-item label="初始密码">
          <a-input-password
            v-model:value="createForm.password"
            autocomplete="new-password"
          />
        </a-form-item>
        <a-form-item label="角色">
          <a-select
            :options="roleOptions"
            :value="createForm.roleCodes"
            mode="multiple"
            @update:value="updateCreateRoles"
          />
        </a-form-item>
        <a-form-item v-if="requireSecurityMfa" label="当前 MFA 验证码">
          <a-input-password
            v-model:value="createForm.mfaCode"
            :maxlength="6"
            inputmode="numeric"
          />
        </a-form-item>
      </a-form>
    </a-modal>

    <a-modal
      v-model:open="editOpen"
      :confirm-loading="loading"
      title="编辑运营用户"
      @ok="saveUser"
    >
      <a-form layout="vertical">
        <a-form-item label="显示名称">
          <a-input v-model:value="editForm.displayName" />
        </a-form-item>
        <a-form-item label="状态">
          <a-select
            v-model:value="editForm.status"
            :options="statusOptions(['active', 'suspended', 'locked'])"
          />
        </a-form-item>
        <a-form-item label="角色">
          <a-select
            :options="roleOptions"
            :value="editForm.roleCodes"
            mode="multiple"
            @update:value="updateEditRoles"
          />
        </a-form-item>
        <a-form-item v-if="requireSecurityMfa" label="当前 MFA 验证码">
          <a-input-password
            v-model:value="editForm.mfaCode"
            :maxlength="6"
            inputmode="numeric"
          />
        </a-form-item>
      </a-form>
    </a-modal>

    <a-modal
      v-model:open="passwordResetOpen"
      :confirm-loading="loading"
      title="重置运营用户密码"
      @ok="resetPassword"
    >
      <a-alert
        class="mb-4"
        show-icon
        type="warning"
        message="该操作会立即撤销目标用户的所有会话"
        description="新密码必须包含大写字母、小写字母和数字，长度 12–256 位；原因会写入审计。"
      />
      <a-form layout="vertical">
        <a-form-item label="新密码">
          <a-input-password
            v-model:value="passwordResetForm.newPassword"
            autocomplete="new-password"
          />
        </a-form-item>
        <a-form-item label="确认新密码">
          <a-input-password
            v-model:value="passwordResetForm.confirmation"
            autocomplete="new-password"
          />
        </a-form-item>
        <a-form-item label="重置原因">
          <a-textarea v-model:value="passwordResetForm.reason" :rows="3" />
        </a-form-item>
        <a-form-item v-if="requireSecurityMfa" label="当前 MFA 验证码">
          <a-input-password
            v-model:value="passwordResetForm.mfaCode"
            :maxlength="6"
            inputmode="numeric"
          />
        </a-form-item>
      </a-form>
    </a-modal>

    <a-modal
      v-model:open="mfaResetOpen"
      :confirm-loading="loading"
      title="高风险操作：重置 MFA"
      @ok="resetMfa"
    >
      <a-alert
        class="mb-4"
        show-icon
        type="error"
        message="将清除目标用户的 MFA，并撤销其所有会话"
        description="仅在用户遗失认证器并完成身份核验后执行。操作没有审批流，但会弹出此醒目警示、强制当前 MFA 并写入不可篡改审计；下次登录必须重新绑定。"
      />
      <a-form layout="vertical">
        <a-form-item label="重置原因">
          <a-textarea v-model:value="mfaResetForm.reason" :rows="3" />
        </a-form-item>
        <a-form-item v-if="requireSecurityMfa" label="当前 MFA 验证码">
          <a-input-password
            v-model:value="mfaResetForm.mfaCode"
            :maxlength="6"
            inputmode="numeric"
          />
        </a-form-item>
        <a-checkbox v-model:checked="mfaResetForm.acknowledged">
          我已核验身份，并理解该操作会立即强制重新绑定 MFA。
        </a-checkbox>
      </a-form>
    </a-modal>
  </main>
</template>
