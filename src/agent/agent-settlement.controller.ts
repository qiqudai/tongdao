import { BadRequestException, Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';

import { ConsoleAuthGuard, ConsoleRequest } from '../console-access/console-auth.guard';
import { RequireConsoleAccess } from '../console-access/console-permission.decorator';
import { ConsolePermissionGuard } from '../console-access/console-permission.guard';
import { AgentSettlementService } from './agent-settlement.service';

const listSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
}).strict();

const agentRead = { permissionCodes: ['agent:settlement:read'], subjectTypes: ['agent'] as const };

@Controller('agent/settlements')
@UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
export class AgentSettlementController {
  constructor(private readonly agentSettlementService: AgentSettlementService) {}

  @Get()
  @RequireConsoleAccess(agentRead)
  async list(@Query() query: unknown, @Req() request: ConsoleRequest) {
    const parsed = listSchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException({
      code: 'INVALID_AGENT_SETTLEMENT_LIST_REQUEST',
      issues: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
    });
    return { items: await this.agentSettlementService.listForAgent(request.consolePrincipal!, parsed.data.limit) };
  }
}
