import { BadRequestException, Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';

import { ConsoleAuthGuard, ConsoleRequest } from '../console-access/console-auth.guard';
import { RequireConsoleAccess } from '../console-access/console-permission.decorator';
import { ConsolePermissionGuard } from '../console-access/console-permission.guard';
import { MerchantOrderCatalogService } from './merchant-order-catalog.service';
import { MerchantTestOrderAdapter } from './merchant-test-order.adapter';

const orderStatus = z.enum(['created', 'routing', 'awaiting_payment', 'unknown', 'paid', 'failed', 'expired', 'closed']);
const notificationState = z.enum(['pending', 'inflight', 'delivered', 'failed', 'stopped']);
const orderSource = z.enum(['api', 'manual_test', 'test']);
const repairStatus = z.enum(['none', 'requested', 'approved', 'rejected', 'applied']);
const booleanQuery = z.enum(['true', 'false']).transform((value) => value === 'true');
const orderStatuses = z.union([orderStatus, z.array(orderStatus).min(1).max(8)]).optional();
const querySchema = z.object({
  createdFrom: z.string().datetime({ offset: true }).optional(),
  createdTo: z.string().datetime({ offset: true }).optional(),
  paidFrom: z.string().datetime({ offset: true }).optional(),
  paidTo: z.string().datetime({ offset: true }).optional(),
  orderStatus: orderStatuses,
  notificationStatus: notificationState.optional(),
  appId: z.string().trim().min(1).max(96).optional(),
  productCode: z.string().trim().min(1).max(64).optional(),
  channelCode: z.string().trim().min(1).max(64).optional(),
  orderSource: orderSource.optional(),
  repairStatus: repairStatus.optional(),
  isCrossDayNotification: booleanQuery.optional(),
  orderNo: z.string().trim().min(1).max(96).optional(),
  merchantOrderNo: z.string().trim().min(1).max(64).optional(),
  platformOrderId: z.string().uuid().optional(),
  afterCreatedAt: z.string().datetime({ offset: true }).optional(),
  afterOrderId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  page: z.coerce.number().int().min(1).max(1_000_000).optional(),
  pageSize: z.coerce.number().int().min(1).max(200).optional(),
}).strict()
  .refine((value) => Boolean(value.afterCreatedAt) === Boolean(value.afterOrderId), {
    message: 'afterCreatedAt and afterOrderId must be supplied together.', path: ['afterOrderId'],
  })
  .refine((value) => Boolean(value.createdFrom) === Boolean(value.createdTo), {
    message: 'createdFrom and createdTo must be supplied together.', path: ['createdTo'],
  })
  .refine((value) => Boolean(value.paidFrom) === Boolean(value.paidTo), {
    message: 'paidFrom and paidTo must be supplied together.', path: ['paidTo'],
  })
  .refine((value) => value.page === undefined || (value.afterCreatedAt === undefined && value.afterOrderId === undefined), {
    message: 'page pagination cannot be combined with a cursor.', path: ['page'],
  });
const notificationQuerySchema = z.object({
  afterAttemptId: z.string().uuid().optional(),
  afterStartedAt: z.string().datetime({ offset: true }).optional(),
  createdFrom: z.string().datetime({ offset: true }).optional(),
  createdTo: z.string().datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  merchantOrderNo: z.string().trim().min(1).max(64).optional(),
  notificationState: notificationState.optional(),
}).strict().refine((value) => Boolean(value.afterAttemptId) === Boolean(value.afterStartedAt), {
  message: 'afterAttemptId and afterStartedAt must be supplied together.', path: ['afterAttemptId'],
});

const merchantOrderReadAccess = { permissionCodes: ['merchant:order:read'], subjectTypes: ['merchant'] as const };
const merchantTestOrderWriteAccess = { permissionCodes: ['merchant:order:test'], subjectTypes: ['merchant'] as const };
const testOrderSchema = z.object({
  amountFen: z.coerce.number().int().positive().max(10_000_000_000),
  merchantOrderNo: z.string().trim().min(1).max(64),
  notifyUrl: z.url().max(2_048),
  productCode: z.string().trim().min(1).max(64),
}).strict();

function validateRange(from: Date, to: Date): void {
  if (to <= from || to.getTime() - from.getTime() > 31 * 86_400_000) {
    throw new BadRequestException({ code: 'INVALID_MERCHANT_ORDER_TIME_RANGE' });
  }
}

@Controller('merchant/orders')
@UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
@RequireConsoleAccess(merchantOrderReadAccess)
export class MerchantOrderCatalogController {
  constructor(
    private readonly merchantOrderCatalogService: MerchantOrderCatalogService,
    private readonly merchantTestOrderAdapter: MerchantTestOrderAdapter,
  ) {}

  @Post('test')
  @RequireConsoleAccess(merchantTestOrderWriteAccess)
  async createTestOrder(@Body() body: unknown, @Req() request: ConsoleRequest) {
    const parsed = testOrderSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException({
      code: 'INVALID_MERCHANT_TEST_ORDER_REQUEST',
      issues: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
    });
    const result = await this.merchantTestOrderAdapter.register(
      { merchantId: request.consolePrincipal!.merchantId! },
      parsed.data,
    );
    return { ...result, orderSource: 'manual_test' as const };
  }

  @Get()
  async list(@Query() query: unknown, @Req() request: ConsoleRequest) {
    const parsed = querySchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException({
      code: 'INVALID_MERCHANT_ORDER_LIST_REQUEST',
      issues: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
    });
    const now = new Date();
    const hasCreatedRange = parsed.data.createdFrom !== undefined;
    const hasPaidRange = parsed.data.paidFrom !== undefined;
    const createdFrom = hasCreatedRange
      ? new Date(parsed.data.createdFrom!)
      : hasPaidRange ? undefined : new Date(now.getTime() - 86_400_000);
    const createdTo = hasCreatedRange ? new Date(parsed.data.createdTo!) : hasPaidRange ? undefined : now;
    const paidFrom = hasPaidRange ? new Date(parsed.data.paidFrom!) : undefined;
    const paidTo = hasPaidRange ? new Date(parsed.data.paidTo!) : undefined;
    if (createdFrom && createdTo) validateRange(createdFrom, createdTo);
    if (paidFrom && paidTo) validateRange(paidFrom, paidTo);
    const inferredPlatformOrderId = parsed.data.orderNo && z.string().uuid().safeParse(parsed.data.orderNo).success
      ? parsed.data.orderNo
      : undefined;
    const commonInput = {
      ...parsed.data,
      createdFrom,
      createdTo,
      paidFrom,
      paidTo,
      orderStatuses: parsed.data.orderStatus === undefined
        ? undefined
        : Array.isArray(parsed.data.orderStatus) ? parsed.data.orderStatus : [parsed.data.orderStatus],
      merchantOrderNo: parsed.data.merchantOrderNo ?? parsed.data.orderNo,
      platformOrderId: parsed.data.platformOrderId ?? inferredPlatformOrderId,
      afterCreatedAt: parsed.data.afterCreatedAt ? new Date(parsed.data.afterCreatedAt) : undefined,
    };
    if (parsed.data.page !== undefined) {
      const pageSize = parsed.data.pageSize ?? 20;
      const [items, total] = await Promise.all([
        this.merchantOrderCatalogService.listForPrincipal(request.consolePrincipal!, {
          ...commonInput,
          afterCreatedAt: undefined,
          afterOrderId: undefined,
          limit: pageSize,
          offset: (parsed.data.page - 1) * pageSize,
        }),
        this.merchantOrderCatalogService.countForPrincipal(request.consolePrincipal!, {
          appId: commonInput.appId,
          channelCode: commonInput.channelCode,
          createdFrom,
          createdTo,
          merchantOrderNo: commonInput.merchantOrderNo,
          notificationStatus: commonInput.notificationStatus,
          isCrossDayNotification: commonInput.isCrossDayNotification,
          orderStatuses: commonInput.orderStatuses,
          orderSource: commonInput.orderSource,
          repairStatus: commonInput.repairStatus,
          paidFrom,
          paidTo,
          platformOrderId: commonInput.platformOrderId,
          productCode: commonInput.productCode,
        }),
      ]);
      return {
        items,
        nextCursor: null,
        pagination: { page: parsed.data.page, pageSize, total },
        storageTiers: ['live'],
      };
    }
    const items = await this.merchantOrderCatalogService.listForPrincipal(request.consolePrincipal!, {
      ...commonInput,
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

  @Get(':orderId')
  async detail(@Param('orderId') orderId: unknown, @Req() request: ConsoleRequest) {
    const parsedOrderId = z.string().uuid().safeParse(orderId);
    if (!parsedOrderId.success) throw new BadRequestException({ code: 'INVALID_MERCHANT_ORDER_ID' });
    return this.merchantOrderCatalogService.findForPrincipal(request.consolePrincipal!, parsedOrderId.data);
  }

  @Get('/notifications')
  async listNotifications(@Query() query: unknown, @Req() request: ConsoleRequest) {
    const parsed = notificationQuerySchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException({
      code: 'INVALID_MERCHANT_NOTIFICATION_LIST_REQUEST',
      issues: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
    });
    const now = new Date();
    const createdTo = parsed.data.createdTo ? new Date(parsed.data.createdTo) : now;
    const createdFrom = parsed.data.createdFrom ? new Date(parsed.data.createdFrom) : new Date(now.getTime() - 31 * 86_400_000);
    if (createdTo <= createdFrom || createdTo.getTime() - createdFrom.getTime() > 31 * 86_400_000) {
      throw new BadRequestException({ code: 'INVALID_MERCHANT_NOTIFICATION_TIME_RANGE' });
    }
    const items = await this.merchantOrderCatalogService.listNotificationAttemptsForPrincipal(request.consolePrincipal!, {
      ...parsed.data,
      afterStartedAt: parsed.data.afterStartedAt ? new Date(parsed.data.afterStartedAt) : undefined,
      createdFrom,
      createdTo,
      limit: parsed.data.limit + 1,
    });
    const visibleItems = items.slice(0, parsed.data.limit);
    const last = visibleItems.at(-1);
    return {
      items: visibleItems,
      nextCursor: items.length > parsed.data.limit && last
        ? { attemptId: last.attemptId, startedAt: last.startedAt }
        : null,
    };
  }
}
