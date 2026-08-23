export function formatFen(value: number) {
  return new Intl.NumberFormat('zh-CN', {
    currency: 'CNY',
    currencyDisplay: 'symbol',
    style: 'currency',
  }).format(value / 100);
}

/** Converts an integer basis-point rate to a fixed two-decimal percentage for display. */
export function formatBps(value: number) {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new TypeError('费率基点必须是非负安全整数。');
  return new Intl.NumberFormat('zh-CN', {
    maximumFractionDigits: 2,
    minimumFractionDigits: 2,
    style: 'percent',
  }).format(value / 10_000);
}

/** Formats an exact non-negative integer-fen string without floating point or BigInt support. */
export function formatFenString(value: string) {
  if (!/^\d+$/.test(value))
    throw new TypeError('金额分值必须是非负整数字符串。');
  const padded = value.padStart(3, '0');
  const yuan = padded.slice(0, -2).replace(/^0+(?=\d)/, '');
  return `¥${yuan}.${padded.slice(-2)}`;
}

export function formatDate(value: string) {
  return new Intl.DateTimeFormat('zh-CN', {
    dateStyle: 'medium',
    timeStyle: 'medium',
    timeZone: 'Asia/Shanghai',
  }).format(new Date(value));
}

const statusLabels: Record<string, string> = {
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

/** Keeps backend enum values stable while presenting every state in Chinese. */
export function formatStatus(value: null | string | undefined) {
  if (!value) return '—';
  return statusLabels[value] ?? `未知状态（${value}）`;
}

export function statusOptions(values: readonly string[]) {
  return values.map((value) => ({ label: formatStatus(value), value }));
}

export function lastDayRange() {
  const createdTo = new Date();
  return {
    createdFrom: new Date(createdTo.getTime() - 86_400_000).toISOString(),
    createdTo: createdTo.toISOString(),
  };
}
