import { BadRequestException, Body, Controller, Get, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';

import { ConsoleAuthGuard, ConsoleRequest } from '../console-access/console-auth.guard';
import { RequireConsoleAccess } from '../console-access/console-permission.decorator';
import { ConsolePermissionGuard } from '../console-access/console-permission.guard';
import { AgentSettlementRequestContext, AgentSettlementService } from './agent-settlement.service';

const businessDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const listSchema = z.object({
  agentNo: z.string().trim().min(1).max(64).optional(),
  businessDate: businessDateSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  state: z.enum(['pending_confirmation', 'confirmed']).optional(),
}).strict();
const policySchema = z.object({
  minimumSettlementFen: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
}).strict();

function context(request: ConsoleRequest): AgentSettlementRequestContext {
  return { requestId: request.id, sourceIp: request.ip, principal: request.consolePrincipal! };
}

function parseOrThrow<T>(schema: z.ZodType<T>, value: unknown, code: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new BadRequestException({
    code,
    issues: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
  });
  return parsed.data;
}

const platformRead = { permissionCodes: ['agent:settlement:read'], subjectTypes: ['platform'] as const };
const platformConfigure = {
  permissionCodes: ['agent:settlement:configure'], subjectTypes: ['platform'] as const,
};
const platformRun = {
  permissionCodes: ['agent:settlement:run'], subjectTypes: ['platform'] as const,
};
const platformConfirm = {
  permissionCodes: ['agent:settlement:confirm'], subjectTypes: ['platform'] as const,
};

@Controller('manage/agent-settlements')
@UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
export class ManageAgentSettlementController {
  constructor(private readonly agentSettlementService: AgentSettlementService) {}

  @Get('policy')
  @RequireConsoleAccess(platformRead)
  policy() {
    return this.agentSettlementService.policy();
  }

  @Put('policy')
  @RequireConsoleAccess(platformConfigure)
  updatePolicy(@Body() body: unknown, @Req() request: ConsoleRequest) {
    const input = parseOrThrow(policySchema, body, 'INVALID_AGENT_SETTLEMENT_POLICY_REQUEST');
    return this.agentSettlementService.updatePolicy(input.minimumSettlementFen, context(request));
  }

  @Get()
  @RequireConsoleAccess(platformRead)
  async list(@Query() query: unknown) {
    return { items: await this.agentSettlementService.listForPlatform(parseOrThrow(listSchema, query, 'INVALID_AGENT_SETTLEMENT_LIST_REQUEST')) };
  }

  @Post('run-due')
  @RequireConsoleAccess(platformRun)
  runDue(@Req() request: ConsoleRequest) {
    return this.agentSettlementService.generateDueSettlements(new Date(), context(request));
  }

  @Post(':settlementId/confirm')
  @RequireConsoleAccess(platformConfirm)
  confirm(@Param('settlementId') settlementId: unknown, @Req() request: ConsoleRequest) {
    return this.agentSettlementService.confirm(
      parseOrThrow(z.string().uuid(), settlementId, 'INVALID_AGENT_DAILY_SETTLEMENT_ID'),
      context(request),
    );
  }
}
