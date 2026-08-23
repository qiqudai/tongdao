const portals = {
  agent: {
    homePath: '/dashboard/overview',
    loginLabel: '代理账号',
    mfaPath: '/security/mfa',
    portalName: '代理门户',
    subjectType: 'agent',
  },
  channel: {
    homePath: '/dashboard/overview',
    loginLabel: '渠道账号',
    mfaPath: '/security/mfa',
    portalName: '渠道门户',
    subjectType: 'channel',
  },
  manage: {
    homePath: '/dashboard/overview',
    loginLabel: '运营账号',
    mfaPath: '/security/mfa',
    portalName: '运营平台',
    subjectType: 'platform',
  },
  merchant: {
    homePath: '/merchant-payin/dashboard/index',
    loginLabel: '商户账号',
    mfaPath: '/security/mfa',
    portalName: '商户门户',
    subjectType: 'merchant',
  },
} as const;

const portalName = import.meta.env.VITE_PORTAL ?? 'manage';

if (!(portalName in portals)) {
  throw new Error(`不支持的门户构建配置：${portalName}`);
}

export const portal = portals[portalName as keyof typeof portals];
export const isAgentPortal = portalName === 'agent';
export const isChannelPortal = portalName === 'channel';
export const isManagePortal = portalName === 'manage';
export const isMerchantPortal = portalName === 'merchant';
export type PortalSubjectType = (typeof portal)['subjectType'];
