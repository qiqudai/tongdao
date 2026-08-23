import { BadRequestException, Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';

import { ConsoleAuthGuard, ConsoleRequest } from '../console-access/console-auth.guard';
import { RequireConsoleAccess } from '../console-access/console-permission.decorator';
import { ConsolePermissionGuard } from '../console-access/console-permission.guard';
import { ManageAuditService } from './manage-audit.service';

const listSchema = z.object({
  action: z.string().trim().min(1).max(128).optional(),
  afterSequence: z.string().regex(/^\d+$/).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  merchantNo: z.string().trim().min(1).max(64).optional(),
  resourceType: z.string().trim().min(1).max(96).optional(),
}).strict();

const platformAuditRead = {
  permissionCodes: ['audit:read'],
  subjectTypes: ['platform'] as const,
  requireRecentMfa: true,
};

@Controller('manage/audit-events')
@UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
@RequireConsoleAccess(platformAuditRead)
export class ManageAuditController {
  constructor(private readonly manageAuditService: ManageAuditService) {}

  @Get()
  async list(@Query() query: unknown, @Req() request: ConsoleRequest) {
    const parsed = listSchema.safeParse(query);
    if (!parsed.success) {
      throw new BadRequestException({
        code: 'INVALID_MANAGE_AUDIT_EVENT_LIST_REQUEST',
        issues: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
      });
    }
    const rows = await this.manageAuditService.list({
      ...parsed.data,
      actorUserId: request.consolePrincipal!.userId,
      limit: parsed.data.limit + 1,
      requestId: request.id,
      sourceIp: request.ip,
    });
    const items = rows.slice(0, parsed.data.limit);
    return {
      items,
      nextAfterSequence: rows.length > parsed.data.limit ? items.at(-1)?.auditSequence ?? null : null,
    };
  }
}
