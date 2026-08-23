import { describe, expect, it } from 'vitest';

import { formatBps, formatStatus, statusOptions } from './format';

describe('portal status formatting', () => {
  it('renders integer basis points as fixed two-decimal percentages', () => {
    expect(formatBps(0)).toBe('0.00%');
    expect(formatBps(250)).toBe('2.50%');
    expect(formatBps(10_000)).toBe('100.00%');
    expect(() => formatBps(-1)).toThrow('费率基点必须是非负安全整数。');
  });

  it('renders every supported status in Chinese', () => {
    const expectedLabels: Record<string, string> = {
      active: '已启用',
      approved: '已审批',
      archived: '已归档',
      awaiting_payment: '等待付款',
      cancelled: '已撤销',
      closed: '已关闭',
      confirmed: '已确认',
      created: '已创建',
      delivered: '已送达',
      disabled: '未启用',
      draft: '草稿',
      enabled: '已启用',
      enrollment_pending: '绑定待确认',
      exception: '异常',
      expired: '已过期',
      failed: '已失败',
      inflight: '发送中',
      locked: '已锁定',
      manual_transfer_confirmed: '人工确认打款',
      not_queued: '未排队',
      paid: '已支付',
      pending: '待处理',
      pending_approval: '待审批',
      pending_confirmation: '待人工确认',
      published: '已发布',
      queued: '已排队',
      rejected: '已拒绝',
      revoked: '已撤销',
      retry_wait: '等待重试',
      routing: '路由中',
      stopped: '已停止',
      suspended: '已停用',
      unknown: '待核实',
    };

    for (const [status, label] of Object.entries(expectedLabels)) {
      expect(formatStatus(status)).toBe(label);
    }
  });

  it('preserves enum values when building Chinese filter options', () => {
    expect(statusOptions(['created', 'paid', 'failed'])).toEqual([
      { label: '已创建', value: 'created' },
      { label: '已支付', value: 'paid' },
      { label: '已失败', value: 'failed' },
    ]);
  });

  it('keeps null states blank and exposes unexpected states safely', () => {
    expect(formatStatus(null)).toBe('—');
    expect(formatStatus('unrecognized_state')).toBe(
      '未知状态（unrecognized_state）',
    );
  });
});
