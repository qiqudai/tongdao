import { flushPromises, mount } from '@vue/test-utils';

import Antd from 'ant-design-vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import MerchantDashboard from './index.vue';

const { getMerchantDashboard, renderEcharts } = vi.hoisted(() => ({
  getMerchantDashboard: vi.fn(),
  renderEcharts: vi.fn(),
}));

vi.mock('#/api', () => ({ getMerchantDashboard }));
vi.mock('@vben/access', () => ({
  useAccess: () => ({ hasAccessByCodes: () => true }),
}));
vi.mock('@vben/plugins/echarts', () => ({
  EchartsUI: { template: '<div data-testid="merchant-dashboard-trend" />' },
  useEcharts: () => ({ renderEcharts }),
}));

const dashboard = {
  asOf: '2026-07-28T00:00:00.000Z',
  availableBalanceFen: 2345,
  incomeTrend: [
    { businessDate: '2026-07-28', merchantSettlementFen: 1234, orderCount: 2 },
  ],
  timezone: 'Asia/Shanghai',
  today: {
    merchantSettlementFen: 1234,
    orderCount: 2,
    paidOrderCount: 1,
    successRate: 0.5,
    successRateLevel: 'normal',
    unpaidOrderCount: 1,
  },
};

describe('merchant dashboard', () => {
  beforeEach(() => {
    getMerchantDashboard.mockReset();
    renderEcharts.mockReset();
    getMerchantDashboard.mockResolvedValue(dashboard);
  });

  it('renders the real dashboard response', async () => {
    const wrapper = mount(MerchantDashboard, { global: { plugins: [Antd] } });
    await flushPromises();

    expect(getMerchantDashboard).toHaveBeenCalledTimes(1);
    expect(renderEcharts).toHaveBeenCalledTimes(1);
    expect(wrapper.text()).toContain('仪表板');
    expect(wrapper.text()).toContain('¥12.34');
    expect(wrapper.text()).toContain('2笔');
  });

  it('shows a retryable error instead of a blank dashboard', async () => {
    getMerchantDashboard.mockRejectedValue(new Error('network failure'));
    const wrapper = mount(MerchantDashboard, { global: { plugins: [Antd] } });
    await flushPromises();

    expect(wrapper.text()).toContain('仪表盘实时数据暂时无法读取');
    expect(wrapper.text()).toContain('重新读取');
  });

  it('shows the dashboard data even if chart rendering has not completed', async () => {
    renderEcharts.mockReturnValue(new Promise(() => undefined));
    const wrapper = mount(MerchantDashboard, { global: { plugins: [Antd] } });
    await flushPromises();

    expect(wrapper.text()).toContain('¥12.34');
  });

  it('renders the backend-provided good level without using a low-success color', async () => {
    getMerchantDashboard.mockResolvedValue({
      ...dashboard,
      today: {
        ...dashboard.today,
        successRate: 0.7005,
        successRateLevel: 'good',
      },
    });
    const wrapper = mount(MerchantDashboard, { global: { plugins: [Antd] } });
    await flushPromises();

    expect(wrapper.text()).toContain('成功率较好');
    expect(wrapper.find('.dashboard-overview-card--rate-good').exists()).toBe(
      true,
    );
  });
});
