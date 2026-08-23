import { BadRequestException, Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';

import { ConsoleAuthGuard, ConsoleRequest } from '../console-access/console-auth.guard';
import { RequireConsoleAccess } from '../console-access/console-permission.decorator';
import { ConsolePermissionGuard } from '../console-access/console-permission.guard';
import { SettlementRequestContext, SettlementService } from './settlement.service';

const identifierSchema = z.string().uuid();
const merchantIdentifierSchema = z.string().regex(/^1\d{4,5}$/);
const reasonSchema = z.string().trim().min(5).max(500);
const cancellationSchema = z.object({ reason: reasonSchema }).strict();
const rejectionSchema = z.object({
  reason: reasonSchema,
  internalNote: z.string().trim().min(1).max(1000).optional(),
}).strict();
const destinationSchema = z.object({
  destinationRef: z.string().regex(/^vault:\/\/[A-Za-z0-9._/-]{1,240}$/),
  destinationFingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  displayName: z.string().trim().min(1).max(96),
  reason: reasonSchema,
}).strict();
const refundSchema = z.object({
  refundReference: z.string().trim().min(1).max(160),
  refundAmountFen: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  merchantDebitFen: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  reason: reasonSchema,
}).strict();
const manualAdjustmentSchema = z.object({
  idempotencyKey: z.string().trim().regex(/^[A-Za-z0-9._:-]{1,96}$/),
  reason: reasonSchema,
  signedAmountFen: z.number().int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER).refine((value) => value !== 0),
}).strict();
const settlementListSchema = z.object({
  afterApplicationId: z.string().uuid().optional(),
  afterCreatedAt: z.string().datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  merchantNo: z.string().trim().min(1).max(96).optional(),
  state: z.enum(['pending_approval', 'approved', 'cancelled', 'exception', 'manual_transfer_confirmed', 'rejected']).optional(),
}).strict().refine((value) => Boolean(value.afterCreatedAt) === Boolean(value.afterApplicationId), {
  message: 'afterCreatedAt and afterApplicationId must be supplied together.',
  path: ['afterApplicationId'],
});
const payoutDestinationListSchema = z.object({
  afterCreatedAt: z.string().datetime({ offset: true }).optional(),
  afterDestinationId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  merchantNo: z.string().trim().min(1).max(96).optional(),
  status: z.enum(['draft', 'published', 'rejected', 'disabled']).optional(),
}).strict().refine((value) => Boolean(value.afterCreatedAt) === Boolean(value.afterDestinationId), {
  message: 'afterCreatedAt and afterDestinationId must be supplied together.',
  path: ['afterDestinationId'],
});
const manualAdjustmentListSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  merchantNo: z.string().trim().min(1).max(96).optional(),
}).strict();

function parseOrThrow<T>(schema: z.ZodType<T>, value: unknown, code: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new BadRequestException({
    code,
    issues: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
  });
  return parsed.data;
}

function context(request: ConsoleRequest): SettlementRequestContext {
  return { requestId: request.id, sourceIp: request.ip, principal: request.consolePrincipal! };
}

const platformDestinationConfigure = {
  permissionCodes: ['settlement:destination:configure'], subjectTypes: ['platform'] as const,
};
const platformSettlementApprove = {
  permissionCodes: ['settlement:application:approve'], subjectTypes: ['platform'] as const,
};
const platformSettlementCancel = {
  permissionCodes: ['settlement:application:cancel'], subjectTypes: ['platform'] as const,
};
const platformSettlementReject = {
  permissionCodes: ['settlement:application:reject'], subjectTypes: ['platform'] as const,
};
const platformTransferConfirm = {
  permissionCodes: ['settlement:transfer:confirm'], subjectTypes: ['platform'] as const,
};
const platformSettlementRead = {
  permissionCodes: ['settlement:read'], subjectTypes: ['platform'] as const,
};
const platformRefundWrite = {
  permissionCodes: ['settlement:refund:write'], subjectTypes: ['platform'] as const,
};
const platformManualAdjustmentWrite = {
  permissionCodes: ['settlement:adjustment:write'], subjectTypes: ['platform'] as const, requireRecentMfa: true,
};

@Controller('manage')
@UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
export class ManageSettlementController {
  constructor(private readonly settlementService: SettlementService) {}

  @Get('settlements')
  @RequireConsoleAccess(platformSettlementRead)
  async listSettlements(@Query() query: unknown) {
    const parsed = parseOrThrow(settlementListSchema, query, 'INVALID_SETTLEMENT_LIST_REQUEST');
    const items = await this.settlementService.settlementsForPlatform({
      afterApplicationId: parsed.afterApplicationId,
      afterCreatedAt: parsed.afterCreatedAt ? new Date(parsed.afterCreatedAt) : undefined,
      limit: parsed.limit + 1,
      merchantNo: parsed.merchantNo,
      state: parsed.state,
    });
    const visibleItems = items.slice(0, parsed.limit);
    const last = visibleItems.at(-1);
    return {
      items: visibleItems,
      nextCursor: items.length > parsed.limit && last
        ? { applicationId: last.id, createdAt: last.createdAt }
        : null,
    };
  }

  @Get('payout-destinations')
  @RequireConsoleAccess(platformSettlementRead)
  async listPayoutDestinations(@Query() query: unknown) {
    const parsed = parseOrThrow(payoutDestinationListSchema, query, 'INVALID_PAYOUT_DESTINATION_LIST_REQUEST');
    const items = await this.settlementService.payoutDestinationsForPlatform({
      afterCreatedAt: parsed.afterCreatedAt ? new Date(parsed.afterCreatedAt) : undefined,
      afterDestinationId: parsed.afterDestinationId,
      limit: parsed.limit + 1,
      merchantNo: parsed.merchantNo,
      status: parsed.status,
    });
    const visibleItems = items.slice(0, parsed.limit);
    const last = visibleItems.at(-1);
    return {
      items: visibleItems,
      nextCursor: items.length > parsed.limit && last
        ? { createdAt: last.createdAt, destinationId: last.id }
        : null,
    };
  }

  @Get('merchant-adjustments')
  @RequireConsoleAccess(platformSettlementRead)
  async listManualAdjustments(@Query() query: unknown) {
    return {
      items: await this.settlementService.manualAdjustmentsForPlatform(
        parseOrThrow(manualAdjustmentListSchema, query, 'INVALID_MANUAL_ADJUSTMENT_LIST_REQUEST'),
      ),
    };
  }

  @Post('merchants/:merchantId/payout-destinations')
  @RequireConsoleAccess(platformDestinationConfigure)
  async configureDestination(@Param('merchantId') merchantId: unknown, @Body() body: unknown, @Req() request: ConsoleRequest) {
    const parsedMerchantId = parseOrThrow(merchantIdentifierSchema, merchantId, 'INVALID_MERCHANT_ID');
    const input = parseOrThrow(destinationSchema, body, 'INVALID_PAYOUT_DESTINATION_REQUEST');
    return this.settlementService.configurePayoutDestination({ ...input, merchantId: parsedMerchantId }, context(request));
  }

  @Post('settlements/:applicationId/approve')
  @RequireConsoleAccess(platformSettlementApprove)
  async approveSettlement(@Param('applicationId') applicationId: unknown, @Req() request: ConsoleRequest) {
    return this.settlementService.approveWithdrawal(
      parseOrThrow(identifierSchema, applicationId, 'INVALID_SETTLEMENT_APPLICATION_ID'),
      context(request),
    );
  }

  @Post('settlements/:applicationId/cancel')
  @RequireConsoleAccess(platformSettlementCancel)
  async cancelSettlement(@Param('applicationId') applicationId: unknown, @Body() body: unknown, @Req() request: ConsoleRequest) {
    return this.settlementService.cancelWithdrawal(
      parseOrThrow(identifierSchema, applicationId, 'INVALID_SETTLEMENT_APPLICATION_ID'),
      parseOrThrow(cancellationSchema, body, 'INVALID_SETTLEMENT_CANCELLATION_REQUEST').reason,
      context(request),
    );
  }

  @Post('settlements/:applicationId/reject')
  @RequireConsoleAccess(platformSettlementReject)
  async rejectSettlement(@Param('applicationId') applicationId: unknown, @Body() body: unknown, @Req() request: ConsoleRequest) {
    return this.settlementService.rejectWithdrawal(
      parseOrThrow(identifierSchema, applicationId, 'INVALID_SETTLEMENT_APPLICATION_ID'),
      parseOrThrow(rejectionSchema, body, 'INVALID_SETTLEMENT_REJECTION_REQUEST'),
      context(request),
    );
  }

  @Post('settlements/:applicationId/confirm-transfer')
  @RequireConsoleAccess(platformTransferConfirm)
  async confirmTransfer(@Param('applicationId') applicationId: unknown, @Req() request: ConsoleRequest) {
    return this.settlementService.confirmManualTransfer(
      parseOrThrow(identifierSchema, applicationId, 'INVALID_SETTLEMENT_APPLICATION_ID'),
      context(request),
    );
  }

  @Post('orders/:orderId/refunds')
  @RequireConsoleAccess(platformRefundWrite)
  async recordRefund(@Param('orderId') orderId: unknown, @Body() body: unknown, @Req() request: ConsoleRequest) {
    return this.settlementService.recordManualRefund({
      orderId: parseOrThrow(identifierSchema, orderId, 'INVALID_PAYMENT_ORDER_ID'),
      ...parseOrThrow(refundSchema, body, 'INVALID_MANUAL_REFUND_REQUEST'),
    }, context(request));
  }

  @Post('merchants/:merchantId/adjustments')
  @RequireConsoleAccess(platformManualAdjustmentWrite)
  async recordManualAdjustment(@Param('merchantId') merchantId: unknown, @Body() body: unknown, @Req() request: ConsoleRequest) {
    return this.settlementService.recordManualAdjustment({
      merchantId: parseOrThrow(merchantIdentifierSchema, merchantId, 'INVALID_MERCHANT_ID'),
      ...parseOrThrow(manualAdjustmentSchema, body, 'INVALID_MANUAL_ADJUSTMENT_REQUEST'),
    }, context(request));
  }
}
