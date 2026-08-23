<script lang="ts" setup>
import type {
  ManageMerchantNotificationAttempt,
  ManageOrder,
  ManageOrderDetail,
} from '#/api';

import { computed, onMounted, reactive, ref } from 'vue';

import { useAccess } from '@vben/access';

import { message } from 'ant-design-vue';

import {
  assertRecentMfa,
  dispatchManageOrderManualNotification,
  getManageOrder,
  listManageOrderNotificationAttempts,
  listManageOrders,
  updateManageOrderNotificationTarget,
} from '#/api';
import {
  formatDate,
  formatFen,
  formatStatus,
  lastDayRange,
  statusOptions,
} from '#/views/portal/format';

const { hasAccessByCodes } = useAccess();
const detail = ref<ManageOrderDetail>();
const detailOpen = ref(false);
const loading = ref(false);
const notificationAction = ref<'manual' | 'target'>('manual');
const notificationActionOpen = ref(false);
const notificationForm = reactive({ mfaCode: '', targetUrl: '' });
const notificationAttempts = ref<ManageMerchantNotificationAttempt[]>([]);
const notificationAttemptsCursor = ref<null | {
  attemptId: string;
  startedAt: string;
}>(null);
const orders = ref<ManageOrder[]>([]);
const range = lastDayRange();
const filters = reactive({
  amountFromFen: undefined as number | undefined,
  amountToFen: undefined as number | undefined,
  appId: '',
  createdFrom: range.createdFrom,
  createdTo: range.createdTo,
  merchantNo: '',
  merchantOrderNo: '',
  notificationStatus: '',
  orderStatus: undefined as ManageOrder['orderStatus'] | undefined,
  productCode: '',
  reconciliationStatus: '',
  repairStatus: '',
});
const columns = [
  { key: 'createdAt', title: '创建时间（UTC+8）', width: 190 },
  { dataIndex: 'platformOrderId', title: '平台订单号', width: 250 },
  { key: 'merchant', title: '商户 / 应用', width: 230 },
  { dataIndex: 'merchantOrderNo', title: '商户订单号', width: 190 },
  { dataIndex: 'productCode', title: '产品', width: 150 },
  { key: 'amount', title: '金额', width: 120 },
  { key: 'states', title: '支付 / 通知 / 对账 / 修复', width: 240 },
  { key: 'actions', fixed: 'right', title: '操作', width: 100 },
];
const canManualNotification = computed(() =>
  hasAccessByCodes(['order:notification:manual']),
);
const canUpdateNotificationTarget = computed(() =>
  hasAccessByCodes(['order:notification:target:write']),
);
const notificationActionTitle = computed(() =>
  notificationAction.value === 'manual' ? '手动回调商户' : '修改商户回调地址',
);

async function refresh() {
  loading.value = true;
  try {
    const response = await listManageOrders({
      amountFromFen: filters.amountFromFen,
      amountToFen: filters.amountToFen,
      appId: filters.appId || undefined,
      createdFrom: filters.createdFrom,
      createdTo: filters.createdTo,
      merchantNo: filters.merchantNo || undefined,
      merchantOrderNo: filters.merchantOrderNo || undefined,
      notificationStatus: filters.notificationStatus || undefined,
      orderStatus: filters.orderStatus,
      productCode: filters.productCode || undefined,
      reconciliationStatus: filters.reconciliationStatus || undefined,
      repairStatus: filters.repairStatus || undefined,
    });
    orders.value = response.items;
  } finally {
    loading.value = false;
  }
}

async function openDetail(order: ManageOrder) {
  loading.value = true;
  try {
    detail.value = await getManageOrder(order.platformOrderId);
    await loadNotificationAttempts(true);
    detailOpen.value = true;
  } finally {
    loading.value = false;
  }
}

async function loadNotificationAttempts(reset = false) {
  if (!detail.value?.notification) {
    notificationAttempts.value = [];
    notificationAttemptsCursor.value = null;
    return;
  }
  const cursor = reset ? null : notificationAttemptsCursor.value;
  const page = await listManageOrderNotificationAttempts({
    afterAttemptId: cursor?.attemptId,
    afterStartedAt: cursor?.startedAt,
    orderId: detail.value.platformOrderId,
  });
  notificationAttempts.value = reset
    ? page.items
    : [...notificationAttempts.value, ...page.items];
  notificationAttemptsCursor.value = page.nextCursor;
}

async function loadMoreNotificationAttempts() {
  loading.value = true;
  try {
    await loadNotificationAttempts();
  } finally {
    loading.value = false;
  }
}

function openNotificationAction(action: 'manual' | 'target') {
  if (!detail.value) throw new TypeError('请先打开订单详情。');
  notificationAction.value = action;
  notificationForm.mfaCode = '';
  notificationForm.targetUrl = '';
  notificationActionOpen.value = true;
}

function closeNotificationAction() {
  notificationActionOpen.value = false;
  notificationForm.mfaCode = '';
  notificationForm.targetUrl = '';
}

async function submitNotificationAction() {
  if (!detail.value) throw new TypeError('请先打开订单详情。');
  if (!notificationForm.mfaCode)
    throw new TypeError('请输入当前会话 MFA 验证码。');
  if (notificationAction.value === 'target' && !notificationForm.targetUrl) {
    throw new TypeError('请输入完整的 HTTPS 回调地址。');
  }
  await assertRecentMfa(notificationForm.mfaCode);
  loading.value = true;
  try {
    if (notificationAction.value === 'target') {
      await updateManageOrderNotificationTarget(
        detail.value.platformOrderId,
        notificationForm.targetUrl,
      );
      message.success('回调地址已立即生效；系统不会在页面回显原地址。');
    } else {
      const result = await dispatchManageOrderManualNotification(
        detail.value.platformOrderId,
      );
      message[
        result.notificationStatus === 'delivered' ? 'success' : 'warning'
      ](
        result.notificationStatus === 'delivered'
          ? '商户回调已收到 2xx 响应。'
          : `手动回调未确认成功，当前通知状态：${formatStatus(result.notificationStatus)}。`,
      );
    }
    detail.value = await getManageOrder(detail.value.platformOrderId);
    await loadNotificationAttempts(true);
    await refresh();
    closeNotificationAction();
  } finally {
    loading.value = false;
  }
}

onMounted(refresh);
</script>

<template>
  <main class="p-5">
    <a-card :bordered="false" title="支付订单">
      <a-alert
        class="mb-4"
        show-icon
        type="info"
        message="实时订单运营查询"
        description="仅查询实时库，单次时间范围最长 90 天。支付、通知、对账、修复状态相互独立；通知详情只展示安全状态和投递结果，不回显回调地址、签名、供应商凭据、成本或利润。运维/超管可替换回调地址；客服、运维和超管可在近期 MFA 后手动回调。"
      />
      <a-form class="mb-4" layout="vertical" @submit.prevent="refresh">
        <div class="grid grid-cols-1 gap-x-3 md:grid-cols-2 xl:grid-cols-4">
          <a-form-item label="开始时间（ISO UTC）">
            <a-input v-model:value="filters.createdFrom" />
          </a-form-item>
          <a-form-item label="结束时间（ISO UTC）">
            <a-input v-model:value="filters.createdTo" />
          </a-form-item>
          <a-form-item label="商户号">
            <a-input v-model:value="filters.merchantNo" />
          </a-form-item>
          <a-form-item label="应用 App ID">
            <a-input v-model:value="filters.appId" />
          </a-form-item>
          <a-form-item label="商户订单号">
            <a-input v-model:value="filters.merchantOrderNo" />
          </a-form-item>
          <a-form-item label="产品编码">
            <a-input v-model:value="filters.productCode" />
          </a-form-item>
          <a-form-item label="支付状态">
            <a-select
              v-model:value="filters.orderStatus"
              allow-clear
              :options="
                statusOptions([
                  'created',
                  'routing',
                  'awaiting_payment',
                  'unknown',
                  'paid',
                  'failed',
                  'expired',
                  'closed',
                ])
              "
            />
          </a-form-item>
          <a-form-item label="通知状态">
            <a-input v-model:value="filters.notificationStatus" />
          </a-form-item>
          <a-form-item label="对账状态">
            <a-input v-model:value="filters.reconciliationStatus" />
          </a-form-item>
          <a-form-item label="修复状态">
            <a-input v-model:value="filters.repairStatus" />
          </a-form-item>
          <a-form-item label="最小金额（分）">
            <a-input-number
              v-model:value="filters.amountFromFen"
              :min="0"
              class="w-full"
            />
          </a-form-item>
          <a-form-item label="最大金额（分）">
            <a-input-number
              v-model:value="filters.amountToFen"
              :min="0"
              class="w-full"
            />
          </a-form-item>
        </div>
        <a-button html-type="submit" :loading="loading" type="primary">
          查询
        </a-button>
      </a-form>
      <a-table
        :columns="columns"
        :data-source="orders"
        :loading="loading"
        :pagination="false"
        row-key="platformOrderId"
        :scroll="{ x: 1480 }"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'createdAt'">
            {{ formatDate(record.createdAt) }}
          </template>
          <template v-else-if="column.key === 'merchant'">
            {{ record.merchantNo }}<br /><span class="text-gray-500">{{ record.merchantDisplayName }} · {{ record.appId }}</span>
          </template>
          <template v-else-if="column.key === 'amount'">
            {{ formatFen(record.amountFen) }}
          </template>
          <template v-else-if="column.key === 'states'">
            <a-tag
              :color="
                record.orderStatus === 'paid'
                  ? 'green'
                  : record.orderStatus === 'failed'
                    ? 'red'
                    : 'orange'
              "
            >
              {{ formatStatus(record.orderStatus) }}
            </a-tag>
            <span class="block text-gray-500">{{ formatStatus(record.notificationStatus) }} /
              {{ formatStatus(record.reconciliationStatus) }} /
              {{ formatStatus(record.repairStatus) }}</span>
          </template>
          <a-button
            v-else-if="column.key === 'actions'"
            size="small"
            @click="openDetail(record)"
          >
            详情
          </a-button>
        </template>
      </a-table>
    </a-card>
    <a-drawer
      v-model:open="detailOpen"
      placement="right"
      size="large"
      title="订单详情"
    >
      <a-empty v-if="!detail" />
      <template v-else>
        <a-descriptions bordered :column="1" size="small">
          <a-descriptions-item label="平台订单号">
            {{ detail.platformOrderId }}
          </a-descriptions-item>
          <a-descriptions-item label="商户 / 应用">
            {{ detail.merchantNo }} · {{ detail.merchantDisplayName }} ·
            {{ detail.appId }}
          </a-descriptions-item>
          <a-descriptions-item label="商户订单号">
            {{ detail.merchantOrderNo }}
          </a-descriptions-item>
          <a-descriptions-item label="产品 / 金额">
            {{ detail.productCode }} ·
            {{ formatFen(detail.amountFen) }}
          </a-descriptions-item>
          <a-descriptions-item label="状态">
            {{ formatStatus(detail.orderStatus) }} /
            {{ formatStatus(detail.notificationStatus) }} /
            {{ formatStatus(detail.reconciliationStatus) }} /
            {{ formatStatus(detail.repairStatus) }}
          </a-descriptions-item>
          <a-descriptions-item label="实时库来源">
            {{ detail.storageTier }}
          </a-descriptions-item>
        </a-descriptions>
        <a-divider>商户通知</a-divider>
        <a-empty
          v-if="!detail.notification"
          description="该订单尚未进入商户通知投递流程"
        />
        <template v-else>
          <a-descriptions bordered :column="1" size="small">
            <a-descriptions-item label="投递状态">
              <a-tag
                :color="
                  detail.notification.state === 'delivered'
                    ? 'green'
                    : detail.notification.state === 'failed'
                      ? 'red'
                      : 'orange'
                "
              >
                {{ formatStatus(detail.notification.state) }}
              </a-tag>
              自动尝试 {{ detail.notification.automaticAttemptCount }} / 53
            </a-descriptions-item>
            <a-descriptions-item label="下次自动尝试">
              {{
                detail.notification.nextAttemptAt
                  ? formatDate(detail.notification.nextAttemptAt)
                  : '—'
              }}
            </a-descriptions-item>
            <a-descriptions-item label="最近安全错误">
              {{
                detail.notification.lastErrorCode
                  ? `${detail.notification.lastErrorCode} · ${detail.notification.lastErrorSafe ?? ''}`
                  : '—'
              }}
            </a-descriptions-item>
            <a-descriptions-item label="成功时间">
              {{
                detail.notification.deliveredAt
                  ? formatDate(detail.notification.deliveredAt)
                  : '—'
              }}
            </a-descriptions-item>
          </a-descriptions>
          <a-space class="mt-3">
            <a-button
              v-if="canManualNotification"
              type="primary"
              @click="openNotificationAction('manual')"
            >
              手动回调
            </a-button>
            <a-button
              v-if="canUpdateNotificationTarget"
              @click="openNotificationAction('target')"
            >
              修改回调地址
            </a-button>
          </a-space>
          <a-table
            class="mt-3"
            :data-source="notificationAttempts"
            :pagination="false"
            row-key="attemptId"
            size="small"
          >
            <a-table-column
              data-index="triggerType"
              title="触发方式"
              width="110"
            />
            <a-table-column
              data-index="automaticAttemptNo"
              title="自动序号"
              width="100"
            >
              <template #default="{ record }">
                {{ record.automaticAttemptNo ?? '人工' }}
              </template>
            </a-table-column>
            <a-table-column title="开始时间" width="180">
              <template #default="{ record }">
                {{ formatDate(record.startedAt) }}
              </template>
            </a-table-column>
            <a-table-column data-index="outcome" title="结果" width="100">
              <template #default="{ record }">
                {{ record.outcome ?? '进行中' }}
              </template>
            </a-table-column>
            <a-table-column data-index="responseStatus" title="HTTP" width="90">
              <template #default="{ record }">
                {{ record.responseStatus ?? '—' }}
              </template>
            </a-table-column>
            <a-table-column title="完成时间" width="180">
              <template #default="{ record }">
                {{ record.completedAt ? formatDate(record.completedAt) : '—' }}
              </template>
            </a-table-column>
          </a-table>
          <a-button
            v-if="notificationAttemptsCursor"
            class="mt-3"
            :loading="loading"
            @click="loadMoreNotificationAttempts"
          >
            加载更早记录
          </a-button>
        </template>
        <a-divider>状态时间线</a-divider>
        <a-timeline>
          <a-timeline-item
            v-for="event in detail.events"
            :key="`${event.occurredAt}-${event.eventType}`"
          >
            <strong>{{ event.eventType }}</strong> · {{ event.source }}<br />{{
              formatStatus(event.fromStatus)
            }}
            → {{ formatStatus(event.toStatus) }} ·
            {{ formatDate(event.occurredAt) }}
          </a-timeline-item>
        </a-timeline>
      </template>
    </a-drawer>

    <a-modal
      v-model:open="notificationActionOpen"
      :confirm-loading="loading"
      :title="notificationActionTitle"
      @cancel="closeNotificationAction"
      @ok="submitNotificationAction"
    >
      <a-alert
        class="mb-4"
        show-icon
        :type="notificationAction === 'manual' ? 'warning' : 'error'"
        :message="
          notificationAction === 'manual'
            ? '将立即向当前地址发起一次真实 HTTPS 回调'
            : '替换后立即影响后续自动与人工回调'
        "
        :description="
          notificationAction === 'manual'
            ? '服务端以受控 DNS、固定 HTTPS 连接和无重定向策略投递；2xx 才视为成功。人工投递不消耗自动 53 次预算。'
            : '为避免敏感地址泄露，页面不会回显当前完整地址。请输入替换后的完整 HTTPS 地址；签名字段名称不得出现在 URL 查询参数中。'
        "
      />
      <a-form layout="vertical">
        <a-form-item
          v-if="notificationAction === 'target'"
          label="新的完整 HTTPS 回调地址"
        >
          <a-input
            v-model:value="notificationForm.targetUrl"
            placeholder="https://merchant.example.com:8443/payment-notify?tenant=blue"
          />
        </a-form-item>
        <a-form-item label="当前会话 MFA 验证码">
          <a-input-password
            v-model:value="notificationForm.mfaCode"
            :maxlength="6"
            inputmode="numeric"
          />
        </a-form-item>
      </a-form>
    </a-modal>
  </main>
</template>
