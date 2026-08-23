import { flushPromises, mount } from '@vue/test-utils';

import Antd, { DatePicker } from 'ant-design-vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import MerchantFinanceEntries from './entries.vue';

const {
  cancelMerchantExport,
  createMerchantFinanceEntryExport,
  downloadMerchantExport,
  listMerchantExports,
  listMerchantFinanceEntries,
} = vi.hoisted(() => ({
  cancelMerchantExport: vi.fn(),
  createMerchantFinanceEntryExport: vi.fn(),
  downloadMerchantExport: vi.fn(),
  listMerchantExports: vi.fn(),
  listMerchantFinanceEntries: vi.fn(),
}));

vi.mock('#/api', () => ({
  cancelMerchantExport,
  createMerchantFinanceEntryExport,
  downloadMerchantExport,
  listMerchantExports,
  listMerchantFinanceEntries,
}));

describe('merchant finance entry filters', () => {
  beforeEach(() => {
    createMerchantFinanceEntryExport.mockReset();
    listMerchantExports.mockReset();
    listMerchantFinanceEntries.mockResolvedValue({
      items: [],
      pagination: { total: 0 },
    });
    listMerchantExports.mockResolvedValue({ items: [] });
    createMerchantFinanceEntryExport.mockResolvedValue({
      asOf: '2026-07-27T00:00:00.000Z',
      cancelledAt: null,
      columnVersion: 'merchant-finance-entries-v1',
      completedAt: null,
      createdAt: '2026-07-27T00:00:00.000Z',
      dataScope: 'live',
      downloadAvailable: false,
      exportId: '019f9e83-2c5b-7f51-8030-1b26d7898719',
      exportType: 'finance_entries',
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

  it('uses local date-time pickers that submit offset ISO values for the occurred-at range', async () => {
    const wrapper = mount(MerchantFinanceEntries, {
      global: { plugins: [Antd] },
    });
    await flushPromises();

    const datePickers = wrapper.findAllComponents(DatePicker);

    expect(datePickers).toHaveLength(2);
    for (const picker of datePickers) {
      expect(picker.props('format')).toBe('YYYY-MM-DD HH:mm:ss');
      expect(picker.props('showTime')).toBe(true);
      expect(picker.props('valueFormat')).toBe('YYYY-MM-DDTHH:mm:ss.SSSZ');
    }
  });

  it('creates an asynchronous finance export from the active filters', async () => {
    const wrapper = mount(MerchantFinanceEntries, {
      global: { plugins: [Antd] },
    });
    await flushPromises();

    await wrapper
      .get('[data-testid="merchant-finance-export"]')
      .trigger('click');
    await flushPromises();

    expect(createMerchantFinanceEntryExport).toHaveBeenCalledWith({
      entryType: undefined,
      occurredFrom: undefined,
      occurredTo: undefined,
      orderNo: undefined,
    });
  });
});
