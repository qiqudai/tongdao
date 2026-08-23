import { BadRequestException, Body, Controller, Get, Post, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';

import { ConsoleAuthGuard, ConsoleRequest } from '../console-access/console-auth.guard';
import { RequireConsoleAccess } from '../console-access/console-permission.decorator';
import { ConsolePermissionGuard } from '../console-access/console-permission.guard';
import { ManageAgentStatus } from './manage-agent-catalog.repository';
import { ManageAgentCatalogService } from './manage-agent-catalog.service';

const loginNameSchema = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{2,95}$/);
const onboardingSchema = z.object({
  displayName: z.string().trim().min(1).max(160),
  loginName: loginNameSchema,
  password: z.string().min(12).max(256),
}).strict();
const listSchema = z.object({
  afterAgentNo: z.string().trim().min(1).max(64).optional(),
  agentNo: z.string().trim().min(1).max(64).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  status: z.enum(['active', 'archived', 'suspended']).optional(),
}).strict();
const platformAgentRead = { permissionCodes: ['agent:read'], subjectTypes: ['platform'] as const };
const platformAgentWrite = {
  permissionCodes: ['agent:write'],
  subjectTypes: ['platform'] as const,
};

function parseOrThrow<T>(schema: z.ZodType<T>, value: unknown, code: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new BadRequestException({
      code,
      issues: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
    });
  }
  return parsed.data;
}

@Controller('manage/agents')
@UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
export class ManageAgentCatalogController {
  constructor(private readonly manageAgentCatalogService: ManageAgentCatalogService) {}

  @Get()
  @RequireConsoleAccess(platformAgentRead)
  async list(@Query() query: unknown) {
    const input = parseOrThrow(listSchema, query, 'INVALID_MANAGE_AGENT_LIST_REQUEST');
    const items = await this.manageAgentCatalogService.list({
      ...input,
      limit: input.limit + 1,
      status: input.status as ManageAgentStatus | undefined,
    });
    const visibleItems = items.slice(0, input.limit);
    return {
      items: visibleItems,
      nextAfterAgentNo: items.length > input.limit ? visibleItems.at(-1)?.agentNo ?? null : null,
    };
  }

  @Post()
  @RequireConsoleAccess(platformAgentWrite)
  async onboard(@Body() body: unknown, @Req() request: ConsoleRequest) {
    return this.manageAgentCatalogService.onboard(
      request.consolePrincipal!,
      parseOrThrow(onboardingSchema, body, 'INVALID_MANAGE_AGENT_ONBOARDING_REQUEST'),
      { requestId: request.id, sourceIp: request.ip },
    );
  }
}
