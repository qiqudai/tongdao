import { flushPromises, mount } from '@vue/test-utils';

import Antd from 'ant-design-vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import PartnerDashboard from './index.vue';

const { getPartnerDashboard } = vi.hoisted(() => ({
  getPartnerDashboard: vi.fn(),
}));

vi.mock('#/api', () => ({ getPartnerDashboard }));
vi.mock('#/portal', () => ({ portal: { subjectType: 'agent' } }));

const dashboard = {
  asOf: '2026-07-28T00:00:00.000Z',
  availableBalance: {
    amountFen: '2345',
    updatedAt: null,
  },
  dataScope: 'live' as const,
  today: {
    businessDate: '2026-07-28',
    incomeFen: '1234',
    orderCount: 2,
    paidOrderCount: 1,
    successRate: 0.5,
  },
  trend: [{ businessDate: '2026-07-28', incomeFen: '1234', orderCount: 2 }],
};

describe('partner dashboard', () => {
  beforeEach(() => {
    getPartnerDashboard.mockReset();
    getPartnerDashboard.mockResolvedValue(dashboard);
  });

  it('renders the current agent dashboard from the real partner response', async () => {
    const wrapper = mount(PartnerDashboard, { global: { plugins: [Antd] } });
    await flushPromises();

    expect(getPartnerDashboard).toHaveBeenCalledTimes(1);
    expect(wrapper.text()).toContain('代理收益');
    expect(wrapper.text()).toContain('¥12.34');
    expect(wrapper.text()).toContain('2笔');
    expect(wrapper.text()).toContain('余额更新时间：—');
  });

  it('does not render zero-value fallback data when the dashboard request fails', async () => {
    getPartnerDashboard.mockRejectedValue(new Error('network failure'));
    const wrapper = mount(PartnerDashboard, { global: { plugins: [Antd] } });
    await flushPromises();

    expect(wrapper.text()).toContain('仪表盘实时数据暂时无法读取');
    expect(wrapper.text()).toContain('重新读取');
    expect(wrapper.text()).not.toContain('¥0.00');
  });
});
