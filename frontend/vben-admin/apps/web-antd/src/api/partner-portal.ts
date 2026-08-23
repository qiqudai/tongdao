import { z } from '@vben/common-ui';

import { requestClient } from '#/api/request';
import { portal } from '#/portal';

const amountSchema = z.string().regex(/^-?\d+$/);
const utcSchema = z.string();
const orderStatusSchema = z.enum([
  'awaiting_payment',
  'closed',
  'created',
  'expired',
  'failed',
  'paid',
  'routing',
  'unknown',
]);
const withdrawalStateSchema = z.enum([
  'pending_approval',
  'approved',
  'manual_transfer_confirmed',
  'cancelled',
  'rejected',
]);
const financeEntryTypeSchema = z.enum([
  'collection_credit',
  'withdrawal_reserve_debit',
  'withdrawal_release_credit',
]);

const dashboardSchema = z.object({
  asOf: utcSchema,
  availableBalance: z.object({
    amountFen: amountSchema,
    updatedAt: utcSchema.nullable(),
  }),
  dataScope: z.literal('live'),
  today: z.object({
    businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    incomeFen: amountSchema,
    orderCount: z.number().int().nonnegative(),
    paidOrderCount: z.number().int().nonnegative(),
    successRate: z.number().nullable(),
  }),
  trend: z.array(
    z.object({
      businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      incomeFen: amountSchema,
      orderCount: z.number().int().nonnegative(),
    }),
  ),
});
const channelStatisticSchema = z.object({
  channelCode: z.string().nullable(),
  channelName: z.string().nullable(),
  feeFen: z.literal('0'),
  incomeFen: amountSchema,
  orderCount: z.number().int().nonnegative(),
  paidOrderCount: z.number().int().nonnegative(),
  successRate: z.number().nullable(),
});
const channelStatisticsResponseSchema = z.object({
  asOf: utcSchema,
  dataScope: z.literal('live'),
  items: z.array(channelStatisticSchema),
  summary: z.object({
    feeFen: z.literal('0'),
    incomeFen: amountSchema,
    orderCount: z.number().int().nonnegative(),
    paidOrderCount: z.number().int().nonnegative(),
    successRate: z.number().nullable(),
  }),
});
const statementItemSchema = z.object({
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  feeFen: z.literal('0'),
  incomeFen: amountSchema,
  orderCount: z.number().int().nonnegative(),
  paidOrderCount: z.number().int().nonnegative(),
  state: z.literal('preliminary'),
  successRate: z.number().nullable(),
});
const agentStatementNodeSchema: z.ZodType<{
  children: unknown[];
  feeFen: '0';
  incomeFen: string;
  key: string;
  label: string;
  orderCount: number;
  paidOrderCount: number;
  state: 'preliminary';
  successRate: null | number;
}> = z.lazy(() =>
  z.object({
    children: z.array(agentStatementNodeSchema),
    feeFen: z.literal('0'),
    incomeFen: amountSchema,
    key: z.string(),
    label: z.string(),
    orderCount: z.number().int().nonnegative(),
    paidOrderCount: z.number().int().nonnegative(),
    state: z.literal('preliminary'),
    successRate: z.number().nullable(),
  }),
);
const financeEntrySchema = z.object({
  balanceAfterFen: amountSchema,
  balanceBeforeFen: amountSchema,
  description: z.string(),
  entryType: financeEntryTypeSchema,
  id: z.string().uuid(),
  occurredAt: utcSchema,
  referenceNo: z.string().nullable(),
  referenceType: z.enum(['payment_order', 'partner_withdrawal_application']),
  signedAmountFen: amountSchema,
});
const rateSchema = z.object({
  channelCode: z.string(),
  channelName: z.string(),
  rateBps: z.number().int().nonnegative(),
  rateSource: z.enum(['current_config', 'historical_snapshot']),
});
const payoutDestinationSchema = z.object({
  createdAt: utcSchema,
  destinationFingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  displayName: z.string(),
  id: z.string().uuid(),
  status: z.enum(['published', 'disabled']),
});
const withdrawalSchema = z.object({
  approvedAt: utcSchema.nullable(),
  cancelledAt: utcSchema.nullable(),
  cancellationReason: z.string().nullable(),
  createdAt: utcSchema,
  currency: z.literal('CNY'),
  externalPayoutRecordedAt: utcSchema.nullable(),
  id: z.string().uuid(),
  idempotentReplay: z.boolean(),
  manualTransferConfirmedAt: utcSchema.nullable(),
  ownerType: z.enum(['agent', 'channel_partner']),
  payoutDestinationDisplayName: z.string(),
  payoutDestinationId: z.string().uuid(),
  rejectedAt: utcSchema.nullable(),
  rejectionReason: z.string().nullable(),
  requestedAmountFen: amountSchema,
  state: withdrawalStateSchema,
  withdrawalNo: z.string(),
});
const channelOrderSchema = z.object({
  amountFen: amountSchema,
  balanceDeltaFen: amountSchema,
  channelCode: z.string().nullable(),
  channelCostRateBps: z.number().int().nullable(),
  channelName: z.string().nullable(),
  createdAt: utcSchema,
  currency: z.literal('CNY'),
  feeFen: z.literal('0'),
  incomeFen: amountSchema,
  merchantDisplayName: z.string(),
  merchantNo: z.string(),
  merchantOrderNo: z.string(),
  notificationStatus: z.string(),
  orderStatus: orderStatusSchema,
  platformOrderId: z.string().uuid(),
  productCode: z.string(),
  reconciliationStatus: z.string(),
  storageTier: z.literal('live'),
});

function requirePartnerPortal(): 'agent' | 'channel' {
  if (portal.subjectType === 'agent' || portal.subjectType === 'channel')
    return portal.subjectType;
  throw new Error('此请求仅可在代理或渠道门户中使用。');
}

function requireChannelPortal(): void {
  if (requirePartnerPortal() !== 'channel')
    throw new Error('订单号原文仅向渠道门户开放。');
}

function withQuery(
  path: string,
  query: Record<string, number | string | undefined>,
) {
  const parameters = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') parameters.set(key, String(value));
  }
  const suffix = parameters.toString();
  return suffix ? `${path}?${suffix}` : path;
}

export type PartnerDashboard = z.infer<typeof dashboardSchema>;
export type PartnerChannelStatistic = z.infer<typeof channelStatisticSchema>;
export type PartnerFinanceEntry = z.infer<typeof financeEntrySchema>;
export type PartnerPayoutDestination = z.infer<typeof payoutDestinationSchema>;
export type PartnerRate = z.infer<typeof rateSchema>;
export type PartnerWithdrawal = z.infer<typeof withdrawalSchema>;
export type ChannelOrder = z.infer<typeof channelOrderSchema>;
export type AgentDailyStatementNode = z.infer<typeof agentStatementNodeSchema>;

export async function getPartnerDashboard() {
  requirePartnerPortal();
  return dashboardSchema.parse(await requestClient.get<unknown>('/dashboard'));
}

export async function listPartnerChannelStatistics(input: {
  createdFrom: string;
  createdTo: string;
}) {
  requirePartnerPortal();
  return channelStatisticsResponseSchema.parse(
    await requestClient.get<unknown>(withQuery('/channel-statistics', input)),
  );
}

export async function listPartnerChannelDailyStats(input: {
  createdFrom: string;
  createdTo: string;
}) {
  requirePartnerPortal();
  return channelStatisticsResponseSchema.parse(
    await requestClient.get<unknown>(withQuery('/channel-daily-stats', input)),
  );
}

export async function getPartnerDailyStatement(input: {
  createdFrom: string;
  createdTo: string;
}) {
  const kind = requirePartnerPortal();
  const response = await requestClient.get<unknown>(
    withQuery('/daily-statement', input),
  );
  return kind === 'agent'
    ? z
        .object({
          asOf: utcSchema,
          dataScope: z.literal('live'),
          root: agentStatementNodeSchema,
        })
        .parse(response)
    : z
        .object({
          asOf: utcSchema,
          dataScope: z.literal('live'),
          items: z.array(statementItemSchema),
        })
        .parse(response);
}

export async function listPartnerFinanceEntries(
  input: {
    entryType?: z.infer<typeof financeEntryTypeSchema>;
    occurredFrom?: string;
    occurredTo?: string;
    page?: number;
    pageSize?: number;
    referenceNo?: string;
  } = {},
) {
  const kind = requirePartnerPortal();
  const request =
    kind === 'agent'
      ? {
          entryType: input.entryType,
          occurredFrom: input.occurredFrom,
          occurredTo: input.occurredTo,
          page: input.page,
          pageSize: input.pageSize,
        }
      : input;
  return z
    .object({
      items: z.array(financeEntrySchema),
      pagination: z.object({
        page: z.number().int(),
        pageSize: z.number().int(),
        total: z.number().int(),
      }),
      total: z.number().int(),
    })
    .parse(
      await requestClient.get<unknown>(withQuery('/finance-entries', request)),
    );
}

export async function listPartnerRates() {
  requirePartnerPortal();
  return z
    .object({ dataScope: z.literal('live'), items: z.array(rateSchema) })
    .parse(await requestClient.get<unknown>('/rates'));
}

export async function getPartnerAvailableBalance() {
  requirePartnerPortal();
  return z
    .object({ amountFen: amountSchema, updatedAt: utcSchema.nullable() })
    .parse(await requestClient.get<unknown>('/withdrawals/available-balance'));
}

export async function listPartnerPayoutDestinations() {
  requirePartnerPortal();
  return z
    .object({ items: z.array(payoutDestinationSchema) })
    .parse(
      await requestClient.get<unknown>('/withdrawals/payout-destinations'),
    );
}

export async function listPartnerWithdrawals(
  input: {
    createdFrom?: string;
    createdTo?: string;
    page?: number;
    pageSize?: number;
    state?: z.infer<typeof withdrawalStateSchema>;
    withdrawalNo?: string;
  } = {},
) {
  requirePartnerPortal();
  return z
    .object({
      items: z.array(withdrawalSchema),
      pagination: z.object({
        page: z.number().int(),
        pageSize: z.number().int(),
        total: z.number().int(),
      }),
      total: z.number().int(),
    })
    .parse(await requestClient.get<unknown>(withQuery('/withdrawals', input)));
}

export async function requestPartnerWithdrawal(input: {
  amountFen: number;
  payoutDestinationId: string;
  reason: string;
  withdrawalNo: string;
}) {
  requirePartnerPortal();
  return withdrawalSchema.parse(
    await requestClient.post<unknown>('/withdrawals', input),
  );
}

export async function listChannelOrders(input: {
  createdFrom: string;
  createdTo: string;
  merchantOrderNo?: string;
  orderStatus?: z.infer<typeof orderStatusSchema>;
  page?: number;
  pageSize?: number;
  platformOrderId?: string;
}) {
  requireChannelPortal();
  return z
    .object({
      items: z.array(channelOrderSchema),
      pagination: z.object({
        page: z.number().int(),
        pageSize: z.number().int(),
        total: z.number().int(),
      }),
      total: z.number().int(),
    })
    .parse(await requestClient.get<unknown>(withQuery('/orders', input)));
}
