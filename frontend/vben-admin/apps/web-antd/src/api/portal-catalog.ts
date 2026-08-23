import { z } from '@vben/common-ui';

import { requestClient } from '#/api/request';
import { portal } from '#/portal';

const amountSchema = z.number().int();
const utcSchema = z.string();
const integerIdSchema = z.string().regex(/^[1-9]\d{0,9}$/);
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

const merchantProductSchema = z.object({
  displayName: z.string(),
  maxAmountFen: amountSchema.optional(),
  merchantProductStatus: z.enum(['active', 'archived', 'suspended']),
  minAmountFen: amountSchema,
  paymentMethod: z.string(),
  pricing: z
    .object({
      effectiveFrom: utcSchema,
      merchantFixedFeeFen: amountSchema,
      merchantRateBps: amountSchema,
      roundingMode: z.enum(['ceiling', 'floor', 'half_up']),
      version: amountSchema,
    })
    .optional(),
  productCode: z.string(),
  productStatus: z.enum(['active', 'archived', 'suspended']),
});
const merchantChannelRateSchema = z.object({
  channelCode: z.string(),
  channelName: z.string(),
  merchantOperatingFixedFeeFen: amountSchema,
  merchantOperatingRateBps: amountSchema,
  productCode: z.string(),
});
const merchantPortalIdentitySchema = z.object({
  loginName: z.string(),
  merchantId: integerIdSchema,
  subjectType: z.literal('merchant'),
  userId: integerIdSchema,
});
const merchantIntegrationEndpointsSchema = z.object({
  balanceUrl: z.string().url(),
  documentationUrl: z.string().url(),
  paymentUrl: z.string().url(),
  publicBaseUrl: z.string().url(),
  queryUrl: z.string().url(),
  updatedAt: utcSchema,
  updatedByUserId: integerIdSchema.nullable(),
  usesRuntimeDefault: z.boolean(),
});
const activeConsoleSessionSchema = z.object({
  current: z.boolean(),
  expiresAt: utcSchema,
  id: z.string().uuid(),
  issuedAt: utcSchema,
  mfaVerifiedAt: utcSchema.nullable(),
  sourceIp: z.string().nullable(),
  userAgent: z.string().nullable(),
});
const orderSchema = z.object({
  amountFen: amountSchema,
  appId: z.string(),
  createdAt: utcSchema,
  paidAt: utcSchema.nullable(),
  paymentDurationSeconds: z.number().int().nullable(),
  currency: z.literal('CNY'),
  merchantFeeFen: amountSchema,
  merchantFixedFeeFen: amountSchema,
  merchantOrderNo: z.string(),
  merchantRateBps: amountSchema,
  merchantSettlementFen: amountSchema,
  channelCode: z.string().nullable(),
  channelName: z.string().nullable(),
  isCrossDayNotification: z.boolean(),
  notificationStatus: z.string(),
  notificationDeliveredAt: utcSchema.nullable(),
  orderSource: z.enum(['api', 'manual_test', 'test']),
  orderStatus: orderStatusSchema,
  platformOrderId: z.string(),
  productCode: z.string(),
  reconciliationStatus: z.string(),
  repairStatus: z.string().optional(),
  storageTier: z.literal('live'),
  updatedAt: utcSchema.optional(),
});
const orderEventSchema = z.object({
  eventType: z.string(),
  fromStatus: z.string().nullable(),
  occurredAt: utcSchema,
  source: z.string(),
  toStatus: z.string().nullable(),
});
const merchantOrderDetailSchema = orderSchema.extend({
  events: z.array(orderEventSchema),
  latestNotificationAttemptAt: utcSchema.nullable(),
  notificationAttemptCount: amountSchema,
  repairStatus: z.string(),
  updatedAt: utcSchema,
});
const merchantNotificationAttemptSchema = z.object({
  attemptId: z.string().uuid(),
  automaticAttemptNo: amountSchema.nullable(),
  completedAt: utcSchema.nullable(),
  merchantOrderNo: z.string(),
  notificationState: z.enum([
    'pending',
    'inflight',
    'delivered',
    'failed',
    'stopped',
  ]),
  outcome: z.enum(['delivered', 'failed']).nullable(),
  platformOrderId: z.string().uuid(),
  responseStatus: amountSchema.nullable(),
  startedAt: utcSchema,
  triggerType: z.enum(['automatic', 'manual']),
});
const payoutDestinationSchema = z.object({
  createdAt: utcSchema,
  displayName: z.string(),
  fingerprint: z.string(),
  id: z.string(),
  status: z.literal('published'),
});
const withdrawalSchema = z.object({
  amountFen: amountSchema,
  approvedAt: utcSchema.nullable(),
  createdAt: utcSchema,
  currency: z.literal('CNY'),
  id: z.string(),
  idempotentReplay: z.boolean(),
  manualTransferConfirmedAt: utcSchema.nullable(),
  payoutDestinationId: z.string(),
  state: z.enum([
    'pending_approval',
    'approved',
    'cancelled',
    'exception',
    'manual_transfer_confirmed',
    'rejected',
  ]),
  withdrawalNo: z.string(),
});
const merchantWithdrawalRecordSchema = withdrawalSchema.extend({
  cancelledAt: utcSchema.nullable(),
  cancellationReason: z.string().nullable(),
  externalPayoutRecordedAt: utcSchema.nullable(),
  externalPayoutState: z.enum(['human_confirmed', 'recorded']).nullable(),
  payoutDestinationDisplayName: z.string(),
  rejectedAt: utcSchema.nullable(),
  rejectionReason: z.string().nullable(),
});
const agentOrderSchema = z.object({
  amountFen: amountSchema,
  agentOperatingRateBps: amountSchema.nullable(),
  balanceDeltaFen: amountSchema,
  createdAt: utcSchema,
  currency: z.literal('CNY'),
  feeFen: z.literal(0),
  incomeFen: amountSchema,
  merchantDisplayName: z.string(),
  merchantNo: z.string(),
  merchantOrderNo: z.string(),
  notificationStatus: z.string(),
  orderStatus: orderStatusSchema,
  orderReference: z.string().min(24),
  platformOrderId: z.string(),
  productCode: z.string(),
  reconciliationStatus: z.string(),
  storageTier: z.literal('live'),
});
const agentOrderDetailSchema = agentOrderSchema.extend({
  events: z.array(orderEventSchema),
});
const merchantSuccessRateLevelSchema = z.enum([
  'normal',
  'low',
  'critical',
  'good',
  'high',
  'no_data',
]);
const merchantOperationalAggregateSchema = z.object({
  merchantFeeFen: amountSchema,
  merchantSettlementFen: amountSchema,
  orderCount: amountSchema,
  paidAmountFen: amountSchema,
  paidOrderCount: amountSchema,
  requestedAmountFen: amountSchema,
  successRate: z.number().nullable(),
  successRateLevel: merchantSuccessRateLevelSchema,
  unpaidAmountFen: amountSchema,
  unpaidOrderCount: amountSchema,
});
const merchantDashboardTrendSchema = z.object({
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  merchantSettlementFen: amountSchema,
  orderCount: amountSchema,
  paidOrderCount: amountSchema,
  unpaidOrderCount: amountSchema,
});
const merchantDashboardSchema = z.object({
  asOf: utcSchema,
  availableBalanceFen: amountSchema,
  availableBalanceUpdatedAt: utcSchema.nullable(),
  dataScope: z.literal('live'),
  incomeTrend: z.array(merchantDashboardTrendSchema),
  timeRange: z.object({ createdFrom: utcSchema, createdTo: utcSchema }),
  timezone: z.literal('Asia/Shanghai'),
  today: merchantOperationalAggregateSchema,
});
const merchantChannelStatisticSchema =
  merchantOperationalAggregateSchema.extend({
    channelCode: z.string(),
    channelName: z.string(),
    failedOrderCount: amountSchema,
  });
const merchantChannelSuccessSchema = z.object({
  asOf: utcSchema,
  dataScope: z.literal('live'),
  items: z.array(merchantChannelStatisticSchema),
  successRateThresholdVersion: z.string(),
  summary: merchantOperationalAggregateSchema,
  timeRange: z.object({ createdFrom: utcSchema, createdTo: utcSchema }),
  timezone: z.literal('Asia/Shanghai'),
});
const merchantDailyStatementSchema = merchantOperationalAggregateSchema.extend({
  asOf: utcSchema,
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  statementState: z.literal('preliminary'),
});
const merchantDailyStatementResponseSchema = z.object({
  asOf: utcSchema,
  dataScope: z.literal('live'),
  items: z.array(merchantDailyStatementSchema),
  pagination: z.object({
    page: z.number().int(),
    pageSize: z.number().int(),
    total: z.number().int(),
  }),
  timeRange: z.object({ createdFrom: utcSchema, createdTo: utcSchema }),
  timezone: z.literal('Asia/Shanghai'),
});
const merchantChannelDailySchema = z.object({
  asOf: utcSchema,
  dataScope: z.literal('live'),
  items: z.array(merchantChannelStatisticSchema),
  summary: merchantOperationalAggregateSchema,
  timeRange: z.object({ createdFrom: utcSchema, createdTo: utcSchema }),
  timezone: z.literal('Asia/Shanghai'),
});
const merchantFinanceEntryTypeSchema = z.enum([
  'collection_credit',
  'collection_refund_debit',
  'manual_credit',
  'manual_debit',
  'withdrawal_release_credit',
  'withdrawal_reserve_debit',
]);
const merchantFinanceEntrySchema = z.object({
  balanceAfterFen: amountSchema,
  balanceBeforeFen: amountSchema,
  createdAt: utcSchema,
  description: z.string(),
  entryId: z.string().uuid(),
  entryType: merchantFinanceEntryTypeSchema,
  merchantOrderNo: z.string().nullable(),
  occurredAt: utcSchema,
  platformOrderId: z.string().uuid().nullable(),
  referenceId: z.string().uuid(),
  referenceNo: z.string().nullable(),
  referenceType: z.enum([
    'collection_refund',
    'merchant_manual_adjustment',
    'payment_order',
    'settlement_application',
  ]),
  signedAmountFen: amountSchema,
});
const merchantFinanceEntryResponseSchema = z.object({
  asOf: utcSchema,
  dataScope: z.literal('live'),
  items: z.array(merchantFinanceEntrySchema),
  pagination: z.object({
    page: z.number().int(),
    pageSize: z.number().int(),
    total: z.number().int(),
  }),
  timeRange: z.object({
    occurredFrom: utcSchema.nullable(),
    occurredTo: utcSchema.nullable(),
  }),
});
const merchantExportTaskSchema = z.object({
  asOf: utcSchema,
  cancelledAt: utcSchema.nullable(),
  columnVersion: z.string(),
  completedAt: utcSchema.nullable(),
  createdAt: utcSchema,
  dataScope: z.literal('live'),
  downloadAvailable: z.boolean(),
  exportId: z.string().uuid(),
  exportType: z.enum(['finance_entries', 'orders']),
  failure: z.object({ code: z.string(), message: z.string() }).nullable(),
  fileDeletedAt: utcSchema.nullable(),
  fileExpiresAt: utcSchema.nullable(),
  normalizedFilters: z.record(z.string(), z.unknown()),
  revokedAt: utcSchema.nullable(),
  rowCount: amountSchema,
  snapshotHash: z.string().regex(/^[0-9a-f]{64}$/),
  startedAt: utcSchema.nullable(),
  state: z.enum([
    'cancelled',
    'completed',
    'failed',
    'processing',
    'queued',
    'revoked',
  ]),
});
function withQuery(
  path: string,
  query: Record<
    string,
    number | readonly (number | string)[] | string | undefined
  >,
) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === '') continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== '') params.append(key, String(item));
      }
      continue;
    }
    params.set(key, String(value));
  }
  const search = params.toString();
  return search ? `${path}?${search}` : path;
}

function requirePortal(subjectType: 'agent' | 'merchant') {
  if (portal.subjectType !== subjectType) {
    throw new Error('此请求仅可在当前所属门户中使用。');
  }
}

export type MerchantProduct = z.infer<typeof merchantProductSchema>;
export type MerchantChannelRate = z.infer<typeof merchantChannelRateSchema>;
export type ActiveConsoleSession = z.infer<typeof activeConsoleSessionSchema>;
export type MerchantOrder = z.infer<typeof orderSchema>;
export type MerchantOrderDetail = z.infer<typeof merchantOrderDetailSchema>;
export type MerchantNotificationAttempt = z.infer<
  typeof merchantNotificationAttemptSchema
>;
export type PayoutDestination = z.infer<typeof payoutDestinationSchema>;
export type Withdrawal = z.infer<typeof withdrawalSchema>;
export type MerchantWithdrawalRecord = z.infer<
  typeof merchantWithdrawalRecordSchema
>;
export type AgentOrder = z.infer<typeof agentOrderSchema>;
export type AgentOrderDetail = z.infer<typeof agentOrderDetailSchema>;
export type MerchantDashboard = z.infer<typeof merchantDashboardSchema>;
export type MerchantChannelSuccess = z.infer<
  typeof merchantChannelSuccessSchema
>;
export type MerchantDailyStatement = z.infer<
  typeof merchantDailyStatementSchema
>;
export type MerchantDailyStatementResponse = z.infer<
  typeof merchantDailyStatementResponseSchema
>;
export type MerchantChannelDaily = z.infer<typeof merchantChannelDailySchema>;
export type MerchantFinanceEntry = z.infer<typeof merchantFinanceEntrySchema>;
export type MerchantFinanceEntryResponse = z.infer<
  typeof merchantFinanceEntryResponseSchema
>;
export type MerchantExportTask = z.infer<typeof merchantExportTaskSchema>;
export type MerchantIntegrationEndpoints = z.infer<
  typeof merchantIntegrationEndpointsSchema
>;

export async function listMerchantProducts(
  input: {
    displayName?: string;
    page?: number;
    pageSize?: number;
    productCode?: string;
  } = {},
) {
  requirePortal('merchant');
  return z
    .object({
      items: z.array(merchantProductSchema),
      nextAfterProductCode: z.string().nullable(),
      pagination: z
        .object({
          page: z.number().int(),
          pageSize: z.number().int(),
          total: z.number().int(),
        })
        .optional(),
    })
    .parse(await requestClient.get<unknown>(withQuery('/products', input)));
}

export async function listMerchantChannelRates() {
  requirePortal('merchant');
  return z
    .object({ items: z.array(merchantChannelRateSchema) })
    .parse(await requestClient.get<unknown>('/products/channel-rates'));
}

export async function listOwnActiveConsoleSessions() {
  return z
    .object({ items: z.array(activeConsoleSessionSchema) })
    .parse(await requestClient.get<unknown>('/auth/sessions'));
}

export async function revokeOwnOtherConsoleSession(sessionId: string) {
  return z
    .object({ status: z.literal('ok') })
    .parse(
      await requestClient.post<unknown>(`/auth/sessions/${sessionId}/revoke`),
    );
}

export async function getMerchantPortalIdentity() {
  requirePortal('merchant');
  return merchantPortalIdentitySchema.parse(
    await requestClient.get<unknown>('/auth/me'),
  );
}

export async function getMerchantIntegrationEndpoints() {
  requirePortal('merchant');
  return merchantIntegrationEndpointsSchema.parse(
    await requestClient.get<unknown>('/integration-endpoints'),
  );
}

export async function listMerchantOrders(input: {
  appId?: string;
  channelCode?: string;
  createdFrom?: string;
  createdTo?: string;
  isCrossDayNotification?: boolean;
  merchantOrderNo?: string;
  notificationStatus?: string;
  orderNo?: string;
  orderSource?: 'api' | 'manual_test' | 'test';
  orderStatus?: string | string[];
  page?: number;
  pageSize?: number;
  paidFrom?: string;
  paidTo?: string;
  platformOrderId?: string;
  productCode?: string;
  repairStatus?: 'applied' | 'approved' | 'none' | 'rejected' | 'requested';
}) {
  requirePortal('merchant');
  return z
    .object({
      items: z.array(orderSchema),
      nextCursor: z
        .object({ createdAt: utcSchema, orderId: z.string() })
        .nullable(),
      pagination: z
        .object({
          page: z.number().int(),
          pageSize: z.number().int(),
          total: z.number().int(),
        })
        .optional(),
      storageTiers: z.array(z.literal('live')),
    })
    .parse(
      await requestClient.get<unknown>(
        withQuery('/orders', {
          ...input,
          isCrossDayNotification:
            input.isCrossDayNotification === undefined
              ? undefined
              : String(input.isCrossDayNotification),
        }),
      ),
    );
}

export async function getMerchantOrder(orderId: string) {
  requirePortal('merchant');
  return merchantOrderDetailSchema.parse(
    await requestClient.get<unknown>(`/orders/${orderId}`),
  );
}

export async function getMerchantDashboard() {
  requirePortal('merchant');
  return merchantDashboardSchema.parse(
    await requestClient.get<unknown>('/dashboard'),
  );
}

export async function listMerchantChannelSuccess(
  input: {
    createdFrom?: string;
    createdTo?: string;
  } = {},
) {
  requirePortal('merchant');
  return merchantChannelSuccessSchema.parse(
    await requestClient.get<unknown>(
      withQuery('/statistics/channel-success', input),
    ),
  );
}

export async function listMerchantDailyStatements(
  input: {
    createdFrom?: string;
    createdTo?: string;
    page?: number;
    pageSize?: number;
  } = {},
) {
  requirePortal('merchant');
  return merchantDailyStatementResponseSchema.parse(
    await requestClient.get<unknown>(withQuery('/statements/daily', input)),
  );
}

export async function listMerchantChannelDaily(
  input: {
    channelCode?: string;
    createdFrom?: string;
    createdTo?: string;
  } = {},
) {
  requirePortal('merchant');
  return merchantChannelDailySchema.parse(
    await requestClient.get<unknown>(
      withQuery('/statistics/channel-daily', input),
    ),
  );
}

export async function listMerchantFinanceEntries(
  input: {
    entryType?: z.infer<typeof merchantFinanceEntryTypeSchema>;
    occurredFrom?: string;
    occurredTo?: string;
    orderNo?: string;
    page?: number;
    pageSize?: number;
  } = {},
) {
  requirePortal('merchant');
  return merchantFinanceEntryResponseSchema.parse(
    await requestClient.get<unknown>(withQuery('/finance/entries', input)),
  );
}

export async function createMerchantOrderExport(filters: {
  appId?: string;
  channelCode?: string;
  createdFrom?: string;
  createdTo?: string;
  isCrossDayNotification?: boolean;
  notificationStatus?:
    | 'delivered'
    | 'failed'
    | 'inflight'
    | 'pending'
    | 'stopped';
  orderNo?: string;
  orderSource?: 'api' | 'manual_test' | 'test';
  orderStatus?: string | string[];
  paidFrom?: string;
  paidTo?: string;
  platformOrderId?: string;
  productCode?: string;
  repairStatus?: 'applied' | 'approved' | 'none' | 'rejected' | 'requested';
}) {
  requirePortal('merchant');
  return merchantExportTaskSchema.parse(
    await requestClient.post<unknown>('/exports', { filters, type: 'orders' }),
  );
}

export async function createMerchantFinanceEntryExport(filters: {
  entryType?: z.infer<typeof merchantFinanceEntryTypeSchema>;
  occurredFrom?: string;
  occurredTo?: string;
  orderNo?: string;
}) {
  requirePortal('merchant');
  return merchantExportTaskSchema.parse(
    await requestClient.post<unknown>('/exports', {
      filters,
      type: 'finance_entries',
    }),
  );
}

export async function listMerchantExports(limit = 30) {
  requirePortal('merchant');
  return z
    .object({ items: z.array(merchantExportTaskSchema) })
    .parse(await requestClient.get<unknown>(withQuery('/exports', { limit })));
}

export async function cancelMerchantExport(exportId: string) {
  requirePortal('merchant');
  return z
    .object({
      exportId: z.string().uuid(),
      idempotentReplay: z.boolean(),
      state: z.literal('cancelled'),
    })
    .parse(
      await requestClient.post<unknown>(
        `/exports/${encodeURIComponent(exportId)}/cancel`,
      ),
    );
}

export async function downloadMerchantExport(exportId: string) {
  requirePortal('merchant');
  const ticket = z
    .object({
      expiresAt: utcSchema,
      token: z.string().regex(/^[A-Za-z0-9_-]{32,512}$/),
    })
    .parse(
      await requestClient.post<unknown>(
        `/exports/${encodeURIComponent(exportId)}/download-token`,
      ),
    );
  return requestClient.download<Blob>(
    `/exports/${encodeURIComponent(exportId)}/download`,
    {
      headers: { 'x-merchant-export-download-token': ticket.token },
    },
  );
}

export async function listMerchantNotificationAttempts(input: {
  afterAttemptId?: string;
  afterStartedAt?: string;
  createdFrom: string;
  createdTo: string;
  merchantOrderNo?: string;
  notificationState?:
    | 'delivered'
    | 'failed'
    | 'inflight'
    | 'pending'
    | 'stopped';
}) {
  requirePortal('merchant');
  return z
    .object({
      items: z.array(merchantNotificationAttemptSchema),
      nextCursor: z
        .object({ attemptId: z.string().uuid(), startedAt: utcSchema })
        .nullable(),
    })
    .parse(
      await requestClient.get<unknown>(
        withQuery('/orders/notifications', input),
      ),
    );
}

export async function getMerchantAvailableBalance() {
  requirePortal('merchant');
  return z
    .object({ availableAmountFen: amountSchema, merchantId: integerIdSchema })
    .parse(await requestClient.get<unknown>('/withdrawals/available-balance'));
}

export async function listMerchantPayoutDestinations() {
  requirePortal('merchant');
  return z
    .object({ items: z.array(payoutDestinationSchema) })
    .parse(
      await requestClient.get<unknown>('/withdrawals/payout-destinations'),
    );
}

export async function requestMerchantWithdrawal(input: {
  amountFen: number;
  payoutDestinationId: string;
  reason: string;
  withdrawalNo: string;
}) {
  requirePortal('merchant');
  return withdrawalSchema.parse(
    await requestClient.post<unknown>('/withdrawals', input),
  );
}

export async function listMerchantWithdrawals(
  input: {
    createdFrom?: string;
    createdTo?: string;
    page?: number;
    pageSize?: number;
    state?: z.infer<typeof withdrawalSchema>['state'];
    withdrawalNo?: string;
  } = {},
) {
  requirePortal('merchant');
  return z
    .object({
      items: z.array(merchantWithdrawalRecordSchema),
      nextCursor: z
        .object({ createdAt: utcSchema, withdrawalId: z.string() })
        .nullable(),
      pagination: z
        .object({
          page: z.number().int(),
          pageSize: z.number().int(),
          total: z.number().int(),
        })
        .optional(),
    })
    .parse(await requestClient.get<unknown>(withQuery('/withdrawals', input)));
}

export async function listAgentOrders(input: {
  createdFrom: string;
  createdTo: string;
  merchantNo?: string;
  orderStatus?: string;
}) {
  requirePortal('agent');
  return z
    .object({
      items: z.array(agentOrderSchema),
      nextCursor: z.string().min(24).nullable(),
      storageTiers: z.array(z.literal('live')),
    })
    .parse(await requestClient.get<unknown>(withQuery('/orders', input)));
}

export async function getAgentOrder(orderReference: string) {
  requirePortal('agent');
  return agentOrderDetailSchema.parse(
    await requestClient.get<unknown>(
      `/orders/detail/${encodeURIComponent(orderReference)}`,
    ),
  );
}
