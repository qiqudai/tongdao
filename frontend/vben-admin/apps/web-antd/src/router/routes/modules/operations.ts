import type { RouteRecordRaw } from 'vue-router';

const mfaEnrollment = () => import('#/views/portal/mfa-enrollment.vue');

const routes: RouteRecordRaw[] = [
  {
    meta: {
      icon: 'lucide:shield-check',
      order: 60,
      title: '安全中心',
    },
    name: 'OperationsSecurity',
    path: '/security',
    children: [
      {
        component: () => import('#/views/operations/security/settings.vue'),
        meta: {
          icon: 'lucide:key-round',
          title: '登录与密码',
        },
        name: 'OperationsSecuritySettings',
        path: 'settings',
      },
      {
        component: mfaEnrollment,
        meta: {
          icon: 'lucide:badge-check',
          title: 'MFA 绑定',
        },
        name: 'OperationsMfa',
        path: 'mfa',
      },
      {
        component: () => import('#/views/operations/security/users.vue'),
        meta: {
          authority: ['security:user:read'],
          icon: 'lucide:users-round',
          title: '用户与角色',
        },
        name: 'OperationsSecurityUsers',
        path: 'users',
      },
      {
        component: () => import('#/views/operations/audit-events/index.vue'),
        meta: {
          authority: ['audit:read'],
          icon: 'lucide:scroll-text',
          title: '操作审计日志',
        },
        name: 'OperationsAuditEvents',
        path: 'audit-events',
      },
    ],
  },
  {
    meta: {
      icon: 'lucide:layout-dashboard',
      order: -1,
      title: '运营首页',
    },
    name: 'OperationsDashboard',
    path: '/dashboard',
    children: [
      {
        component: () => import('#/views/operations/suppliers/index.vue'),
        meta: {
          icon: 'lucide:factory',
          title: '供应商与对接版本',
        },
        name: 'SupplierConnections',
        path: 'suppliers',
      },
      {
        component: () => import('#/views/operations/dashboard/index.vue'),
        meta: {
          affixTab: true,
          icon: 'lucide:chart-no-axes-combined',
          title: '运营概览',
        },
        name: 'OperationsOverview',
        path: 'overview',
      },
    ],
  },
  {
    meta: {
      authority: ['merchant:read'],
      icon: 'lucide:building-2',
      order: 5,
      title: '商户管理',
    },
    name: 'MerchantManagement',
    path: '/merchants',
    children: [
      {
        component: () => import('#/views/operations/merchants/index.vue'),
        meta: {
          icon: 'lucide:contact-round',
          title: '商户、应用与产品',
        },
        name: 'MerchantList',
        path: 'list',
      },
      {
        component: () =>
          import('#/views/operations/merchants/integration-endpoints.vue'),
        meta: {
          icon: 'lucide:plug-zap',
          title: '商户接口地址',
        },
        name: 'MerchantIntegrationEndpoints',
        path: 'integration-endpoints',
      },
      {
        component: () =>
          import('#/views/operations/merchants/success-rate-thresholds.vue'),
        meta: {
          icon: 'lucide:chart-no-axes-combined',
          title: '成功率阈值',
        },
        name: 'MerchantSuccessRateThresholds',
        path: 'success-rate-thresholds',
      },
    ],
  },
  {
    meta: {
      authority: ['agent:read'],
      icon: 'lucide:network',
      order: 7,
      title: '代理管理',
    },
    name: 'AgentManagement',
    path: '/agents',
    children: [
      {
        component: () => import('#/views/operations/agents/index.vue'),
        meta: {
          icon: 'lucide:git-fork',
          title: '一级代理',
        },
        name: 'AgentList',
        path: 'list',
      },
    ],
  },
  {
    meta: {
      authority: ['product:read'],
      icon: 'lucide:package-check',
      order: 10,
      title: '产品与商户费率',
    },
    name: 'Products',
    path: '/products',
    children: [
      {
        component: () => import('#/views/operations/products/index.vue'),
        meta: {
          icon: 'lucide:boxes',
          title: '支付产品',
        },
        name: 'ProductList',
        path: 'list',
      },
    ],
  },
  {
    meta: {
      authority: ['order:read'],
      icon: 'lucide:receipt-text',
      order: 15,
      title: '订单管理',
    },
    name: 'OrderManagement',
    path: '/orders',
    children: [
      {
        component: () => import('#/views/operations/orders/index.vue'),
        meta: {
          icon: 'lucide:scroll-text',
          title: '支付订单',
        },
        name: 'PaymentOrders',
        path: 'payments',
      },
      {
        component: () => import('#/views/operations/cold-data/index.vue'),
        meta: {
          authority: ['archive:cold:read'],
          icon: 'lucide:archive-restore',
          title: '永久冷数据',
        },
        name: 'ColdDataRecovery',
        path: 'cold-data',
      },
    ],
  },
  {
    meta: {
      authority: ['settlement:read'],
      icon: 'lucide:wallet-cards',
      order: 18,
      title: '结算与资金',
    },
    name: 'SettlementManagement',
    path: '/settlements',
    children: [
      {
        component: () => import('#/views/operations/settlements/index.vue'),
        meta: {
          icon: 'lucide:file-check-2',
          title: '结算审核与外部登记',
        },
        name: 'SettlementOperations',
        path: 'operations',
      },
      {
        component: () =>
          import('#/views/operations/agent-settlements/index.vue'),
        meta: {
          authority: ['agent:settlement:read'],
          icon: 'lucide:badge-dollar-sign',
          title: '代理日结',
        },
        name: 'AgentSettlementOperations',
        path: 'agent-daily',
      },
    ],
  },
  {
    meta: {
      authority: ['channel:read'],
      icon: 'lucide:network',
      order: 20,
      title: '通道配置',
    },
    name: 'ChannelConfiguration',
    path: '/channels',
    children: [
      {
        component: () => import('#/views/operations/channels/index.vue'),
        meta: {
          icon: 'lucide:waypoints',
          title: '业务通道与费率',
        },
        name: 'ChannelList',
        path: 'rates',
      },
      {
        component: () => import('#/views/operations/routes/index.vue'),
        meta: {
          icon: 'lucide:git-branch-plus',
          title: '产品通道路由',
        },
        name: 'ProductChannelRoutes',
        path: 'routes',
      },
    ],
  },
];

export default routes;
