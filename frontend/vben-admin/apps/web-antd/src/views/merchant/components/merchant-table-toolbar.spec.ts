import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';

import Antd from 'ant-design-vue';
import { afterEach, describe, expect, it, vi } from 'vitest';

import MerchantTableToolbar from './merchant-table-toolbar.vue';

describe('merchant table toolbar', () => {
  afterEach(() => document.body.replaceChildren());

  it('refreshes without changing query state and applies the selected density only to presentation', async () => {
    const reload = vi.fn();
    const wrapper = mount(MerchantTableToolbar, {
      global: { plugins: [Antd] },
      props: { reload },
      slots: {
        default: '<div data-testid="merchant-table-content">列表内容</div>',
      },
    });

    await wrapper
      .get('[data-testid="merchant-table-refresh"]')
      .trigger('click');
    await wrapper
      .get('[data-testid="merchant-table-density"]')
      .setValue('relaxed');

    expect(reload).toHaveBeenCalledTimes(1);
    expect(wrapper.find('.merchant-table-density-relaxed').exists()).toBe(true);
    expect(wrapper.get('[data-testid="merchant-table-content"]').text()).toBe(
      '列表内容',
    );
  });

  it('keeps the table content in place and shows an actionable error when reload fails', async () => {
    const wrapper = mount(MerchantTableToolbar, {
      global: { plugins: [Antd] },
      props: { reload: () => Promise.reject(new Error('network unavailable')) },
      slots: {
        default: '<div data-testid="merchant-table-content">现有结果</div>',
      },
    });

    await wrapper
      .get('[data-testid="merchant-table-refresh"]')
      .trigger('click');
    await nextTick();

    expect(wrapper.get('[role="alert"]').text()).toContain('已保留当前结果');
    expect(wrapper.get('[data-testid="merchant-table-content"]').text()).toBe(
      '现有结果',
    );
  });

  it('only offers the fixed-action setting when the table has an operation column', async () => {
    const withoutActions = mount(MerchantTableToolbar, {
      attachTo: document.body,
      global: { plugins: [Antd] },
    });
    await withoutActions
      .get('[data-testid="merchant-table-style"]')
      .trigger('click');
    await nextTick();
    expect(document.body.textContent).not.toContain('固定操作列');
    withoutActions.unmount();

    const withActions = mount(MerchantTableToolbar, {
      attachTo: document.body,
      global: { plugins: [Antd] },
      props: { hasActionColumn: true },
    });
    await withActions
      .get('[data-testid="merchant-table-style"]')
      .trigger('click');
    await nextTick();
    expect(document.body.textContent).toContain('固定操作列');
    withActions.unmount();
  });

  it('only exposes height relaxation for constrained tables and removes only the presentation constraint', async () => {
    const wrapper = mount(MerchantTableToolbar, {
      attachTo: document.body,
      global: { plugins: [Antd] },
      props: { heightLimited: true },
      slots: {
        default:
          '<div data-testid="merchant-table-content">分页和筛选由页面保留</div>',
      },
    });

    expect(wrapper.find('.merchant-table-height-limited').exists()).toBe(true);
    await wrapper.get('[data-testid="merchant-table-style"]').trigger('click');
    await nextTick();
    const heightLabel = [...document.body.querySelectorAll('label')].find(
      (label) => label.textContent?.includes('不限制高度'),
    );
    expect(heightLabel).toBeDefined();

    heightLabel?.querySelector('input')?.click();
    await nextTick();

    expect(wrapper.find('.merchant-table-height-limited').exists()).toBe(false);
    expect(wrapper.get('[data-testid="merchant-table-content"]').text()).toBe(
      '分页和筛选由页面保留',
    );
    wrapper.unmount();
  });
});
