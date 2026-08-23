import { BadRequestException, Body, Controller, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';

import { ConsoleAuthGuard, ConsoleRequest } from '../console-access/console-auth.guard';
import { RequireConsoleAccess } from '../console-access/console-permission.decorator';
import { ConsolePermissionGuard } from '../console-access/console-permission.guard';
import { MerchantNotificationService } from '../merchant-notifications/merchant-notification.service';
import { ManageOrderCatalogService } from './manage-order-catalog.service';

const orderStatus = z.enum(['created', 'routing', 'awaiting_payment', 'unknown', 'paid', 'failed', 'expired', 'closed']);
const stateFilter = z.string().trim().min(1).max(64);
const querySchema = z.object({
  afterCreatedAt: z.string().datetime({ offset: true }).optional(),
  afterOrderId: z.string().uuid().optional(),
  amountFromFen: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  amountToFen: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  appId: z.string().trim().min(1).max(96).optional(),
  createdFrom: z.string().datetime({ offset: true }).optional(),
  createdTo: z.string().datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  merchantNo: z.string().trim().min(1).max(64).optional(),
  merchantOrderNo: z.string().trim().min(1).max(64).optional(),
  notificationStatus: stateFilter.optional(),
  orderStatus: orderStatus.optional(),
  productCode: z.string().trim().min(1).max(64).optional(),
  reconciliationStatus: stateFilter.optional(),
  repairStatus: stateFilter.optional(),
}).strict().refine((value) => Boolean(value.afterCreatedAt) === Boolean(value.afterOrderId), {
  message: 'afterCreatedAt and afterOrderId must be supplied together.',
  path: ['afterOrderId'],
}).refine((value) => value.amountFromFen === undefined || value.amountToFen === undefined || value.amountFromFen <= value.amountToFen, {
  message: 'amountFromFen must not exceed amountToFen.',
  path: ['amountToFen'],
});
const notificationTargetSchema = z.object({
  targetUrl: z.url().max(2_048),
}).strict();
const notificationAttemptQuerySchema = z.object({
  afterAttemptId: z.string().uuid().optional(),
  afterStartedAt: z.string().datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
}).strict().refine((value) => Boolean(value.afterAttemptId) === Boolean(value.afterStartedAt), {
  message: 'afterStartedAt and afterAttemptId must be supplied together.',
  path: ['afterAttemptId'],
});

const manageOrderReadAccess = { permissionCodes: ['order:read'], subjectTypes: ['platform'] as const };
const manageOrderFinancialReadAccess = { permissionCodes: ['order:financial:read'], subjectTypes: ['platform'] as const };
const manageNotificationTargetWriteAccess = {
  permissionCodes: ['order:notification:target:write'],
  subjectTypes: ['platform'] as const,
  requireRecentMfa: true,
};
const manageNotificationManualAccess = {
  permissionCodes: ['order:notification:manual'],
  subjectTypes: ['platform'] as const,
  requireRecentMfa: true,
};

const financialOverviewQuerySchema = z.object({
  createdFrom: z.string().datetime({ offset: true }).optional(),
  createdTo: z.string().datetime({ offset: true }).optional(),
}).strict();

function startOfShanghaiDay(now: Date): Date {
  const dateParts = new Intl.DateTimeFormat('en-US', {
    day: '2-digit',
    month: '2-digit',
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
  }).formatToParts(now);
  const valueFor = (type: Intl.DateTimeFormatPartTypes) => dateParts.find((part) => part.type === type)?.value;
  const day = Number(valueFor('day'));
  const month = Number(valueFor('month'));
  const year = Number(valueFor('year'));
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    throw new Error('Unable to determine the current Asia/Shanghai business date.');
  }
  return new Date(Date.UTC(year, month - 1, day) - 8 * 60 * 60 * 1_000);
}

@Controller('manage/orders')
@UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
@RequireConsoleAccess(manageOrderReadAccess)
export class ManageOrderCatalogController {
  constructor(
    private readonly manageOrderCatalogService: ManageOrderCatalogService,
    private readonly merchantNotificationService: MerchantNotificationService,
  ) {}

  @Get()
  async list(@Query() query: unknown) {
    const parsed = querySchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException({
      code: 'INVALID_MANAGE_ORDER_LIST_REQUEST',
      issues: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
    });
    const now = new Date();
    const createdTo = parsed.data.createdTo ? new Date(parsed.data.createdTo) : now;
    const createdFrom = parsed.data.createdFrom ? new Date(parsed.data.createdFrom) : new Date(now.getTime() - 86_400_000);
    if (createdTo <= createdFrom || createdTo.getTime() - createdFrom.getTime() > 90 * 86_400_000) {
      throw new BadRequestException({ code: 'INVALID_MANAGE_ORDER_TIME_RANGE' });
    }
    const items = await this.manageOrderCatalogService.list({
      ...parsed.data,
      afterCreatedAt: parsed.data.afterCreatedAt ? new Date(parsed.data.afterCreatedAt) : undefined,
      createdFrom,
      createdTo,
      limit: parsed.data.limit + 1,
    });
    const visibleItems = items.slice(0, parsed.data.limit);
    const last = visibleItems.at(-1);
    return {
      items: visibleItems,
      nextCursor: items.length > parsed.data.limit && last ? { createdAt: last.createdAt, orderId: last.platformOrderId } : null,
      storageTiers: ['live'],
    };
  }

  @Get('financial-overview')
  @RequireConsoleAccess(manageOrderFinancialReadAccess)
  async financialOverview(@Query() query: unknown) {
    const parsed = financialOverviewQuerySchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException({
      code: 'INVALID_MANAGE_ORDER_FINANCIAL_OVERVIEW_REQUEST',
      issues: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
    });
    const now = new Date();
    const createdFrom = parsed.data.createdFrom ? new Date(parsed.data.createdFrom) : startOfShanghaiDay(now);
    const createdTo = parsed.data.createdTo ? new Date(parsed.data.createdTo) : now;
    if (createdTo <= createdFrom || createdTo.getTime() - createdFrom.getTime() > 31 * 86_400_000) {
      throw new BadRequestException({ code: 'INVALID_MANAGE_ORDER_FINANCIAL_OVERVIEW_TIME_RANGE' });
    }
    return this.manageOrderCatalogService.financialOverview({ createdFrom, createdTo });
  }

  @Get(':orderId')
  async detail(@Param('orderId') orderId: unknown) {
    const parsedOrderId = z.string().uuid().safeParse(orderId);
    if (!parsedOrderId.success) throw new BadRequestException({ code: 'INVALID_MANAGE_ORDER_ID' });
    return this.manageOrderCatalogService.find(parsedOrderId.data);
  }

  @Get(':orderId/notification-attempts')
  async listNotificationAttempts(@Param('orderId') orderId: unknown, @Query() query: unknown) {
    const parsedOrderId = z.string().uuid().safeParse(orderId);
    if (!parsedOrderId.success) throw new BadRequestException({ code: 'INVALID_MANAGE_ORDER_ID' });
    const parsedQuery = notificationAttemptQuerySchema.safeParse(query);
    if (!parsedQuery.success) {
      throw new BadRequestException({
        code: 'INVALID_MERCHANT_NOTIFICATION_ATTEMPT_LIST_REQUEST',
        issues: parsedQuery.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
      });
    }
    const attempts = await this.manageOrderCatalogService.listNotificationAttempts({
      afterAttemptId: parsedQuery.data.afterAttemptId,
      afterStartedAt: parsedQuery.data.afterStartedAt ? new Date(parsedQuery.data.afterStartedAt) : undefined,
      limit: parsedQuery.data.limit + 1,
      orderId: parsedOrderId.data,
    });
    const items = attempts.slice(0, parsedQuery.data.limit);
    const last = items.at(-1);
    return {
      items,
      nextCursor: attempts.length > parsedQuery.data.limit && last
        ? { attemptId: last.attemptId, startedAt: last.startedAt }
        : null,
    };
  }

  @Patch(':orderId/notification-target')
  @RequireConsoleAccess(manageNotificationTargetWriteAccess)
  async updateNotificationTarget(
    @Param('orderId') orderId: unknown,
    @Body() body: unknown,
    @Req() request: ConsoleRequest,
  ) {
    const parsedOrderId = z.string().uuid().safeParse(orderId);
    if (!parsedOrderId.success) throw new BadRequestException({ code: 'INVALID_MANAGE_ORDER_ID' });
    const parsedBody = notificationTargetSchema.safeParse(body);
    if (!parsedBody.success) {
      throw new BadRequestException({
        code: 'INVALID_MERCHANT_NOTIFICATION_TARGET_REQUEST',
        issues: parsedBody.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
      });
    }
    return this.merchantNotificationService.updateTarget(
      { orderId: parsedOrderId.data, targetUrl: parsedBody.data.targetUrl },
      {
        actorUserId: request.consolePrincipal!.userId,
        requestId: request.id,
        sourceIp: request.ip,
      },
    );
  }

  @Post(':orderId/notification/manual')
  @RequireConsoleAccess(manageNotificationManualAccess)
  async dispatchManualNotification(
    @Param('orderId') orderId: unknown,
    @Req() request: ConsoleRequest,
  ) {
    const parsedOrderId = z.string().uuid().safeParse(orderId);
    if (!parsedOrderId.success) throw new BadRequestException({ code: 'INVALID_MANAGE_ORDER_ID' });
    return this.merchantNotificationService.dispatchManual(
      { orderId: parsedOrderId.data },
      {
        actorUserId: request.consolePrincipal!.userId,
        requestId: request.id,
        sourceIp: request.ip,
      },
    );
  }
}
