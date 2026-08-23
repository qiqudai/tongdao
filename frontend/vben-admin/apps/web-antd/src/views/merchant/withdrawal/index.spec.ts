import { flushPromises, mount } from '@vue/test-utils';

import Antd from 'ant-design-vue';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import MerchantWithdrawal from './index.vue';

const {
  getMerchantAvailableBalance,
  listMerchantPayoutDestinations,
  listMerchantWithdrawals,
  requestMerchantWithdrawal,
} = vi.hoisted(() => ({
  getMerchantAvailableBalance: vi.fn(),
  listMerchantPayoutDestinations: vi.fn(),
  listMerchantWithdrawals: vi.fn(),
  requestMerchantWithdrawal: vi.fn(),
}));

vi.mock('#/api', () => ({
  getMerchantAvailableBalance,
  listMerchantPayoutDestinations,
  listMerchantWithdrawals,
  requestMerchantWithdrawal,
}));

describe('merchant withdrawal page', () => {
  beforeEach(() => {
    getMerchantAvailableBalance.mockResolvedValue({
      availableAmountFen: 8500,
      merchantId: '10001',
    });
    listMerchantPayoutDestinations.mockResolvedValue({
      items: [
        {
          createdAt: '2026-07-27T00:00:00.000Z',
          displayName: '安全账户摘要',
          fingerprint: 'a'.repeat(64),
          id: '00000000-0000-7000-8000-000000000002',
          merchantId: '10001',
          publishedAt: '2026-07-27T00:00:00.000Z',
          publishedByUserId: '10002',
          rejectedAt: null,
          rejectedByUserId: null,
          rejectionReason: null,
          status: 'published',
        },
      ],
    });
    listMerchantWithdrawals.mockResolvedValue({
      items: [],
      pagination: { page: 1, pageSize: 100, total: 0 },
    });
    requestMerchantWithdrawal.mockResolvedValue({
      amountFen: 1200,
      approvedAt: null,
      createdAt: '2026-07-27T00:00:00.000Z',
      currency: 'CNY',
      id: '00000000-0000-7000-8000-000000000003',
      idempotentReplay: false,
      manualTransferConfirmedAt: null,
      payoutDestinationId: '00000000-0000-7000-8000-000000000002',
      state: 'pending_approval',
      withdrawalNo: 'WITHDRAW-TEST-001',
    });
  });

  it('loads the real balance, published destination and withdrawal records', async () => {
    const wrapper = mount(MerchantWithdrawal, { global: { plugins: [Antd] } });
    await flushPromises();

    expect(getMerchantAvailableBalance).toHaveBeenCalledTimes(1);
    expect(listMerchantPayoutDestinations).toHaveBeenCalledTimes(1);
    expect(listMerchantWithdrawals).toHaveBeenCalledWith({
      page: 1,
      pageSize: 100,
      state: undefined,
      withdrawalNo: undefined,
    });
    expect(wrapper.text()).toContain('¥85.00');
    await wrapper.get('[data-testid="withdrawal-open"]').trigger('click');
    await flushPromises();
    expect(document.body.textContent).toContain('申请写入需要近期 MFA');
    expect(wrapper.text()).not.toContain('谷歌验证码');
  });

  it('submits a real settlement request after selecting a destination', async () => {
    const wrapper = mount(MerchantWithdrawal, { global: { plugins: [Antd] } });
    await flushPromises();
    await wrapper.get('[data-testid="withdrawal-open"]').trigger('click');
    await flushPromises();

    const component = wrapper.vm as unknown as {
      form: {
        amountFen: string;
        payoutDestinationId: string;
        reason: string;
        withdrawalNo: string;
      };
    };
    Object.assign(component.form, {
      amountFen: '1200',
      payoutDestinationId: '00000000-0000-7000-8000-000000000002',
      reason: '商户申请本次结算提现。',
      withdrawalNo: 'WITHDRAW-TEST-001',
    });
    await (wrapper.vm as unknown as { submit: () => Promise<void> }).submit();
    await flushPromises();

    expect(requestMerchantWithdrawal).toHaveBeenCalledWith({
      amountFen: 1200,
      payoutDestinationId: '00000000-0000-7000-8000-000000000002',
      reason: '商户申请本次结算提现。',
      withdrawalNo: 'WITHDRAW-TEST-001',
    });
  });
});
