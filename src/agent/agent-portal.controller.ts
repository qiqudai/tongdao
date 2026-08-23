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
const financeSchema = z.object({
  entryType: z.enum(['collection_credit', 'withdrawal_reserve_debit', 'withdrawal_release_credit']).optional(),
  occurredFrom: z.string().datetime({ offset: true }).optional(),
  occurredTo: z.string().datetime({ offset: true }).optional(),
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
}).strict().refine((value) => Boolean(value.occurredFrom) === Boolean(value.occurredTo), {
  message: 'occurredFrom and occurredTo must be supplied together.', path: ['occurredTo'],
});

const agentStatisticsRead = { permissionCodes: ['agent:statistics:read'], subjectTypes: ['agent'] as const };
const agentFinanceRead = { permissionCodes: ['agent:finance:read'], subjectTypes: ['agent'] as const };
const agentRateRead = { permissionCodes: ['agent:rate:read'], subjectTypes: ['agent'] as const };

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

function maskOrderIdentifier(value: string): string {
  return value.length <= 8 ? '****' : `${value.slice(0, 4)}****${value.slice(-4)}`;
}

@Controller('agent')
@UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
export class AgentPortalController {
  constructor(private readonly partnerPortalService: PartnerPortalService) {}

  @Get('dashboard')
  @RequireConsoleAccess(agentStatisticsRead)
  async dashboard(@Req() request: ConsoleRequest) {
    return this.partnerPortalService.dashboard({ kind: 'agent', id: request.consolePrincipal!.agentId! });
  }

  @Get('finance-entries')
  @RequireConsoleAccess(agentFinanceRead)
  async financeEntries(@Query() query: unknown, @Req() request: ConsoleRequest) {
    const value = parse(financeSchema, query, 'INVALID_AGENT_FINANCE_ENTRY_LIST_REQUEST');
    if (value.occurredFrom && value.occurredTo && new Date(value.occurredTo) <= new Date(value.occurredFrom)) {
      throw new BadRequestException({ code: 'INVALID_AGENT_FINANCE_ENTRY_TIME_RANGE' });
    }
    const result = await this.partnerPortalService.listFinanceEntries({
      scope: { kind: 'agent', id: request.consolePrincipal!.agentId! },
      entryType: value.entryType,
      occurredFrom: value.occurredFrom ? new Date(value.occurredFrom) : undefined,
      occurredTo: value.occurredTo ? new Date(value.occurredTo) : undefined,
      limit: value.pageSize,
      offset: (value.page - 1) * value.pageSize,
    });
    return {
      ...result,
      items: result.items.map((item) => ({
        ...item,
        referenceNo: item.referenceType === 'payment_order' && item.referenceNo
          ? maskOrderIdentifier(item.referenceNo)
          : item.referenceNo,
      })),
      pagination: { page: value.page, pageSize: value.pageSize, total: result.total },
    };
  }

  @Get('channel-statistics')
  @RequireConsoleAccess(agentStatisticsRead)
  async channelStatistics(@Query() query: unknown, @Req() request: ConsoleRequest) {
    const range = validateRange(parse(dateRangeSchema, query, 'INVALID_AGENT_CHANNEL_STATISTICS_REQUEST'), 'INVALID_AGENT_CHANNEL_STATISTICS_TIME_RANGE');
    return this.partnerPortalService.channelStatistics({ scope: { kind: 'agent', id: request.consolePrincipal!.agentId! }, ...range });
  }

  @Get('daily-statement')
  @RequireConsoleAccess(agentStatisticsRead)
  async dailyStatement(@Query() query: unknown, @Req() request: ConsoleRequest) {
    const range = validateRange(parse(dateRangeSchema, query, 'INVALID_AGENT_DAILY_STATEMENT_REQUEST'), 'INVALID_AGENT_DAILY_STATEMENT_TIME_RANGE');
    return this.partnerPortalService.dailyStatement({ scope: { kind: 'agent', id: request.consolePrincipal!.agentId! }, ...range });
  }

  @Get('channel-daily-stats')
  @RequireConsoleAccess(agentStatisticsRead)
  async channelDailyStats(@Query() query: unknown, @Req() request: ConsoleRequest) {
    const range = validateRange(parse(dateRangeSchema, query, 'INVALID_AGENT_CHANNEL_DAILY_STATS_REQUEST'), 'INVALID_AGENT_CHANNEL_DAILY_STATS_TIME_RANGE');
    return this.partnerPortalService.channelDailyStats({ scope: { kind: 'agent', id: request.consolePrincipal!.agentId! }, ...range });
  }

  @Get('rates')
  @RequireConsoleAccess(agentRateRead)
  async rates(@Req() request: ConsoleRequest) {
    return this.partnerPortalService.listRates({ kind: 'agent', id: request.consolePrincipal!.agentId! });
  }
}
