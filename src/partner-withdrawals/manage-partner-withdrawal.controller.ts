import { BadRequestException, Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';

import { ConsoleAuthGuard, ConsoleRequest } from '../console-access/console-auth.guard';
import { RequireConsoleAccess } from '../console-access/console-permission.decorator';
import { ConsolePermissionGuard } from '../console-access/console-permission.guard';
import { PartnerSettlementService } from './partner-settlement.service';

const identifierSchema = z.string().regex(/^\d+$/);
const applicationSchema = z.string().uuid();
const reasonSchema = z.string().trim().min(5).max(500);
const destinationSchema = z.object({
  destinationFingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  destinationRef: z.string().regex(/^vault:\/\/[A-Za-z0-9._/-]{1,240}$/),
  displayName: z.string().trim().min(1).max(96),
  reason: reasonSchema,
}).strict();
const rejectionSchema = z.object({ reason: reasonSchema, internalNote: z.string().trim().min(1).max(1000).optional() }).strict();
const listSchema = z.object({
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
  state: z.enum(['pending_approval', 'approved', 'manual_transfer_confirmed', 'cancelled', 'rejected']).optional(),
}).strict();

const platformRead = { permissionCodes: ['partner:withdrawal:read'], subjectTypes: ['platform'] as const };
const platformDestination = { permissionCodes: ['partner:withdrawal:destination:configure'], subjectTypes: ['platform'] as const, requireRecentMfa: true };
const platformApprove = { permissionCodes: ['partner:withdrawal:approve'], subjectTypes: ['platform'] as const, requireRecentMfa: true };
const platformCancel = { permissionCodes: ['partner:withdrawal:cancel'], subjectTypes: ['platform'] as const, requireRecentMfa: true };
const platformReject = { permissionCodes: ['partner:withdrawal:reject'], subjectTypes: ['platform'] as const, requireRecentMfa: true };
const platformConfirm = { permissionCodes: ['partner:withdrawal:transfer:confirm'], subjectTypes: ['platform'] as const, requireRecentMfa: true };

function parse<T>(schema: z.ZodType<T>, value: unknown, code: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new BadRequestException({
    code, issues: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
  });
  return parsed.data;
}

function context(request: ConsoleRequest) {
  return { principal: request.consolePrincipal!, requestId: request.id, sourceIp: request.ip };
}

@Controller('manage')
@UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
export class ManagePartnerWithdrawalController {
  constructor(private readonly partnerSettlementService: PartnerSettlementService) {}

  @Get('partner-withdrawals')
  @RequireConsoleAccess(platformRead)
  async list(@Query() query: unknown) {
    const value = parse(listSchema, query, 'INVALID_PARTNER_WITHDRAWAL_LIST_REQUEST');
    const result = await this.partnerSettlementService.listPlatformWithdrawals({
      limit: value.pageSize, offset: (value.page - 1) * value.pageSize, state: value.state,
    });
    return { ...result, pagination: { page: value.page, pageSize: value.pageSize, total: result.total } };
  }

  @Post('agents/:agentId/payout-destinations')
  @RequireConsoleAccess(platformDestination)
  async configureAgentDestination(@Param('agentId') agentId: unknown, @Body() body: unknown, @Req() request: ConsoleRequest) {
    const value = parse(destinationSchema, body, 'INVALID_PARTNER_PAYOUT_DESTINATION_REQUEST');
    return this.partnerSettlementService.configurePayoutDestination({
      ...value, owner: { ownerType: 'agent', agentId: parse(identifierSchema, agentId, 'INVALID_AGENT_ID') },
    }, context(request));
  }

  @Post('channel-partners/:channelPartnerId/payout-destinations')
  @RequireConsoleAccess(platformDestination)
  async configureChannelDestination(@Param('channelPartnerId') channelPartnerId: unknown, @Body() body: unknown, @Req() request: ConsoleRequest) {
    const value = parse(destinationSchema, body, 'INVALID_PARTNER_PAYOUT_DESTINATION_REQUEST');
    return this.partnerSettlementService.configurePayoutDestination({
      ...value, owner: { ownerType: 'channel_partner', channelPartnerId: parse(identifierSchema, channelPartnerId, 'INVALID_CHANNEL_PARTNER_ID') },
    }, context(request));
  }

  @Post('partner-withdrawals/:applicationId/approve')
  @RequireConsoleAccess(platformApprove)
  async approve(@Param('applicationId') applicationId: unknown, @Req() request: ConsoleRequest) {
    return this.partnerSettlementService.approveWithdrawal(parse(applicationSchema, applicationId, 'INVALID_PARTNER_WITHDRAWAL_ID'), context(request));
  }

  @Post('partner-withdrawals/:applicationId/cancel')
  @RequireConsoleAccess(platformCancel)
  async cancel(@Param('applicationId') applicationId: unknown, @Body() body: unknown, @Req() request: ConsoleRequest) {
    return this.partnerSettlementService.cancelWithdrawal(
      parse(applicationSchema, applicationId, 'INVALID_PARTNER_WITHDRAWAL_ID'),
      parse(z.object({ reason: reasonSchema }).strict(), body, 'INVALID_PARTNER_WITHDRAWAL_CANCELLATION_REQUEST').reason,
      context(request),
    );
  }

  @Post('partner-withdrawals/:applicationId/reject')
  @RequireConsoleAccess(platformReject)
  async reject(@Param('applicationId') applicationId: unknown, @Body() body: unknown, @Req() request: ConsoleRequest) {
    return this.partnerSettlementService.rejectWithdrawal(
      parse(applicationSchema, applicationId, 'INVALID_PARTNER_WITHDRAWAL_ID'),
      parse(rejectionSchema, body, 'INVALID_PARTNER_WITHDRAWAL_REJECTION_REQUEST'), context(request),
    );
  }

  @Post('partner-withdrawals/:applicationId/confirm-transfer')
  @RequireConsoleAccess(platformConfirm)
  async confirmTransfer(@Param('applicationId') applicationId: unknown, @Req() request: ConsoleRequest) {
    return this.partnerSettlementService.confirmManualTransfer(parse(applicationSchema, applicationId, 'INVALID_PARTNER_WITHDRAWAL_ID'), context(request));
  }
}
