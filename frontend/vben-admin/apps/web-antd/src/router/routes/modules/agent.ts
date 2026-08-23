import type { RouteRecordRaw } from 'vue-router';

const mfaEnrollment = () => import('#/views/portal/mfa-enrollment.vue');

const routes: RouteRecordRaw[] = [
  {
    meta: { icon: 'lucide:layout-dashboard', order: -1, title: '首页' },
    name: 'AgentDashboard',
    path: '/dashboard',
    children: [
      {
        component: () => import('#/views/partner/dashboard/index.vue'),
        meta: {
          affixTab: true,
          icon: 'lucide:chart-no-axes-combined',
          title: '代理概览',
        },
        name: 'AgentOverview',
        path: 'overview',
      },
    ],
  },
  {
    meta: { icon: 'lucide:receipt-text', order: 10, title: '订单管理' },
    name: 'AgentOrders',
    path: '/orders',
    children: [
      {
        component: () => import('#/views/agent/orders/index.vue'),
        meta: { icon: 'lucide:table-properties', title: '订单管理' },
        name: 'AgentCollectionOrders',
        path: 'index',
      },
    ],
  },
  {
    meta: { icon: 'lucide:wallet-cards', order: 20, title: '财务管理' },
    name: 'AgentFinance',
    path: '/finance',
    children: [
      {
        component: () => import('#/views/partner/finance/index.vue'),
        meta: { icon: 'lucide:list-tree', title: '资金变动记录' },
        name: 'AgentFinanceEntries',
        path: 'flow-records',
      },
      {
        component: () => import('#/views/partner/statistics/index.vue'),
        meta: { icon: 'lucide:chart-bar-big', title: '通道成功率分析' },
        name: 'AgentSuccessRate',
        path: 'passageway-statistics',
      },
      {
        component: () => import('#/views/partner/daily-statement/index.vue'),
        meta: { icon: 'lucide:calendar-days', title: '代理每日对账单' },
        name: 'AgentDailyStatement',
        path: 'daily-statement',
      },
    ],
  },
  {
    meta: { icon: 'lucide:chart-column-big', order: 30, title: '数据看板' },
    name: 'AgentDataBoard',
    path: '/data-board',
    children: [
      {
        component: () => import('#/views/partner/statistics/index.vue'),
        meta: { icon: 'lucide:table-properties', title: '通道简报' },
        name: 'AgentChannelDaily',
        path: 'passageway-daily-stats',
      },
    ],
  },
  {
    meta: { icon: 'lucide:hand-coins', order: 40, title: '提现管理' },
    name: 'AgentWithdrawals',
    path: '/withdrawals',
    children: [
      {
        component: () => import('#/views/partner/withdrawals/index.vue'),
        meta: { icon: 'lucide:wallet', title: '提现管理' },
        name: 'AgentWithdrawalList',
        path: 'index',
      },
    ],
  },
  {
    meta: { icon: 'lucide:percent', order: 50, title: '通道费率' },
    name: 'AgentRates',
    path: '/rates',
    children: [
      {
        component: () => import('#/views/partner/rates/index.vue'),
        meta: { icon: 'lucide:badge-percent', title: '通道费率' },
        name: 'AgentRateList',
        path: 'index',
      },
    ],
  },
  {
    meta: { icon: 'lucide:shield', order: 60, title: '安全中心' },
    name: 'AgentSecurity',
    path: '/security',
    children: [
      {
        component: mfaEnrollment,
        meta: { icon: 'lucide:badge-check', title: 'MFA' },
        name: 'AgentMfa',
        path: 'mfa',
      },
      {
        component: () => import('#/views/portal/sessions.vue'),
        meta: { icon: 'lucide:monitor-smartphone', title: '登录设备' },
        name: 'AgentLoginDevices',
        path: 'login-devices',
      },
    ],
  },
];

export default routes;
