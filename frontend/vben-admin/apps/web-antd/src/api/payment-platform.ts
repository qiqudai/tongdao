import { z } from '@vben/common-ui';

import { requestClient } from '#/api/request';

const lifecycleStatusSchema = z.enum(['active', 'archived', 'suspended']);
const reviewStatusSchema = z.enum(['draft', 'published', 'rejected']);
const integerIdSchema = z.string().regex(/^[1-9]\d{0,9}$/);
const productSchema = z.object({
  createdAt: z.string(),
  displayName: z.string(),
  id: z.string(),
  paymentMethod: z.string(),
  productCode: z.string(),
  status: lifecycleStatusSchema,
});
const supplierSchema = z.object({
  createdAt: z.string(),
  displayName: z.string(),
  id: z.string(),
  status: lifecycleStatusSchema,
  supplierCode: z.string(),
  updatedAt: z.string(),
});
const supplierConnectionVersionSchema = z.object({
  callbackSourceIps: z.array(z.string()),
  createdAt: z.string(),
  createdByUserId: integerIdSchema,
  id: z.string(),
  orderEndpoint: z.string(),
  profileChecksum: z.string(),
  publishedAt: z.string().nullable(),
  publishedByUserId: integerIdSchema.nullable(),
  queryEndpoint: z.string(),
  rejectedAt: z.string().nullable(),
  rejectedByUserId: integerIdSchema.nullable(),
  rejectionReason: z.string().nullable(),
  status: reviewStatusSchema,
  supplierId: z.string(),
  version: z.number().int(),
});
const channelSchema = z.object({
  channelCode: z.string(),
  channelPartnerDisplayName: z.string().nullable(),
  channelPartnerId: integerIdSchema.nullable(),
  createdAt: z.string(),
  displayName: z.string(),
  externalChannelCode: z.string(),
  id: z.string(),
  status: lifecycleStatusSchema,
  supplierId: z.string(),
  updatedAt: z.string(),
});
const channelPartnerSchema = z.object({
  channelPartnerNo: z.string(),
  createdAt: z.string(),
  displayName: z.string(),
  id: integerIdSchema,
  status: lifecycleStatusSchema,
  updatedAt: z.string(),
});
const channelAccountSchema = z.object({
  accountCode: z.string(),
  channelId: z.string(),
  createdAt: z.string(),
  displayName: z.string(),
  id: z.string(),
  status: lifecycleStatusSchema,
  updatedAt: z.string(),
});
const channelAccountVersionSchema = z.object({
  amountRuleType: z.enum(['fixed', 'range']),
  agentOperatingFixedFeeFen: z.number().int(),
  agentOperatingRateBps: z.number().int(),
  channelAccountId: z.string(),
  costFixedFeeFen: z.number().int(),
  costRateBps: z.number().int(),
  createdAt: z.string(),
  fixedAmountsFen: z.array(z.number().int()),
  id: z.string(),
  maxAmountFen: z.number().int().nullable(),
  merchantOperatingFixedFeeFen: z.number().int().nullable(),
  merchantOperatingRateBps: z.number().int().nullable(),
  minAmountFen: z.number().int().nullable(),
  status: reviewStatusSchema,
  supplierConnectionVersionId: z.string(),
  version: z.number().int(),
});
const channelRateVersionSchema = channelAccountVersionSchema.omit({
  channelAccountId: true,
});
const productChannelRouteSchema = z.object({
  channelAccountVersionId: z.string().nullable(),
  createdAt: z.string(),
  id: z.string(),
  merchantId: integerIdSchema.nullable(),
  priority: z.number().int(),
  productId: z.string(),
  rejectionReason: z.string().nullable(),
  status: reviewStatusSchema,
  supplierConnectionVersionId: z.string().nullable(),
  version: z.number().int(),
  weight: z.number().int(),
});
const paymentOrderStatusSchema = z.enum([
  'created',
  'routing',
  'awaiting_payment',
  'unknown',
  'paid',
  'failed',
  'expired',
  'closed',
]);
const manageMerchantStatusSchema = z.enum([
  'active',
  'archived',
  'pending',
  'suspended',
]);
const manageAgentStatusSchema = z.enum(['active', 'archived', 'suspended']);
const manageMerchantApplicationStatusSchema = z.enum([
  'active',
  'revoked',
  'suspended',
]);
const manageMerchantProductStatusSchema = z.enum([
  'active',
  'archived',
  'suspended',
]);
const payoutDestinationStatusSchema = z.enum([
  'disabled',
  'draft',
  'published',
  'rejected',
]);
const settlementApplicationStatusSchema = z.enum([
  'pending_approval',
  'approved',
  'cancelled',
  'exception',
  'manual_transfer_confirmed',
  'rejected',
]);
const manageMerchantSchema = z.object({
  agentDisplayName: z.string().optional(),
  agentNo: z.string().optional(),
  createdAt: z.string(),
  displayName: z.string(),
  id: integerIdSchema,
  merchantNo: z.string(),
  availableAmountFen: z
    .number()
    .int()
    .min(-Number.MAX_SAFE_INTEGER)
    .max(Number.MAX_SAFE_INTEGER),
  payoutEnabled: z.boolean(),
  status: manageMerchantStatusSchema,
  updatedAt: z.string(),
});
const manageAgentSchema = z.object({
  agentNo: z.string(),
  createdAt: z.string(),
  displayName: z.string(),
  id: integerIdSchema,
  primaryLoginName: z.string().nullable(),
  status: manageAgentStatusSchema,
  updatedAt: z.string(),
});
const manageAgentOnboardingSchema = z.object({
  agent: manageAgentSchema,
  primaryUser: z.object({
    id: integerIdSchema,
    loginName: z.string(),
    mfaRequired: z.boolean(),
  }),
});
const manageMerchantApplicationSchema = z.object({
  appId: z.string(),
  credentialVersion: z.number().int().min(0),
  createdAt: z.string(),
  displayName: z.string(),
  id: z.string().uuid(),
  signingKeyVersion: z.string(),
  status: manageMerchantApplicationStatusSchema,
  updatedAt: z.string(),
});
const manageMerchantProductSchema = z.object({
  displayName: z.string(),
  id: z.string().uuid(),
  maxAmountFen: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  minAmountFen: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  paymentMethod: z.string(),
  pricing: z
    .object({
      effectiveFrom: z.string(),
      merchantFixedFeeFen: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
      merchantRateBps: z.number().int().min(0).max(10_000),
      roundingMode: z.enum(['ceiling', 'floor', 'half_up']),
      version: z.number().int().positive(),
    })
    .optional(),
  productCode: z.string(),
  status: manageMerchantProductStatusSchema,
});
const manageMerchantOnboardingSchema = z.object({
  application: manageMerchantApplicationSchema,
  merchant: manageMerchantSchema,
  primaryUser: z.object({
    id: integerIdSchema,
    loginName: z.string(),
    mfaRequired: z.boolean(),
  }),
});
const manageMerchantCredentialSchema = z.object({
  apiKey: z.string().min(32),
  application: manageMerchantApplicationSchema,
  signing: z.object({
    algorithm: z.literal('md5'),
    key: z.string().min(32),
    version: z.string(),
  }),
});
const merchantIntegrationEndpointsSchema = z.object({
  balanceUrl: z.string().url(),
  documentationUrl: z.string().url(),
  paymentUrl: z.string().url(),
  publicBaseUrl: z.string().url(),
  queryUrl: z.string().url(),
  updatedAt: z.string(),
  updatedByUserId: integerIdSchema.nullable(),
  usesRuntimeDefault: z.boolean(),
});
const merchantSuccessRateThresholdsSchema = z.object({
  criticalThresholdPercent: z.number().min(0).max(100),
  goodThresholdPercent: z.number().min(0).max(100),
  highThresholdPercent: z.number().min(0).max(100),
  lowThresholdPercent: z.number().min(0).max(100),
  updatedAt: z.string(),
  updatedByUserId: integerIdSchema.nullable(),
});
const manageOrderSchema = z.object({
  amountFen: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  appId: z.string(),
  createdAt: z.string(),
  currency: z.literal('CNY'),
  merchantDisplayName: z.string(),
  merchantNo: z.string(),
  merchantOrderNo: z.string(),
  notificationStatus: z.string(),
  orderStatus: paymentOrderStatusSchema,
  platformOrderId: z.string().uuid(),
  productCode: z.string(),
  reconciliationStatus: z.string(),
  repairStatus: z.string(),
  storageTier: z.literal('live'),
  updatedAt: z.string(),
});
const manageOrderFinancialOverviewSchema = z.object({
  agentOperatingFeeFen: z.string().regex(/^\d+$/),
  completeFinancialSnapshotPaidOrderCount: z.string().regex(/^\d+$/),
  merchantOperatingFeeFen: z.string().regex(/^\d+$/),
  paidAmountFen: z.string().regex(/^\d+$/),
  paidOrderCount: z.string().regex(/^\d+$/),
  platformProfitFen: z.string().regex(/^-?\d+$/),
  supplierCostFeeFen: z.string().regex(/^\d+$/),
  totalCostFen: z.string().regex(/^\d+$/),
  timeRange: z.object({
    createdFrom: z.string(),
    createdTo: z.string(),
  }),
  timezone: z.literal('Asia/Shanghai'),
});
const agentSettlementPolicySchema = z.object({
  minimumSettlementFen: z.number().int().min(1),
  updatedAt: z.string(),
  updatedByUserId: integerIdSchema.nullable(),
});
const platformAgentSettlementSchema = z.object({
  agentDisplayName: z.string(),
  agentId: integerIdSchema,
  agentNo: z.string(),
  amountFen: z.string().regex(/^\d+$/),
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  confirmedAt: z.string().nullable(),
  confirmedByUserId: integerIdSchema.nullable(),
  createdAt: z.string(),
  currency: z.literal('CNY'),
  earningEntryCount: z.number().int().min(1),
  generatedAt: z.string(),
  id: z.string().uuid(),
  minimumSettlementFen: z.string().regex(/^\d+$/),
  periodEndedAt: z.string(),
  periodStartedAt: z.string(),
  state: z.enum(['pending_confirmation', 'confirmed']),
});
const manageNotificationAttemptSchema = z.object({
  attemptId: z.string().uuid(),
  automaticAttemptNo: z.number().int().min(1).max(53).nullable(),
  completedAt: z.string().nullable(),
  outcome: z.enum(['delivered', 'failed']).nullable(),
  responseStatus: z.number().int().min(100).max(599).nullable(),
  startedAt: z.string(),
  triggerType: z.enum(['automatic', 'manual']),
});
const manageOrderDetailSchema = manageOrderSchema.extend({
  events: z.array(
    z.object({
      eventType: z.string(),
      fromStatus: z.string().nullable(),
      occurredAt: z.string(),
      source: z.string(),
      toStatus: z.string().nullable(),
    }),
  ),
  notification: z
    .object({
      automaticAttemptCount: z.number().int().min(0).max(53),
      attempts: z.array(
        manageNotificationAttemptSchema.omit({ attemptId: true }),
      ),
      deliveredAt: z.string().nullable(),
      lastErrorCode: z.string().nullable(),
      lastErrorSafe: z.string().nullable(),
      nextAttemptAt: z.string().nullable(),
      state: z.enum(['pending', 'inflight', 'delivered', 'failed', 'stopped']),
    })
    .nullable(),
});
const coldArchivedOrderSchema = z.object({
  amountFen: z.string().regex(/^\d+$/),
  appId: z.string().uuid(),
  createdAt: z.string(),
  currency: z.literal('CNY'),
  events: z.array(
    z.object({
      eventType: z.string(),
      fromStatus: z.string().nullable(),
      id: z.string().uuid(),
      occurredAt: z.string(),
      source: z.string(),
      toStatus: z.string().nullable(),
    }),
  ),
  id: z.string().uuid(),
  merchantId: integerIdSchema,
  merchantOrderNo: z.string(),
  notificationStatus: z.string(),
  orderStatus: paymentOrderStatusSchema,
  reconciliationStatus: z.string(),
  repairStatus: z.string(),
  sourceDayUtc: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});
const coldArchivedOrderSummarySchema = z.object({
  amountFen: z.string().regex(/^\d+$/),
  appId: z.string().uuid(),
  createdAt: z.string(),
  currency: z.literal('CNY'),
  id: z.string().uuid(),
  merchantId: integerIdSchema,
  merchantOrderNo: z.string(),
  notificationStatus: z.string(),
  orderStatus: paymentOrderStatusSchema,
  productCode: z.string(),
  reconciliationStatus: z.string(),
  repairStatus: z.string(),
  sourceDayUtc: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});
const coldArchivedOrderListSchema = z.object({
  items: z.array(coldArchivedOrderSummarySchema),
  nextCursor: z
    .object({
      createdAt: z.string(),
      orderId: z.string().uuid(),
    })
    .nullable(),
});
const manageNotificationAttemptListSchema = z.object({
  items: z.array(manageNotificationAttemptSchema),
  nextCursor: z
    .object({
      attemptId: z.string().uuid(),
      startedAt: z.string(),
    })
    .nullable(),
});
const manageNotificationTargetUpdateSchema = z.object({
  notificationStatus: z.string(),
  orderId: z.string().uuid(),
  updatedAt: z.string(),
});
const manageManualNotificationSchema = z.object({
  notificationStatus: z.enum(['pending', 'delivered', 'failed', 'stopped']),
  orderId: z.string().uuid(),
  responseStatus: z.number().int().min(100).max(599).optional(),
});
const platformSettlementSchema = z.object({
  amountFen: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  approvedAt: z.string().nullable(),
  createdAt: z.string(),
  currency: z.literal('CNY'),
  externalPayoutRecordedAt: z.string().nullable(),
  externalPayoutState: z.enum(['human_confirmed', 'recorded']).nullable(),
  id: z.string().uuid(),
  manualTransferConfirmedAt: z.string().nullable(),
  merchantDisplayName: z.string(),
  merchantNo: z.string(),
  payoutDestinationDisplayName: z.string(),
  payoutDestinationId: z.string().uuid(),
  rejectedAt: z.string().nullable(),
  rejectionInternalNote: z.string().nullable(),
  rejectionReason: z.string().nullable(),
  state: settlementApplicationStatusSchema,
  withdrawalNo: z.string(),
});
const payoutDestinationSchema = z.object({
  createdAt: z.string(),
  createdByUserId: integerIdSchema.nullable(),
  displayName: z.string(),
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  id: z.string().uuid(),
  merchantId: integerIdSchema,
  publishedAt: z.string().nullable(),
  publishedByUserId: integerIdSchema.nullable(),
  rejectedAt: z.string().nullable(),
  rejectedByUserId: integerIdSchema.nullable(),
  rejectionReason: z.string().nullable(),
  status: payoutDestinationStatusSchema,
});
const platformPayoutDestinationSchema = payoutDestinationSchema.extend({
  merchantDisplayName: z.string(),
  merchantNo: z.string(),
});
const platformManualAdjustmentSchema = z.object({
  createdAt: z.string(),
  id: z.string().uuid(),
  merchantDisplayName: z.string(),
  merchantId: integerIdSchema,
  merchantNo: z.string(),
  reason: z.string(),
  signedAmountFen: z
    .number()
    .int()
    .min(-Number.MAX_SAFE_INTEGER)
    .max(Number.MAX_SAFE_INTEGER)
    .refine((value) => value !== 0),
});
const manageAuditEventSchema = z.object({
  action: z.string(),
  actorDisplayName: z.string().nullable(),
  actorLoginName: z.string().nullable(),
  actorUserId: integerIdSchema.nullable(),
  afterSummary: z.unknown().nullable(),
  auditSequence: z.string().regex(/^\d+$/),
  beforeSummary: z.unknown().nullable(),
  id: z.string().uuid(),
  merchantDisplayName: z.string().nullable(),
  merchantId: integerIdSchema.nullable(),
  merchantNo: z.string().nullable(),
  occurredAt: z.string(),
  reason: z.string().nullable(),
  requestId: z.string().uuid(),
  resourceId: z.string().min(1).nullable(),
  resourceType: z.string(),
  sourceIp: z.string().nullable(),
});
const platformSettlementActionSchema = z.object({
  id: z.string().uuid(),
  idempotentReplay: z.boolean(),
  state: settlementApplicationStatusSchema,
});
const platformTransferConfirmationSchema = z.object({
  applicationId: z.string().uuid(),
  idempotentReplay: z.boolean(),
  state: z.literal('manual_transfer_confirmed'),
});

const productListSchema = z.object({ items: z.array(productSchema) });
const supplierListSchema = z.object({ items: z.array(supplierSchema) });
const supplierConnectionVersionListSchema = z.object({
  items: z.array(supplierConnectionVersionSchema),
});
const channelListSchema = z.object({ items: z.array(channelSchema) });
const channelPartnerListSchema = z.object({
  items: z.array(channelPartnerSchema),
});
const productChannelRouteListSchema = z.object({
  items: z.array(productChannelRouteSchema),
});
const manageOrderListSchema = z.object({
  items: z.array(manageOrderSchema),
  nextCursor: z
    .object({
      createdAt: z.string(),
      orderId: z.string().uuid(),
    })
    .nullable(),
  storageTiers: z.array(z.literal('live')),
});
const manageMerchantListSchema = z.object({
  items: z.array(manageMerchantSchema),
  nextAfterMerchantNo: z.string().nullable(),
});
const manageAgentListSchema = z.object({
  items: z.array(manageAgentSchema),
  nextAfterAgentNo: z.string().nullable(),
});
const manageMerchantApplicationListSchema = z.object({
  items: z.array(manageMerchantApplicationSchema),
  nextAfterAppId: z.string().nullable(),
});
const manageMerchantProductListSchema = z.object({
  items: z.array(manageMerchantProductSchema),
  nextAfterProductCode: z.string().nullable(),
});
const platformSettlementListSchema = z.object({
  items: z.array(platformSettlementSchema),
  nextCursor: z
    .object({ applicationId: z.string().uuid(), createdAt: z.string() })
    .nullable(),
});
const platformPayoutDestinationListSchema = z.object({
  items: z.array(platformPayoutDestinationSchema),
  nextCursor: z
    .object({ createdAt: z.string(), destinationId: z.string().uuid() })
    .nullable(),
});
const platformManualAdjustmentListSchema = z.object({
  items: z.array(platformManualAdjustmentSchema),
});
const manageAuditEventListSchema = z.object({
  items: z.array(manageAuditEventSchema),
  nextAfterSequence: z.string().regex(/^\d+$/).nullable(),
});
const platformManualAdjustmentWriteSchema = z.object({
  adjustmentId: z.string().uuid(),
  idempotentReplay: z.boolean(),
  merchantId: integerIdSchema,
  signedAmountFen: z
    .number()
    .int()
    .min(-Number.MAX_SAFE_INTEGER)
    .max(Number.MAX_SAFE_INTEGER)
    .refine((value) => value !== 0),
});
const recentMfaAssertionSchema = z.object({ status: z.literal('ok') });

export type LifecycleStatus = z.infer<typeof lifecycleStatusSchema>;
export type ReviewStatus = z.infer<typeof reviewStatusSchema>;
export type ProductRecord = z.infer<typeof productSchema>;
export type SupplierRecord = z.infer<typeof supplierSchema>;
export type SupplierConnectionVersionRecord = z.infer<
  typeof supplierConnectionVersionSchema
>;
export type ChannelRecord = z.infer<typeof channelSchema>;
export type ChannelPartnerRecord = z.infer<typeof channelPartnerSchema>;
export type ChannelAccountRecord = z.infer<typeof channelAccountSchema>;
export type ChannelAccountVersionRecord = z.infer<
  typeof channelAccountVersionSchema
>;
export type ChannelRateVersionRecord = z.infer<typeof channelRateVersionSchema>;
export type ProductChannelRouteRecord = z.infer<
  typeof productChannelRouteSchema
>;
export type ManageOrder = z.infer<typeof manageOrderSchema>;
export type ManageOrderDetail = z.infer<typeof manageOrderDetailSchema>;
export type ManageOrderFinancialOverview = z.infer<
  typeof manageOrderFinancialOverviewSchema
>;
export type AgentSettlementPolicy = z.infer<typeof agentSettlementPolicySchema>;
export type PlatformAgentSettlement = z.infer<
  typeof platformAgentSettlementSchema
>;
export type ManageMerchantNotificationAttempt = z.infer<
  typeof manageNotificationAttemptSchema
>;
export type ManageMerchant = z.infer<typeof manageMerchantSchema>;
export type ManageAgent = z.infer<typeof manageAgentSchema>;
export type ManageMerchantApplication = z.infer<
  typeof manageMerchantApplicationSchema
>;
export type ManageMerchantProduct = z.infer<typeof manageMerchantProductSchema>;
export type ManageMerchantCredentials = z.infer<
  typeof manageMerchantCredentialSchema
>;
export type ManageMerchantIntegrationEndpoints = z.infer<
  typeof merchantIntegrationEndpointsSchema
>;
export type ManageMerchantSuccessRateThresholds = z.infer<
  typeof merchantSuccessRateThresholdsSchema
>;
export type ColdArchivedOrder = z.infer<typeof coldArchivedOrderSchema>;
export type ColdArchivedOrderSummary = z.infer<
  typeof coldArchivedOrderSummarySchema
>;
export type PlatformPayoutDestination = z.infer<
  typeof platformPayoutDestinationSchema
>;
export type PlatformSettlement = z.infer<typeof platformSettlementSchema>;
export type PlatformManualAdjustment = z.infer<
  typeof platformManualAdjustmentSchema
>;
export type ManageAuditEvent = z.infer<typeof manageAuditEventSchema>;

export async function listProducts() {
  return productListSchema.parse(await requestClient.get<unknown>('/products'));
}

export async function listManageOrders(input: {
  amountFromFen?: number;
  amountToFen?: number;
  appId?: string;
  createdFrom: string;
  createdTo: string;
  merchantNo?: string;
  merchantOrderNo?: string;
  notificationStatus?: string;
  orderStatus?: z.infer<typeof paymentOrderStatusSchema>;
  productCode?: string;
  reconciliationStatus?: string;
  repairStatus?: string;
}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) {
    if (value !== undefined && value !== '') query.set(key, String(value));
  }
  const suffix = query.size > 0 ? `?${query}` : '';
  return manageOrderListSchema.parse(
    await requestClient.get<unknown>(`/orders${suffix}`),
  );
}

export async function listManageAuditEvents(
  input: {
    action?: string;
    afterSequence?: string;
    limit?: number;
    merchantNo?: string;
    resourceType?: string;
  } = {},
) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) {
    if (value !== undefined && value !== '') query.set(key, String(value));
  }
  const suffix = query.size > 0 ? `?${query}` : '';
  return manageAuditEventListSchema.parse(
    await requestClient.get<unknown>(`/audit-events${suffix}`),
  );
}

export async function getManageOrderFinancialOverview(
  input: {
    createdFrom?: string;
    createdTo?: string;
  } = {},
) {
  const query = new URLSearchParams();
  if (input.createdFrom) query.set('createdFrom', input.createdFrom);
  if (input.createdTo) query.set('createdTo', input.createdTo);
  const suffix = query.size > 0 ? `?${query}` : '';
  return manageOrderFinancialOverviewSchema.parse(
    await requestClient.get<unknown>(`/orders/financial-overview${suffix}`),
  );
}

export async function getAgentSettlementPolicy() {
  return agentSettlementPolicySchema.parse(
    await requestClient.get<unknown>('/agent-settlements/policy'),
  );
}

export async function updateAgentSettlementPolicy(
  minimumSettlementFen: number,
) {
  return agentSettlementPolicySchema.parse(
    await requestClient.put<unknown>('/agent-settlements/policy', {
      minimumSettlementFen,
    }),
  );
}

export async function listPlatformAgentSettlements(
  input: {
    agentNo?: string;
    businessDate?: string;
    state?: PlatformAgentSettlement['state'];
  } = {},
) {
  const query = new URLSearchParams();
  if (input.agentNo) query.set('agentNo', input.agentNo);
  if (input.businessDate) query.set('businessDate', input.businessDate);
  if (input.state) query.set('state', input.state);
  const suffix = query.size > 0 ? `?${query}` : '';
  return z
    .object({ items: z.array(platformAgentSettlementSchema) })
    .parse(await requestClient.get<unknown>(`/agent-settlements${suffix}`));
}

export async function runDueAgentSettlements() {
  return z
    .object({ businessDate: z.string(), createdCount: z.number().int().min(0) })
    .parse(await requestClient.post<unknown>('/agent-settlements/run-due'));
}

export async function confirmAgentSettlement(settlementId: string) {
  return platformAgentSettlementSchema.parse(
    await requestClient.post<unknown>(
      `/agent-settlements/${settlementId}/confirm`,
    ),
  );
}

export async function getManageOrder(orderId: string) {
  return manageOrderDetailSchema.parse(
    await requestClient.get<unknown>(`/orders/${orderId}`),
  );
}

export async function getColdArchivedOrder(orderId: string) {
  return coldArchivedOrderSchema.parse(
    await requestClient.get<unknown>(`/cold-orders/${orderId}`),
  );
}

export async function listColdArchivedOrders(
  input: {
    afterCreatedAt?: string;
    afterOrderId?: string;
    limit?: number;
    merchantId?: string;
    merchantOrderNo?: string;
    orderStatus?: z.infer<typeof paymentOrderStatusSchema>;
    sourceDayUtc?: string;
  } = {},
) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) {
    if (value !== undefined && value !== '') query.set(key, String(value));
  }
  const suffix = query.size > 0 ? `?${query}` : '';
  return coldArchivedOrderListSchema.parse(
    await requestClient.get<unknown>(`/cold-orders${suffix}`),
  );
}

export async function listManageOrderNotificationAttempts(input: {
  afterAttemptId?: string;
  afterStartedAt?: string;
  limit?: number;
  orderId: string;
}) {
  const query = new URLSearchParams();
  if (input.afterAttemptId && input.afterStartedAt) {
    query.set('afterAttemptId', input.afterAttemptId);
    query.set('afterStartedAt', input.afterStartedAt);
  }
  if (input.limit !== undefined) query.set('limit', String(input.limit));
  const suffix = query.size > 0 ? `?${query}` : '';
  return manageNotificationAttemptListSchema.parse(
    await requestClient.get<unknown>(
      `/orders/${input.orderId}/notification-attempts${suffix}`,
    ),
  );
}

export async function updateManageOrderNotificationTarget(
  orderId: string,
  targetUrl: string,
) {
  return manageNotificationTargetUpdateSchema.parse(
    await requestClient.request<unknown>(
      `/orders/${orderId}/notification-target`,
      {
        data: { targetUrl },
        method: 'PATCH',
      },
    ),
  );
}

export async function dispatchManageOrderManualNotification(orderId: string) {
  return manageManualNotificationSchema.parse(
    await requestClient.post<unknown>(`/orders/${orderId}/notification/manual`),
  );
}

export async function listManageMerchants(
  input: {
    merchantNo?: string;
    status?: z.infer<typeof manageMerchantStatusSchema>;
  } = {},
) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) {
    if (value !== undefined && value !== '') query.set(key, String(value));
  }
  const suffix = query.size > 0 ? `?${query}` : '';
  return manageMerchantListSchema.parse(
    await requestClient.get<unknown>(`/merchants${suffix}`),
  );
}

export async function listManageAgents(
  input: {
    afterAgentNo?: string;
    agentNo?: string;
    limit?: number;
    status?: z.infer<typeof manageAgentStatusSchema>;
  } = {},
) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) {
    if (value !== undefined && value !== '') query.set(key, String(value));
  }
  const suffix = query.size > 0 ? `?${query}` : '';
  return manageAgentListSchema.parse(
    await requestClient.get<unknown>(`/agents${suffix}`),
  );
}

export async function onboardManageAgent(input: {
  displayName: string;
  loginName: string;
  password: string;
}) {
  return manageAgentOnboardingSchema.parse(
    await requestClient.post<unknown>('/agents', input),
  );
}

export async function getManageMerchant(merchantId: string) {
  return manageMerchantSchema.parse(
    await requestClient.get<unknown>(`/merchants/${merchantId}`),
  );
}

export async function onboardManageMerchant(input: {
  displayName: string;
  loginName: string;
  password: string;
}) {
  return manageMerchantOnboardingSchema.parse(
    await requestClient.post<unknown>('/merchants', input),
  );
}

export async function updateManageMerchant(
  merchantId: string,
  input: {
    agentId?: null | string;
    displayName?: string;
    payoutEnabled?: boolean;
    status?: 'active' | 'suspended';
  },
) {
  return manageMerchantSchema.parse(
    await requestClient.request<unknown>(`/merchants/${merchantId}`, {
      data: input,
      method: 'PATCH',
    }),
  );
}

export async function getManageMerchantIntegrationEndpoints() {
  return merchantIntegrationEndpointsSchema.parse(
    await requestClient.get<unknown>('/merchant-integration-endpoints'),
  );
}

export async function updateManageMerchantIntegrationEndpoints(input: {
  publicBaseUrl: string;
}) {
  return merchantIntegrationEndpointsSchema.parse(
    await requestClient.put<unknown>('/merchant-integration-endpoints', input),
  );
}

export async function getManageMerchantSuccessRateThresholds() {
  return merchantSuccessRateThresholdsSchema.parse(
    await requestClient.get<unknown>('/merchant-success-rate-thresholds'),
  );
}

export async function updateManageMerchantSuccessRateThresholds(input: {
  criticalThresholdPercent: number;
  goodThresholdPercent: number;
  highThresholdPercent: number;
  lowThresholdPercent: number;
}) {
  return merchantSuccessRateThresholdsSchema.parse(
    await requestClient.put<unknown>(
      '/merchant-success-rate-thresholds',
      input,
    ),
  );
}

/** The response is intentionally transient; callers must clear it when the dialog closes. */
export async function revealManageMerchantCredentials(
  merchantId: string,
  applicationId: string,
) {
  return manageMerchantCredentialSchema.parse(
    await requestClient.post<unknown>(
      `/merchants/${merchantId}/apps/${applicationId}/credentials/reveal`,
    ),
  );
}

/** Rotation returns only safe metadata. Retrieve the new secret through an explicit MFA-gated reveal. */
export async function rotateManageMerchantCredentials(
  merchantId: string,
  applicationId: string,
) {
  return manageMerchantApplicationSchema.parse(
    await requestClient.post<unknown>(
      `/merchants/${merchantId}/apps/${applicationId}/credentials/rotate`,
    ),
  );
}

export async function listPlatformSettlements(
  input: {
    merchantNo?: string;
    state?: z.infer<typeof settlementApplicationStatusSchema>;
  } = {},
) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) {
    if (value !== undefined && value !== '') query.set(key, String(value));
  }
  const suffix = query.size > 0 ? `?${query}` : '';
  return platformSettlementListSchema.parse(
    await requestClient.get<unknown>(`/settlements${suffix}`),
  );
}

export async function listPlatformPayoutDestinations(
  input: {
    merchantNo?: string;
    status?: z.infer<typeof payoutDestinationStatusSchema>;
  } = {},
) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) {
    if (value !== undefined && value !== '') query.set(key, String(value));
  }
  const suffix = query.size > 0 ? `?${query}` : '';
  return platformPayoutDestinationListSchema.parse(
    await requestClient.get<unknown>(`/payout-destinations${suffix}`),
  );
}

export async function listPlatformManualAdjustments(
  input: { merchantNo?: string } = {},
) {
  const query = new URLSearchParams();
  if (input.merchantNo) query.set('merchantNo', input.merchantNo);
  const suffix = query.size > 0 ? `?${query}` : '';
  return platformManualAdjustmentListSchema.parse(
    await requestClient.get<unknown>(`/merchant-adjustments${suffix}`),
  );
}

export async function recordPlatformManualAdjustment(
  merchantId: string,
  input: {
    idempotencyKey: string;
    reason: string;
    signedAmountFen: number;
  },
) {
  return platformManualAdjustmentWriteSchema.parse(
    await requestClient.post<unknown>(
      `/merchants/${merchantId}/adjustments`,
      input,
    ),
  );
}

export async function configurePlatformPayoutDestination(
  merchantId: string,
  input: {
    destinationFingerprint: string;
    destinationRef: string;
    displayName: string;
    reason: string;
  },
) {
  return payoutDestinationSchema.parse(
    await requestClient.post<unknown>(
      `/merchants/${merchantId}/payout-destinations`,
      input,
    ),
  );
}

export async function approvePlatformSettlement(applicationId: string) {
  return platformSettlementActionSchema.parse(
    await requestClient.post<unknown>(`/settlements/${applicationId}/approve`),
  );
}

export async function cancelPlatformSettlement(
  applicationId: string,
  input: { reason: string },
) {
  return platformSettlementActionSchema.parse(
    await requestClient.post<unknown>(
      `/settlements/${applicationId}/cancel`,
      input,
    ),
  );
}

export async function rejectPlatformSettlement(
  applicationId: string,
  input: { internalNote?: string; reason: string },
) {
  return platformSettlementActionSchema.parse(
    await requestClient.post<unknown>(
      `/settlements/${applicationId}/reject`,
      input,
    ),
  );
}

export async function confirmPlatformTransfer(applicationId: string) {
  return platformTransferConfirmationSchema.parse(
    await requestClient.post<unknown>(
      `/settlements/${applicationId}/confirm-transfer`,
    ),
  );
}

export async function listManageMerchantApplications(merchantId: string) {
  return manageMerchantApplicationListSchema.parse(
    await requestClient.get<unknown>(`/merchants/${merchantId}/apps`),
  );
}

export async function listManageMerchantProducts(merchantId: string) {
  return manageMerchantProductListSchema.parse(
    await requestClient.get<unknown>(`/merchants/${merchantId}/products`),
  );
}

export async function createProduct(input: {
  displayName: string;
  paymentMethod: string;
  productCode: string;
  reason: string;
}) {
  return productSchema.parse(
    await requestClient.post<unknown>('/products', input),
  );
}

export async function assertRecentMfa(code: string) {
  return recentMfaAssertionSchema.parse(
    await requestClient.post<unknown>('/auth/mfa/verify', { code }),
  );
}

export async function listSuppliers() {
  return supplierListSchema.parse(
    await requestClient.get<unknown>('/suppliers'),
  );
}

export async function createSupplier(input: {
  displayName: string;
  reason: string;
  supplierCode: string;
}) {
  return supplierSchema.parse(
    await requestClient.post<unknown>('/suppliers', input),
  );
}

export async function listSupplierConnectionVersions(supplierId: string) {
  return supplierConnectionVersionListSchema.parse(
    await requestClient.get<unknown>(
      `/suppliers/${supplierId}/connection-versions`,
    ),
  );
}

export async function submitSupplierConnectionVersion(
  supplierId: string,
  input: {
    callbackSourceIps: string[];
    credentialRef: string;
    integrationProfile: Record<string, unknown>;
    orderEndpoint: string;
    queryEndpoint: string;
    reason: string;
  },
) {
  return supplierConnectionVersionSchema.parse(
    await requestClient.post<unknown>(
      `/suppliers/${supplierId}/connection-versions`,
      input,
    ),
  );
}

/** Only super administrators and operations users can enable a fixed-IP draft. */
export async function activateSupplierConnectionVersion(
  supplierId: string,
  version: number,
  reason: string,
) {
  return supplierConnectionVersionSchema.parse(
    await requestClient.post<unknown>(
      `/suppliers/${supplierId}/connection-versions/${version}/activate`,
      { reason },
    ),
  );
}

export async function suspendSupplier(supplierId: string, reason: string) {
  return supplierSchema.parse(
    await requestClient.post<unknown>(`/suppliers/${supplierId}/suspend`, {
      reason,
    }),
  );
}

export async function listChannels() {
  return channelListSchema.parse(await requestClient.get<unknown>('/channels'));
}

export async function listChannelPartners() {
  return channelPartnerListSchema.parse(
    await requestClient.get<unknown>('/channels/partners'),
  );
}

export async function createChannelPartner(input: {
  displayName: string;
  reason: string;
}) {
  return channelPartnerSchema.parse(
    await requestClient.post<unknown>('/channels/partners', input),
  );
}

export async function createChannel(
  input:
    | {
        agentOperatingFixedFeeFen: number;
        agentOperatingRateBps: number;
        amountRuleType: 'fixed';
        channelCode: string;
        channelPartnerId: string;
        costFixedFeeFen: number;
        costRateBps: number;
        credentialRef: string;
        displayName: string;
        externalChannelCode: string;
        fixedAmountsFen: number[];
        merchantOperatingFixedFeeFen: number;
        merchantOperatingRateBps: number;
        reason: string;
        supplierConnectionVersionId: string;
        supplierId: string;
      }
    | {
        agentOperatingFixedFeeFen: number;
        agentOperatingRateBps: number;
        amountRuleType: 'range';
        channelCode: string;
        channelPartnerId: string;
        costFixedFeeFen: number;
        costRateBps: number;
        credentialRef: string;
        displayName: string;
        externalChannelCode: string;
        maxAmountFen: number;
        merchantOperatingFixedFeeFen: number;
        merchantOperatingRateBps: number;
        minAmountFen: number;
        reason: string;
        supplierConnectionVersionId: string;
        supplierId: string;
      },
) {
  return channelSchema.parse(
    await requestClient.post<unknown>('/channels', input),
  );
}

export async function listChannelRateVersions(channelId: string) {
  return z
    .object({ items: z.array(channelRateVersionSchema) })
    .parse(
      await requestClient.get<unknown>(`/channels/${channelId}/rate-versions`),
    );
}

export async function submitChannelRateVersion(
  channelId: string,
  input:
    | {
        agentOperatingFixedFeeFen: number;
        agentOperatingRateBps: number;
        amountRuleType: 'fixed';
        costFixedFeeFen: number;
        costRateBps: number;
        credentialRef: string;
        fixedAmountsFen: number[];
        merchantOperatingFixedFeeFen: number;
        merchantOperatingRateBps: number;
        reason: string;
        supplierConnectionVersionId: string;
      }
    | {
        agentOperatingFixedFeeFen: number;
        agentOperatingRateBps: number;
        amountRuleType: 'range';
        costFixedFeeFen: number;
        costRateBps: number;
        credentialRef: string;
        maxAmountFen: number;
        merchantOperatingFixedFeeFen: number;
        merchantOperatingRateBps: number;
        minAmountFen: number;
        reason: string;
        supplierConnectionVersionId: string;
      },
) {
  return channelRateVersionSchema.parse(
    await requestClient.post<unknown>(
      `/channels/${channelId}/rate-versions`,
      input,
    ),
  );
}

export async function listProductChannelRoutes(productId: string) {
  return productChannelRouteListSchema.parse(
    await requestClient.get<unknown>(`/products/${productId}/channel-routes`),
  );
}

export async function submitProductChannelRoute(
  productId: string,
  input: {
    channelAccountVersionId?: string;
    priority: number;
    reason: string;
    supplierConnectionVersionId?: string;
    weight: number;
  },
) {
  return productChannelRouteSchema.parse(
    await requestClient.post<unknown>(
      `/products/${productId}/channel-routes`,
      input,
    ),
  );
}

/** Activates a route draft that predates the no-approval policy. */
export async function activateLegacyProductChannelRoute(
  productId: string,
  routeId: string,
  reason: string,
) {
  return productChannelRouteSchema.parse(
    await requestClient.post<unknown>(
      `/products/${productId}/channel-routes/${routeId}/activate`,
      { reason },
    ),
  );
}
