import type { RouteRecordRaw } from 'vue-router';

const mfaEnrollment = () => import('#/views/portal/mfa-enrollment.vue');

const routes: RouteRecordRaw[] = [
  {
    meta: {
      icon: 'lucide:layout-dashboard',
      order: -10,
      title: '代收商户仪表板',
    },
    name: 'MerchantPayinDashboard',
    path: '/merchant-payin/dashboard',
    children: [
      {
        component: () => import('#/views/merchant/dashboard/index.vue'),
        meta: {
          affixTab: true,
          icon: 'lucide:chart-no-axes-combined',
          title: '仪表板',
        },
        name: 'MerchantPayinDashboardIndex',
        path: 'index',
      },
    ],
  },
  {
    meta: { icon: 'lucide:receipt-text', order: 1, title: '代收订单管理' },
    name: 'MerchantPayinOrders',
    path: '/merchant-payin/orders',
    children: [
      {
        component: () => import('#/views/merchant/orders/index.vue'),
        meta: { icon: 'lucide:list', title: '订单管理' },
        name: 'MerchantPayinOrdersIndex',
        path: 'index',
      },
    ],
  },
  {
    meta: { icon: 'lucide:wallet-cards', order: 2, title: '代收财务管理' },
    name: 'MerchantPayinFinance',
    path: '/merchant-payin/finance',
    children: [
      {
        component: () => import('#/views/merchant/finance/entries.vue'),
        meta: { icon: 'lucide:list-tree', title: '资金变动记录' },
        name: 'MerchantPayinFinanceFlowRecords',
        path: 'flow-records',
      },
      {
        component: () => import('#/views/merchant/statistics/index.vue'),
        meta: {
          icon: 'lucide:chart-no-axes-combined',
          title: '通道成功率分析',
        },
        name: 'MerchantPayinFinancePassagewayStatistics',
        path: 'passageway-statistics',
      },
      {
        component: () => import('#/views/merchant/statistics/index.vue'),
        meta: { icon: 'lucide:calendar-days', title: '商户对账单' },
        name: 'MerchantPayinFinanceDailyStatement',
        path: 'daily-statement',
      },
    ],
  },
  {
    meta: { icon: 'lucide:chart-column-big', order: 3, title: '数据看板' },
    name: 'MerchantPayinDataBoard',
    path: '/merchant-payin/data-board',
    children: [
      {
        component: () => import('#/views/merchant/statistics/index.vue'),
        meta: { icon: 'lucide:table-properties', title: '通道简报' },
        name: 'MerchantPayinDataBoardPassagewayDailyStats',
        path: 'passageway-daily-stats',
      },
    ],
  },
  {
    meta: { icon: 'lucide:hand-coins', order: 4, title: '提现管理' },
    name: 'MerchantPayinWithdrawal',
    path: '/merchant-payin/withdrawal',
    children: [
      {
        component: () => import('#/views/merchant/withdrawal/index.vue'),
        meta: { icon: 'lucide:banknote-arrow-up', title: '提现管理' },
        name: 'MerchantPayinWithdrawalIndex',
        path: 'index',
      },
    ],
  },
  {
    meta: { icon: 'lucide:route', order: 5, title: '代收通道管理' },
    name: 'MerchantPayinChannel',
    path: '/merchant-payin/channel',
    children: [
      {
        component: () => import('#/views/merchant/channel/rate/index.vue'),
        meta: { icon: 'lucide:percent', title: '通道费率' },
        name: 'MerchantPayinChannelRate',
        path: 'rate',
      },
      {
        component: () => import('#/views/merchant/channel/params/index.vue'),
        meta: { icon: 'lucide:plug-zap', title: '对接参数' },
        name: 'MerchantPayinChannelParams',
        path: 'params',
      },
    ],
  },
  {
    meta: { icon: 'lucide:code-xml', order: 10, title: '开发者中心' },
    name: 'MerchantDeveloper',
    path: '/developer',
    children: [
      {
        component: () => import('#/views/merchant/notifications/index.vue'),
        meta: { icon: 'lucide:bell-ring', title: '回调日志' },
        name: 'MerchantCallbacks',
        path: 'callbacks',
      },
      {
        component: () => import('#/views/merchant/docs/index.vue'),
        meta: { icon: 'lucide:book-open', title: '接口文档' },
        name: 'MerchantDocs',
        path: 'docs',
      },
    ],
  },
  {
    meta: { icon: 'lucide:shield', order: 50, title: '安全中心' },
    name: 'MerchantSecurity',
    path: '/security',
    children: [
      {
        component: mfaEnrollment,
        meta: { icon: 'lucide:badge-check', title: 'MFA' },
        name: 'MerchantMfa',
        path: 'mfa',
      },
      {
        component: () => import('#/views/portal/sessions.vue'),
        meta: { icon: 'lucide:monitor-smartphone', title: '登录设备' },
        name: 'MerchantLoginDevices',
        path: 'login-devices',
      },
    ],
  },
];

export default routes;
