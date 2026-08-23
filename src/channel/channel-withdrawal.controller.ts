import { BadRequestException, Body, Controller, Get, Post, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';

import { ConsoleAuthGuard, ConsoleRequest } from '../console-access/console-auth.guard';
import { RequireConsoleAccess } from '../console-access/console-permission.decorator';
import { ConsolePermissionGuard } from '../console-access/console-permission.guard';
import { PartnerSettlementService } from '../partner-withdrawals/partner-settlement.service';

const withdrawalStates = ['pending_approval', 'approved', 'manual_transfer_confirmed', 'cancelled', 'rejected'] as const;
const listSchema = z.object({
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
  state: z.enum(withdrawalStates).optional(),
  withdrawalNo: z.string().trim().regex(/^[A-Za-z0-9._-]{1,96}$/).optional(),
  createdFrom: z.string().datetime({ offset: true }).optional(),
  createdTo: z.string().datetime({ offset: true }).optional(),
}).strict().refine((value) => Boolean(value.createdFrom) === Boolean(value.createdTo), {
  message: 'createdFrom and createdTo must be supplied together.', path: ['createdTo'],
});
const requestSchema = z.object({
  amountFen: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  payoutDestinationId: z.string().uuid(),
  reason: z.string().trim().min(5).max(500),
  withdrawalNo: z.string().trim().regex(/^[A-Za-z0-9._-]{1,96}$/),
}).strict();
const channelWithdrawalRead = { permissionCodes: ['channel:withdrawal:read'], subjectTypes: ['channel'] as const };
const channelWithdrawalWrite = {
  permissionCodes: ['channel:withdrawal:write'], subjectTypes: ['channel'] as const, requireRecentMfa: true,
};

function parse<T>(schema: z.ZodType<T>, value: unknown, code: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new BadRequestException({
    code, issues: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
  });
  return parsed.data;
}

@Controller('channel/withdrawals')
@UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
export class ChannelWithdrawalController {
  constructor(private readonly partnerSettlementService: PartnerSettlementService) {}

  @Get('available-balance')
  @RequireConsoleAccess(channelWithdrawalRead)
  async availableBalance(@Req() request: ConsoleRequest) {
    return this.partnerSettlementService.availableBalance(request.consolePrincipal!);
  }

  @Get('payout-destinations')
  @RequireConsoleAccess(channelWithdrawalRead)
  async destinations(@Req() request: ConsoleRequest) {
    return { items: await this.partnerSettlementService.payoutDestinations(request.consolePrincipal!) };
  }

  @Get()
  @RequireConsoleAccess(channelWithdrawalRead)
  async list(@Query() query: unknown, @Req() request: ConsoleRequest) {
    const value = parse(listSchema, query, 'INVALID_CHANNEL_WITHDRAWAL_LIST_REQUEST');
    if (value.createdFrom && value.createdTo && new Date(value.createdTo) <= new Date(value.createdFrom)) {
      throw new BadRequestException({ code: 'INVALID_CHANNEL_WITHDRAWAL_TIME_RANGE' });
    }
    const result = await this.partnerSettlementService.withdrawals(request.consolePrincipal!, {
      createdFrom: value.createdFrom ? new Date(value.createdFrom) : undefined,
      createdTo: value.createdTo ? new Date(value.createdTo) : undefined,
      limit: value.pageSize, offset: (value.page - 1) * value.pageSize, state: value.state, withdrawalNo: value.withdrawalNo,
    });
    return { ...result, pagination: { page: value.page, pageSize: value.pageSize, total: result.total } };
  }

  @Post()
  @RequireConsoleAccess(channelWithdrawalWrite)
  async requestWithdrawal(@Body() body: unknown, @Req() request: ConsoleRequest) {
    return this.partnerSettlementService.requestWithdrawal(
      parse(requestSchema, body, 'INVALID_CHANNEL_WITHDRAWAL_REQUEST'),
      { principal: request.consolePrincipal!, requestId: request.id, sourceIp: request.ip },
    );
  }
}
