<script lang="ts" setup>
import type { ManageOrderFinancialOverview } from '#/api';

import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';

import { useAccess } from '@vben/access';

import { getManageOrderFinancialOverview } from '#/api';
import { formatFenString } from '#/views/portal/format';

const router = useRouter();
const { hasAccessByCodes } = useAccess();
const financialOverview = ref<ManageOrderFinancialOverview>();
const financialOverviewError = ref('');
const financialOverviewLoading = ref(false);
const canReadFinancialOverview = computed(() =>
  hasAccessByCodes(['order:financial:read']),
);

const quickLinks = [
  {
    description: '查看商户主体、应用和已生效产品费率。',
    path: '/merchants/list',
    title: '商户管理',
  },
  {
    description: '查看并维护对外支付产品。',
    path: '/products/list',
    title: '支付产品',
  },
  {
    description: '查看业务通道及已发布的不可变费率版本。',
    path: '/channels/rates',
    title: '业务通道与费率',
  },
  {
    description: '按产品查看并提交受审计的路由版本。',
    path: '/channels/routes',
    title: '产品通道路由',
  },
];

async function refreshFinancialOverview() {
  if (!canReadFinancialOverview.value) return;
  financialOverviewLoading.value = true;
  financialOverviewError.value = '';
  try {
    financialOverview.value = await getManageOrderFinancialOverview();
  } catch {
    financialOverviewError.value =
      '当日成功收款汇总暂时无法读取；不会显示缓存或演示金额。';
  } finally {
    financialOverviewLoading.value = false;
  }
}

function formatSignedFen(value: string) {
  return value.startsWith('-')
    ? `-${formatFenString(value.slice(1))}`
    : formatFenString(value);
}

onMounted(refreshFinancialOverview);
</script>

<template>
  <main class="p-5">
    <a-alert
      show-icon
      type="info"
      message="运营首页只展示服务端已验证的实时数据"
    >
      <template #description>
        成功收款、成本和利润仅统计热库中状态为 paid
        且已有不可变财务快照的订单，按 UTC+8 自然日计算。银行到账与 USDT
        估值不会在此页面伪造。
      </template>
    </a-alert>

    <section class="mt-5 grid gap-4 md:grid-cols-2">
      <a-card title="当日成功收款与利润（UTC+8）" :bordered="false">
        <a-spin :spinning="financialOverviewLoading">
          <template v-if="canReadFinancialOverview && financialOverview">
            <p class="m-0 text-3xl font-semibold">
              {{ formatFenString(financialOverview.paidAmountFen) }}
            </p>
            <p class="mb-0 mt-2 text-gray-500">
              成功订单 {{ financialOverview.paidOrderCount }} 笔
            </p>
            <a-descriptions class="mt-4" :column="1" size="small">
              <a-descriptions-item label="商户运营费">
                {{ formatFenString(financialOverview.merchantOperatingFeeFen) }}
              </a-descriptions-item>
              <a-descriptions-item label="供应商成本">
                {{ formatFenString(financialOverview.supplierCostFeeFen) }}
              </a-descriptions-item>
              <a-descriptions-item label="代理运营费">
                {{ formatFenString(financialOverview.agentOperatingFeeFen) }}
              </a-descriptions-item>
              <a-descriptions-item label="通道总成本">
                {{ formatFenString(financialOverview.totalCostFen) }}
              </a-descriptions-item>
              <a-descriptions-item label="平台利润">
                {{ formatSignedFen(financialOverview.platformProfitFen) }}
              </a-descriptions-item>
            </a-descriptions>
            <a-alert
              v-if="
                financialOverview.completeFinancialSnapshotPaidOrderCount !==
                financialOverview.paidOrderCount
              "
              class="mt-3"
              show-icon
              type="warning"
              :message="`成本利润仅覆盖 ${financialOverview.completeFinancialSnapshotPaidOrderCount}/${financialOverview.paidOrderCount} 笔成功订单`"
              description="缺少不可变成本快照的历史订单不会被计入成本或利润，避免以当前配置倒推历史资金事实。"
            />
            <p class="mb-0 mt-1 text-xs text-gray-400">
              统计区间：{{
                new Date(
                  financialOverview.timeRange.createdFrom,
                ).toLocaleString('zh-CN', {
                  timeZone: financialOverview.timezone,
                })
              }}
              至
              {{
                new Date(financialOverview.timeRange.createdTo).toLocaleString(
                  'zh-CN',
                  { timeZone: financialOverview.timezone },
                )
              }}
            </p>
          </template>
          <template v-else-if="canReadFinancialOverview">
            <p class="m-0 text-gray-500">
              {{ financialOverviewError || '正在读取实时汇总…' }}
            </p>
            <a-button
              v-if="financialOverviewError"
              class="mt-3"
              @click="refreshFinancialOverview"
            >
              重新读取
            </a-button>
          </template>
          <p v-else class="m-0 text-gray-500">当前角色无财务汇总读取权限。</p>
        </a-spin>
      </a-card>
      <a-card title="USDT 参考值" :bordered="false">
        <p class="m-0 text-gray-500">
          尚未显示。系统尚未配置经确认的 OKX
          第四档大宗报价数据契约，因此不会以不明来源估算 USDT。
        </p>
      </a-card>
    </section>

    <section class="mt-5 grid gap-4 md:grid-cols-3 xl:grid-cols-4">
      <a-card
        v-for="item in quickLinks"
        :key="item.path"
        :title="item.title"
        :bordered="false"
      >
        <p class="mb-4 text-gray-500">{{ item.description }}</p>
        <a-button type="primary" @click="router.push(item.path)">
          进入页面
        </a-button>
      </a-card>
    </section>

    <a-card class="mt-5" title="安全边界" :bordered="false">
      <ul class="m-0 list-disc space-y-2 pl-5 text-gray-600">
        <li>
          所有产品、通道和路由写操作由服务端校验权限、近期
          MFA、版本化配置直发与不可变审计；双人审批仅保留在结算域。
        </li>
        <li>
          通道账号的供应商成本与代理运营费会在下单时按四舍五入到分写入订单快照；商户运营费低于通道总成本时，服务端拒绝创建订单。
        </li>
        <li>
          当前没有前端或后端页面可以发起真实收款、玩家代付、银行打款或人工订单成功。
        </li>
      </ul>
    </a-card>
  </main>
</template>
