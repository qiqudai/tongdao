import { BadRequestException, Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';

import { ConsoleAuthGuard, ConsoleRequest } from '../console-access/console-auth.guard';
import { RequireConsoleAccess } from '../console-access/console-permission.decorator';
import { ConsolePermissionGuard } from '../console-access/console-permission.guard';
import { merchantStatisticsTimezone } from './merchant-statistics.repository';
import { MerchantOperationalAggregate } from './merchant-statistics.repository';
import { MerchantSuccessRateThresholdService } from './merchant-success-rate-threshold.service';
import { MerchantStatisticsService } from './merchant-statistics.service';

const dateTimeRangeSchema = z.object({
  createdFrom: z.string().datetime({ offset: true }).optional(),
  createdTo: z.string().datetime({ offset: true }).optional(),
}).strict().refine((value) => value.createdFrom === undefined || value.createdTo !== undefined, {
  message: 'createdTo is required when createdFrom is supplied.',
  path: ['createdTo'],
}).refine((value) => value.createdTo === undefined || value.createdFrom !== undefined, {
  message: 'createdFrom is required when createdTo is supplied.',
  path: ['createdFrom'],
});

const channelDailyQuerySchema = dateTimeRangeSchema.extend({
  channelCode: z.string().trim().min(1).max(64).optional(),
});
const dailyStatementQuerySchema = dateTimeRangeSchema.extend({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(10),
});

const merchantStatisticsReadAccess = {
  permissionCodes: ['merchant:statistics:read'],
  subjectTypes: ['merchant'] as const,
};
const maxOperationalRangeMs = 31 * 86_400_000;

function startOfShanghaiDay(now: Date): Date {
  const parts = new Intl.DateTimeFormat('en-US', {
    day: '2-digit',
    month: '2-digit',
    timeZone: merchantStatisticsTimezone,
    year: 'numeric',
  }).formatToParts(now);
  const valueFor = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value;
  const day = Number(valueFor('day'));
  const month = Number(valueFor('month'));
  const year = Number(valueFor('year'));
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    throw new Error('Unable to determine the current Asia/Shanghai business date.');
  }
  return new Date(Date.UTC(year, month - 1, day) - 8 * 60 * 60 * 1_000);
}

function normalizeRange(
  value: z.infer<typeof dateTimeRangeSchema>,
  asOf: Date,
): { createdFrom: Date; createdTo: Date } {
  const createdFrom = value.createdFrom ? new Date(value.createdFrom) : startOfShanghaiDay(asOf);
  const createdTo = value.createdTo ? new Date(value.createdTo) : asOf;
  if (createdTo <= createdFrom || createdTo.getTime() - createdFrom.getTime() > maxOperationalRangeMs || createdTo > asOf) {
    throw new BadRequestException({ code: 'INVALID_MERCHANT_STATISTICS_TIME_RANGE' });
  }
  return { createdFrom, createdTo };
}

function countShanghaiBusinessDays(createdFrom: Date, createdTo: Date): number {
  const first = startOfShanghaiDay(createdFrom);
  const last = startOfShanghaiDay(new Date(createdTo.getTime() - 1));
  const total = Math.trunc((last.getTime() - first.getTime()) / 86_400_000) + 1;
  if (!Number.isSafeInteger(total) || total < 1) throw new Error('Unable to count Asia/Shanghai business days.');
  return total;
}

@Controller('merchant')
@UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
@RequireConsoleAccess(merchantStatisticsReadAccess)
export class MerchantStatisticsController {
  constructor(
    private readonly merchantStatisticsService: MerchantStatisticsService,
    private readonly merchantSuccessRateThresholdService: MerchantSuccessRateThresholdService,
  ) {}

  @Get('dashboard')
  async dashboard(@Req() request: ConsoleRequest) {
    const asOf = new Date();
    const todayFrom = startOfShanghaiDay(asOf);
    const trendFrom = new Date(todayFrom.getTime() - 14 * 86_400_000);
    const [thresholds, result] = await Promise.all([
      this.merchantSuccessRateThresholdService.read(),
      this.merchantStatisticsService.dashboard(request.consolePrincipal!, { asOf, todayFrom, trendFrom }),
    ]);
    return {
      ...result,
      asOf: asOf.toISOString(),
      dataScope: 'live' as const,
      timeRange: { createdFrom: todayFrom.toISOString(), createdTo: asOf.toISOString() },
      timezone: merchantStatisticsTimezone,
      today: this.withSuccessRateLevel(result.today, thresholds),
    };
  }

  @Get('statistics/channel-success')
  async channelSuccess(@Query() query: unknown, @Req() request: ConsoleRequest) {
    const parsed = dateTimeRangeSchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException({
      code: 'INVALID_MERCHANT_CHANNEL_SUCCESS_REQUEST',
      issues: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
    });
    const asOf = new Date();
    const range = normalizeRange(parsed.data, asOf);
    const [thresholds, result] = await Promise.all([
      this.merchantSuccessRateThresholdService.read(),
      this.merchantStatisticsService.channelSuccess(request.consolePrincipal!, range),
    ]);
    return {
      ...result,
      asOf: asOf.toISOString(),
      dataScope: 'live' as const,
      successRateThresholdVersion: thresholds.updatedAt,
      timeRange: { createdFrom: range.createdFrom.toISOString(), createdTo: range.createdTo.toISOString() },
      timezone: merchantStatisticsTimezone,
      summary: this.withSuccessRateLevel(result.summary, thresholds),
      items: result.items.map((item) => this.withSuccessRateLevel(item, thresholds)),
    };
  }

  @Get('statements/daily')
  async dailyStatements(@Query() query: unknown, @Req() request: ConsoleRequest) {
    const parsed = dailyStatementQuerySchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException({
      code: 'INVALID_MERCHANT_DAILY_STATEMENT_REQUEST',
      issues: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
    });
    const asOf = new Date();
    const range = normalizeRange(parsed.data, asOf);
    const total = countShanghaiBusinessDays(range.createdFrom, range.createdTo);
    const [thresholds, items] = await Promise.all([
      this.merchantSuccessRateThresholdService.read(),
      this.merchantStatisticsService.dailyStatements(request.consolePrincipal!, {
        ...range,
        limit: parsed.data.pageSize,
        offset: (parsed.data.page - 1) * parsed.data.pageSize,
      }),
    ]);
    return {
      asOf: asOf.toISOString(),
      dataScope: 'live' as const,
      items: items.map((item) => ({
        ...this.withSuccessRateLevel(item, thresholds),
        asOf: asOf.toISOString(),
        statementState: 'preliminary' as const,
      })),
      pagination: { page: parsed.data.page, pageSize: parsed.data.pageSize, total },
      timeRange: { createdFrom: range.createdFrom.toISOString(), createdTo: range.createdTo.toISOString() },
      timezone: merchantStatisticsTimezone,
    };
  }

  @Get('statistics/channel-daily')
  async channelDaily(@Query() query: unknown, @Req() request: ConsoleRequest) {
    const parsed = channelDailyQuerySchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException({
      code: 'INVALID_MERCHANT_CHANNEL_DAILY_REQUEST',
      issues: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
    });
    const asOf = new Date();
    const range = normalizeRange(parsed.data, asOf);
    const [thresholds, result] = await Promise.all([
      this.merchantSuccessRateThresholdService.read(),
      this.merchantStatisticsService.channelDaily(request.consolePrincipal!, {
        ...range,
        channelCode: parsed.data.channelCode,
      }),
    ]);
    return {
      ...result,
      asOf: asOf.toISOString(),
      dataScope: 'live' as const,
      summary: this.withSuccessRateLevel(result.summary, thresholds),
      timeRange: { createdFrom: range.createdFrom.toISOString(), createdTo: range.createdTo.toISOString() },
      timezone: merchantStatisticsTimezone,
      items: result.items.map((item) => this.withSuccessRateLevel(item, thresholds)),
    };
  }

  private withSuccessRateLevel<T extends MerchantOperationalAggregate>(
    item: T,
    thresholds: Awaited<ReturnType<MerchantSuccessRateThresholdService['read']>>,
  ) {
    return {
      ...item,
      successRateLevel: this.merchantSuccessRateThresholdService.classify(item.successRate, thresholds),
    };
  }
}
