<script lang="ts" setup>
import type { ManageAuditEvent } from '#/api/payment-platform';

import { reactive, ref } from 'vue';

import { message } from 'ant-design-vue';

import { assertRecentMfa, listManageAuditEvents } from '#/api/payment-platform';
import { formatDate } from '#/views/portal/format';

const loading = ref(false);
const items = ref<ManageAuditEvent[]>([]);
const nextAfterSequence = ref<null | string>(null);
const selected = ref<ManageAuditEvent>();
const detailOpen = ref(false);
const filters = reactive({
  action: '',
  merchantNo: '',
  mfaCode: '',
  resourceType: '',
});
const columns = [
  { dataIndex: 'auditSequence', title: '审计序号', width: 125 },
  { key: 'occurredAt', title: '时间（UTC+8）', width: 190 },
  { dataIndex: 'action', title: '动作', width: 250 },
  { key: 'actor', title: '处理人', width: 180 },
  { key: 'merchant', title: '商户', width: 180 },
  { key: 'resource', title: '资源', width: 230 },
  { key: 'sourceIp', title: '来源 IP', width: 160 },
  { key: 'summary', title: '脱敏摘要', width: 280 },
  { key: 'actions', fixed: 'right', title: '操作', width: 100 },
];

function summaryText(value: unknown): string {
  if (value === null || value === undefined) return '—';
  const text = JSON.stringify(value);
  return text.length > 240 ? `${text.slice(0, 240)}…` : text;
}

async function load(reset = false) {
  if (!filters.mfaCode) {
    message.error('读取审计日志前必须输入当前 MFA 验证码。');
    return;
  }
  loading.value = true;
  try {
    await assertRecentMfa(filters.mfaCode);
    const page = await listManageAuditEvents({
      action: filters.action.trim() || undefined,
      afterSequence: reset ? undefined : (nextAfterSequence.value ?? undefined),
      limit: 50,
      merchantNo: filters.merchantNo.trim() || undefined,
      resourceType: filters.resourceType.trim() || undefined,
    });
    items.value = reset ? page.items : [...items.value, ...page.items];
    nextAfterSequence.value = page.nextAfterSequence;
    message.success('审计日志安全摘要已读取，本次查询已写入不可变审计。');
  } catch {
    message.error(
      '当前 MFA 验证失败或审计日志读取被拒绝，请检查权限和一次性验证码。',
    );
  } finally {
    loading.value = false;
  }
}

function openDetail(item: ManageAuditEvent) {
  selected.value = item;
  detailOpen.value = true;
}
</script>

<template>
  <main class="p-5">
    <a-card :bordered="false" title="不可变操作审计日志">
      <a-alert
        class="mb-4"
        show-icon
        type="warning"
        message="仅具备 audit:read 的平台主体可在近期 MFA 后查看"
        description="按数据库生成的审计序号倒序读取。响应中的前后摘要会在服务端递归脱敏，绝不返回密码、密钥、Token、Vault 引用、完整账户、回调地址或供应商端点。"
      />
      <a-form layout="vertical" @submit.prevent="load(true)">
        <a-row :gutter="16">
          <a-col :lg="6" :md="12" :xs="24">
            <a-form-item label="动作（精确匹配）">
              <a-input v-model:value="filters.action" autocomplete="off" />
            </a-form-item>
          </a-col>
          <a-col :lg="6" :md="12" :xs="24">
            <a-form-item label="资源类型（精确匹配）">
              <a-input
                v-model:value="filters.resourceType"
                autocomplete="off"
              />
            </a-form-item>
          </a-col>
          <a-col :lg="6" :md="12" :xs="24">
            <a-form-item label="商户号（精确匹配）">
              <a-input v-model:value="filters.merchantNo" autocomplete="off" />
            </a-form-item>
          </a-col>
          <a-col :lg="6" :md="12" :xs="24">
            <a-form-item label="当前 MFA 验证码">
              <a-input-password
                v-model:value="filters.mfaCode"
                :maxlength="6"
                inputmode="numeric"
              />
            </a-form-item>
          </a-col>
        </a-row>
        <a-button :loading="loading" html-type="submit" type="primary">
          查询审计日志
        </a-button>
      </a-form>
    </a-card>

    <a-card class="mt-5" :bordered="false" title="审计事件">
      <a-table
        :columns="columns"
        :data-source="items"
        :loading="loading"
        :pagination="false"
        row-key="id"
        :scroll="{ x: 1900 }"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'occurredAt'">
            {{ formatDate(record.occurredAt) }}
          </template>
          <template v-else-if="column.key === 'actor'">
            {{
              record.actorDisplayName ??
              record.actorLoginName ??
              record.actorUserId ??
              '系统'
            }}
          </template>
          <template v-else-if="column.key === 'merchant'">
            {{ record.merchantDisplayName ?? record.merchantNo ?? '—' }}
          </template>
          <template v-else-if="column.key === 'resource'">
            {{ record.resourceType }} ·
            {{ record.resourceId ?? '—' }}
          </template>
          <template v-else-if="column.key === 'sourceIp'">
            {{ record.sourceIp ?? '—' }}
          </template>
          <a-typography-text
            v-else-if="column.key === 'summary'"
            :content="summaryText(record.afterSummary ?? record.beforeSummary)"
            :ellipsis="{
              tooltip: summaryText(record.afterSummary ?? record.beforeSummary),
            }"
          />
          <a-button
            v-else-if="column.key === 'actions'"
            size="small"
            @click="openDetail(record)"
          >
            查看
          </a-button>
        </template>
      </a-table>
      <a-button
        v-if="nextAfterSequence"
        class="mt-4"
        :loading="loading"
        @click="load()"
      >
        加载更多
      </a-button>
      <a-empty
        v-else-if="items.length === 0 && !loading"
        class="mt-4"
        description="输入当前 MFA 后读取审计日志"
      />
    </a-card>

    <a-modal
      v-model:open="detailOpen"
      :footer="null"
      title="审计事件安全详情"
      width="860px"
    >
      <a-descriptions v-if="selected" bordered :column="1" size="small">
        <a-descriptions-item label="审计序号">
          {{ selected.auditSequence }}
        </a-descriptions-item>
        <a-descriptions-item label="时间（UTC+8）">
          {{ formatDate(selected.occurredAt) }}
        </a-descriptions-item>
        <a-descriptions-item label="动作">
          {{ selected.action }}
        </a-descriptions-item>
        <a-descriptions-item label="处理人">
          {{
            selected.actorDisplayName ??
            selected.actorLoginName ??
            selected.actorUserId ??
            '系统'
          }}
        </a-descriptions-item>
        <a-descriptions-item label="商户">
          {{ selected.merchantDisplayName ?? selected.merchantNo ?? '—' }}
        </a-descriptions-item>
        <a-descriptions-item label="资源">
          {{ selected.resourceType }} ·
          {{ selected.resourceId ?? '—' }}
        </a-descriptions-item>
        <a-descriptions-item label="请求 ID">
          {{ selected.requestId }}
        </a-descriptions-item>
        <a-descriptions-item label="来源 IP">
          {{ selected.sourceIp ?? '—' }}
        </a-descriptions-item>
        <a-descriptions-item label="理由">
          {{ selected.reason ?? '—' }}
        </a-descriptions-item>
        <a-descriptions-item label="变更前摘要">
          <pre class="m-0 whitespace-pre-wrap break-all">{{
            summaryText(selected.beforeSummary)
          }}</pre>
        </a-descriptions-item>
        <a-descriptions-item label="变更后摘要">
          <pre class="m-0 whitespace-pre-wrap break-all">{{
            summaryText(selected.afterSummary)
          }}</pre>
        </a-descriptions-item>
      </a-descriptions>
    </a-modal>
  </main>
</template>
