import { flushPromises, mount } from '@vue/test-utils';

import Antd from 'ant-design-vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import MerchantOrders from './index.vue';

const {
  cancelMerchantExport,
  createMerchantOrderExport,
  downloadMerchantExport,
  getMerchantOrder,
  listMerchantExports,
  listMerchantOrders,
  listMerchantProducts,
} = vi.hoisted(() => ({
  cancelMerchantExport: vi.fn(),
  createMerchantOrderExport: vi.fn(),
  downloadMerchantExport: vi.fn(),
  getMerchantOrder: vi.fn(),
  listMerchantExports: vi.fn(),
  listMerchantOrders: vi.fn(),
  listMerchantProducts: vi.fn(),
}));

vi.mock('#/api', () => ({
  cancelMerchantExport,
  createMerchantOrderExport,
  downloadMerchantExport,
  getMerchantOrder,
  listMerchantExports,
  listMerchantOrders,
  listMerchantProducts,
}));

describe('merchant order filters', () => {
  beforeEach(() => {
    getMerchantOrder.mockReset();
    listMerchantOrders.mockReset();
    listMerchantExports.mockReset();
    createMerchantOrderExport.mockReset();
    listMerchantOrders.mockResolvedValue({
      items: [],
      pagination: { total: 0 },
    });
    listMerchantProducts.mockResolvedValue({ items: [] });
    listMerchantExports.mockResolvedValue({ items: [] });
    createMerchantOrderExport.mockResolvedValue({
      asOf: '2026-07-27T00:00:00.000Z',
      cancelledAt: null,
      columnVersion: 'merchant-orders-v1',
      completedAt: null,
      createdAt: '2026-07-27T00:00:00.000Z',
      dataScope: 'live',
      downloadAvailable: false,
      exportId: '019f9e83-2c5b-7f51-8030-1b26d7898719',
      exportType: 'orders',
      failure: null,
      fileDeletedAt: null,
      fileExpiresAt: null,
      normalizedFilters: {},
      revokedAt: null,
      rowCount: 0,
      snapshotHash: 'a'.repeat(64),
      startedAt: null,
      state: 'queued',
    });
  });

  it('collapses advanced filters without clearing their values', async () => {
    const wrapper = mount(MerchantOrders, { global: { plugins: [Antd] } });
    await flushPromises();

    const advanced = wrapper.get('.merchant-order-filter-advanced');
    const toggle = wrapper.get(
      '[data-testid="merchant-order-filter-collapse"]',
    );

    expect(advanced.attributes('style') ?? '').not.toContain('display: none');
    expect(toggle.text()).toBe('收起');

    await toggle.trigger('click');

    expect(advanced.attributes('style') ?? '').toContain('display: none');
    expect(toggle.text()).toBe('展开');

    await toggle.trigger('click');

    expect(advanced.attributes('style') ?? '').not.toContain('display: none');
  });

  it('submits the original order filter shape with the selected creation range', async () => {
    const wrapper = mount(MerchantOrders, { global: { plugins: [Antd] } });
    await flushPromises();

    await wrapper.get('form').trigger('submit');
    await flushPromises();

    expect(listMerchantOrders).toHaveBeenLastCalledWith(
      expect.objectContaining({
        createdFrom: expect.any(String),
        createdTo: expect.any(String),
        paidFrom: undefined,
        paidTo: undefined,
      }),
    );
  });

  it('creates an asynchronous export from the current complete filter set', async () => {
    const wrapper = mount(MerchantOrders, { global: { plugins: [Antd] } });
    await flushPromises();

    await wrapper.get('[data-testid="merchant-order-export"]').trigger('click');
    await flushPromises();

    expect(createMerchantOrderExport).toHaveBeenCalledWith(
      expect.objectContaining({
        createdFrom: expect.any(String),
        createdTo: expect.any(String),
      }),
    );
  });
});
