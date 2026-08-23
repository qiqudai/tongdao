import { BadRequestException, Body, Controller, Get, Post, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';

import { ConsoleAuthGuard, ConsoleRequest } from '../console-access/console-auth.guard';
import { RequireConsoleAccess } from '../console-access/console-permission.decorator';
import { ConsolePermissionGuard } from '../console-access/console-permission.guard';
import { SettlementRequestContext, SettlementService } from './settlement.service';

const reasonSchema = z.string().trim().min(5).max(500);
const withdrawalSchema = z.object({
  withdrawalNo: z.string().trim().regex(/^[A-Za-z0-9._-]{1,96}$/),
  payoutDestinationId: z.string().uuid(),
  amountFen: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  reason: reasonSchema,
}).strict();
const withdrawalListSchema = z.object({
  afterCreatedAt: z.string().datetime({ offset: true }).optional(),
  afterWithdrawalId: z.string().uuid().optional(),
  createdFrom: z.string().datetime({ offset: true }).optional(),
  createdTo: z.string().datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  page: z.coerce.number().int().min(1).max(1_000_000).optional(),
  pageSize: z.coerce.number().int().min(1).max(200).optional(),
  state: z.enum(['pending_approval', 'approved', 'cancelled', 'exception', 'manual_transfer_confirmed', 'rejected']).optional(),
  withdrawalNo: z.string().trim().regex(/^[A-Za-z0-9._-]{1,96}$/).optional(),
}).strict().refine((value) => Boolean(value.afterCreatedAt) === Boolean(value.afterWithdrawalId), {
  message: 'afterCreatedAt and afterWithdrawalId must be supplied together.',
  path: ['afterWithdrawalId'],
}).refine((value) => Boolean(value.createdFrom) === Boolean(value.createdTo), {
  message: 'createdFrom and createdTo must be supplied together.',
  path: ['createdTo'],
}).refine((value) => value.page === undefined || (value.afterCreatedAt === undefined && value.afterWithdrawalId === undefined), {
  message: 'page pagination cannot be combined with a cursor.',
  path: ['page'],
}).refine((value) => value.page !== undefined || value.pageSize === undefined, {
  message: 'pageSize requires page pagination.',
  path: ['pageSize'],
});

function context(request: ConsoleRequest): SettlementRequestContext {
  return { requestId: request.id, sourceIp: request.ip, principal: request.consolePrincipal! };
}

const merchantPayoutRead = { permissionCodes: ['merchant:payout:read'], subjectTypes: ['merchant'] as const };
const merchantPayoutWithdraw = {
  permissionCodes: ['merchant:payout:withdraw'],
  subjectTypes: ['merchant'] as const,
  requireRecentMfa: true,
};

@Controller('merchant/withdrawals')
@UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
export class MerchantSettlementController {
  constructor(private readonly settlementService: SettlementService) {}

  @Get('available-balance')
  @RequireConsoleAccess(merchantPayoutRead)
  async availableBalance(@Req() request: ConsoleRequest) {
    return this.settlementService.availableBalanceForMerchant(request.consolePrincipal!);
  }

  @Get('payout-destinations')
  @RequireConsoleAccess(merchantPayoutRead)
  async payoutDestinations(@Req() request: ConsoleRequest) {
    return this.settlementService.payoutDestinationsForMerchant(request.consolePrincipal!);
  }

  @Get()
  @RequireConsoleAccess(merchantPayoutRead)
  async listWithdrawals(@Query() query: unknown, @Req() request: ConsoleRequest) {
    const parsed = withdrawalListSchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException({
      code: 'INVALID_MERCHANT_WITHDRAWAL_LIST_REQUEST',
      issues: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
    });
    const createdFrom = parsed.data.createdFrom ? new Date(parsed.data.createdFrom) : undefined;
    const createdTo = parsed.data.createdTo ? new Date(parsed.data.createdTo) : undefined;
    if (createdFrom && createdTo && createdTo <= createdFrom) {
      throw new BadRequestException({ code: 'INVALID_MERCHANT_WITHDRAWAL_TIME_RANGE' });
    }
    const pageSize = parsed.data.pageSize ?? 20;
    const result = await this.settlementService.withdrawalsForMerchant({
      afterCreatedAt: parsed.data.afterCreatedAt ? new Date(parsed.data.afterCreatedAt) : undefined,
      afterWithdrawalId: parsed.data.afterWithdrawalId,
      createdFrom,
      createdTo,
      limit: parsed.data.page === undefined ? parsed.data.limit + 1 : pageSize,
      offset: parsed.data.page === undefined ? undefined : (parsed.data.page - 1) * pageSize,
      principal: request.consolePrincipal!,
      state: parsed.data.state,
      withdrawalNo: parsed.data.withdrawalNo,
    });
    if (parsed.data.page !== undefined) {
      return {
        items: result.items,
        nextCursor: null,
        pagination: { page: parsed.data.page, pageSize, total: result.total },
      };
    }
    const visibleItems = result.items.slice(0, parsed.data.limit);
    const last = visibleItems.at(-1);
    return {
      items: visibleItems,
      nextCursor: result.items.length > parsed.data.limit && last
        ? { createdAt: last.createdAt, withdrawalId: last.id }
        : null,
    };
  }

  @Post()
  @RequireConsoleAccess(merchantPayoutWithdraw)
  async requestWithdrawal(@Body() body: unknown, @Req() request: ConsoleRequest) {
    const parsed = withdrawalSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException({
      code: 'INVALID_MERCHANT_WITHDRAWAL_REQUEST',
      issues: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
    });
    return this.settlementService.requestWithdrawal(parsed.data, context(request));
  }
}
