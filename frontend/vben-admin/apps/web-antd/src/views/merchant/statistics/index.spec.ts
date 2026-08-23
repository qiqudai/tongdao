import { flushPromises, mount } from '@vue/test-utils';

import Antd, { DatePicker } from 'ant-design-vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import MerchantStatistics from './index.vue';

const {
  listMerchantChannelDaily,
  listMerchantChannelSuccess,
  listMerchantDailyStatements,
} = vi.hoisted(() => ({
  listMerchantChannelDaily: vi.fn(),
  listMerchantChannelSuccess: vi.fn(),
  listMerchantDailyStatements: vi.fn(),
}));

vi.mock('#/api', () => ({
  listMerchantChannelDaily,
  listMerchantChannelSuccess,
  listMerchantDailyStatements,
}));
vi.mock('@vben/access', () => ({
  useAccess: () => ({ hasAccessByCodes: () => true }),
}));
vi.mock('vue-router', () => ({
  useRoute: () => ({ path: '/merchant-payin/dashboard/passageway-statistics' }),
}));

describe('merchant statistic filters', () => {
  beforeEach(() => {
    listMerchantChannelDaily.mockReset();
    listMerchantChannelSuccess.mockReset();
    listMerchantDailyStatements.mockReset();
    listMerchantChannelDaily.mockResolvedValue({
      items: [],
      summary: {},
    });
    listMerchantChannelSuccess.mockResolvedValue({
      asOf: '2026-07-27T00:00:00.000Z',
      items: [],
      summary: {},
      timeRange: {
        createdFrom: '2026-07-27T00:00:00.000Z',
        createdTo: '2026-07-27T01:00:00.000Z',
      },
    });
    listMerchantDailyStatements.mockResolvedValue({
      items: [],
      pagination: { total: 0 },
    });
  });

  it('uses two local date-time pickers for the observed statistic controls', async () => {
    const wrapper = mount(MerchantStatistics, { global: { plugins: [Antd] } });
    await flushPromises();

    const datePickers = wrapper.findAllComponents(DatePicker);
    expect(datePickers).toHaveLength(2);
    for (const datePicker of datePickers) {
      expect(datePicker.props('format')).toBe('YYYY-MM-DD HH:mm:ss');
      expect(datePicker.props('showTime')).toBe(true);
    }
  });

  it('renders 70.05% with the good success-rate label and green class returned by the API', async () => {
    listMerchantChannelSuccess.mockResolvedValue({
      asOf: '2026-07-27T00:00:00.000Z',
      items: [
        {
          channelCode: 'wechat',
          channelName: '微信支付',
          failedOrderCount: 2995,
          merchantFeeFen: 0,
          merchantSettlementFen: 0,
          orderCount: 10_000,
          paidAmountFen: 0,
          paidOrderCount: 7005,
          requestedAmountFen: 0,
          successRate: 0.7005,
          successRateLevel: 'good',
          unpaidAmountFen: 0,
          unpaidOrderCount: 2995,
        },
      ],
      summary: {
        merchantFeeFen: 0,
        merchantSettlementFen: 0,
        orderCount: 10_000,
        paidAmountFen: 0,
        paidOrderCount: 7005,
        requestedAmountFen: 0,
        successRate: 0.7005,
        successRateLevel: 'good',
        unpaidAmountFen: 0,
        unpaidOrderCount: 2995,
      },
      timeRange: {
        createdFrom: '2026-07-27T00:00:00.000Z',
        createdTo: '2026-07-27T01:00:00.000Z',
      },
    });
    const wrapper = mount(MerchantStatistics, { global: { plugins: [Antd] } });
    await flushPromises();

    expect(wrapper.text()).toContain('70.05%');
    expect(wrapper.text()).toContain('成功率较好');
    expect(wrapper.find('.statistics-rate--good').exists()).toBe(true);
  });
});
