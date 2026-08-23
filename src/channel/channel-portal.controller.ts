import { BadRequestException, Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';

import { ConsoleAuthGuard, ConsoleRequest } from '../console-access/console-auth.guard';
import { RequireConsoleAccess } from '../console-access/console-permission.decorator';
import { ConsolePermissionGuard } from '../console-access/console-permission.guard';
import { PartnerPortalService } from '../partner-portal/partner-portal.service';

const dateRangeSchema = z.object({
  createdFrom: z.string().datetime({ offset: true }),
  createdTo: z.string().datetime({ offset: true }),
}).strict();
const orderSchema = dateRangeSchema.extend({
  merchantOrderNo: z.string().trim().min(1).max(64).optional(),
  orderStatus: z.enum(['created', 'routing', 'awaiting_payment', 'unknown', 'paid', 'failed', 'expired', 'closed']).optional(),
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
  platformOrderId: z.string().uuid().optional(),
}).strict();
const financeSchema = z.object({
  entryType: z.enum(['collection_credit', 'withdrawal_reserve_debit', 'withdrawal_release_credit']).optional(),
  occurredFrom: z.string().datetime({ offset: true }).optional(),
  occurredTo: z.string().datetime({ offset: true }).optional(),
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
  referenceNo: z.string().trim().min(1).max(160).optional(),
}).strict().refine((value) => Boolean(value.occurredFrom) === Boolean(value.occurredTo), {
  message: 'occurredFrom and occurredTo must be supplied together.', path: ['occurredTo'],
});

const channelOrderRead = { permissionCodes: ['channel:order:read'], subjectTypes: ['channel'] as const };
const channelStatisticsRead = { permissionCodes: ['channel:statistics:read'], subjectTypes: ['channel'] as const };
const channelFinanceRead = { permissionCodes: ['channel:finance:read'], subjectTypes: ['channel'] as const };
const channelRateRead = { permissionCodes: ['channel:rate:read'], subjectTypes: ['channel'] as const };

function parse<T>(schema: z.ZodType<T>, value: unknown, code: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new BadRequestException({
    code, issues: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
  });
  return parsed.data;
}

function validateRange(value: { createdFrom: string; createdTo: string }, code: string) {
  const createdFrom = new Date(value.createdFrom);
  const createdTo = new Date(value.createdTo);
  if (createdTo <= createdFrom || createdTo.getTime() - createdFrom.getTime() > 31 * 86_400_000) {
    throw new BadRequestException({ code });
  }
  return { createdFrom, createdTo };
}

@Controller('channel')
@UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
export class ChannelPortalController {
  constructor(private readonly partnerPortalService: PartnerPortalService) {}

  @Get('dashboard')
  @RequireConsoleAccess(channelStatisticsRead)
  async dashboard(@Req() request: ConsoleRequest) {
    return this.partnerPortalService.dashboard({ kind: 'channel', id: request.consolePrincipal!.channelPartnerId! });
  }

  @Get('orders')
  @RequireConsoleAccess(channelOrderRead)
  async orders(@Query() query: unknown, @Req() request: ConsoleRequest) {
    const value = parse(orderSchema, query, 'INVALID_CHANNEL_ORDER_LIST_REQUEST');
    const range = validateRange(value, 'INVALID_CHANNEL_ORDER_TIME_RANGE');
    const result = await this.partnerPortalService.listChannelOrders({
      scope: { kind: 'channel', id: request.consolePrincipal!.channelPartnerId! },
      ...range,
      merchantOrderNo: value.merchantOrderNo,
      orderStatus: value.orderStatus,
      platformOrderId: value.platformOrderId,
      limit: value.pageSize,
      offset: (value.page - 1) * value.pageSize,
    });
    return { ...result, pagination: { page: value.page, pageSize: value.pageSize, total: result.total } };
  }

  @Get('finance-entries')
  @RequireConsoleAccess(channelFinanceRead)
  async financeEntries(@Query() query: unknown, @Req() request: ConsoleRequest) {
    const value = parse(financeSchema, query, 'INVALID_CHANNEL_FINANCE_ENTRY_LIST_REQUEST');
    if (value.occurredFrom && value.occurredTo && new Date(value.occurredTo) <= new Date(value.occurredFrom)) {
      throw new BadRequestException({ code: 'INVALID_CHANNEL_FINANCE_ENTRY_TIME_RANGE' });
    }
    const result = await this.partnerPortalService.listFinanceEntries({
      scope: { kind: 'channel', id: request.consolePrincipal!.channelPartnerId! },
      entryType: value.entryType,
      occurredFrom: value.occurredFrom ? new Date(value.occurredFrom) : undefined,
      occurredTo: value.occurredTo ? new Date(value.occurredTo) : undefined,
      referenceNo: value.referenceNo,
      limit: value.pageSize,
      offset: (value.page - 1) * value.pageSize,
    });
    return { ...result, pagination: { page: value.page, pageSize: value.pageSize, total: result.total } };
  }

  @Get('channel-statistics')
  @RequireConsoleAccess(channelStatisticsRead)
  async channelStatistics(@Query() query: unknown, @Req() request: ConsoleRequest) {
    const range = validateRange(parse(dateRangeSchema, query, 'INVALID_CHANNEL_STATISTICS_REQUEST'), 'INVALID_CHANNEL_STATISTICS_TIME_RANGE');
    return this.partnerPortalService.channelStatistics({ scope: { kind: 'channel', id: request.consolePrincipal!.channelPartnerId! }, ...range });
  }

  @Get('daily-statement')
  @RequireConsoleAccess(channelStatisticsRead)
  async dailyStatement(@Query() query: unknown, @Req() request: ConsoleRequest) {
    const range = validateRange(parse(dateRangeSchema, query, 'INVALID_CHANNEL_DAILY_STATEMENT_REQUEST'), 'INVALID_CHANNEL_DAILY_STATEMENT_TIME_RANGE');
    return this.partnerPortalService.dailyStatement({ scope: { kind: 'channel', id: request.consolePrincipal!.channelPartnerId! }, ...range });
  }

  @Get('channel-daily-stats')
  @RequireConsoleAccess(channelStatisticsRead)
  async channelDailyStats(@Query() query: unknown, @Req() request: ConsoleRequest) {
    const range = validateRange(parse(dateRangeSchema, query, 'INVALID_CHANNEL_DAILY_STATS_REQUEST'), 'INVALID_CHANNEL_DAILY_STATS_TIME_RANGE');
    return this.partnerPortalService.channelDailyStats({ scope: { kind: 'channel', id: request.consolePrincipal!.channelPartnerId! }, ...range });
  }

  @Get('rates')
  @RequireConsoleAccess(channelRateRead)
  async rates(@Req() request: ConsoleRequest) {
    return this.partnerPortalService.listRates({ kind: 'channel', id: request.consolePrincipal!.channelPartnerId! });
  }
}
