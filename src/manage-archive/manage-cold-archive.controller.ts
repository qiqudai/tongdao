import { BadRequestException, Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';

import { ConsoleAuthGuard, ConsoleRequest } from '../console-access/console-auth.guard';
import { RequireConsoleAccess } from '../console-access/console-permission.decorator';
import { ConsolePermissionGuard } from '../console-access/console-permission.guard';
import { ManageColdArchiveService } from './manage-cold-archive.service';

const archiveReadAccess = {
  permissionCodes: ['archive:cold:read'],
  subjectTypes: ['platform'] as const,
  requireRecentMfa: true,
};

function isValidUtcDay(value: string): boolean {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

const listQuerySchema = z.object({
  afterCreatedAt: z.string().datetime({ offset: true }).optional(),
  afterOrderId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  merchantId: z.string().regex(/^1\d{4,5}$/).optional(),
  merchantOrderNo: z.string().trim().min(1).max(64).optional(),
  orderStatus: z.string().trim().min(1).max(24).optional(),
  sourceDayUtc: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isValidUtcDay, {
    message: 'sourceDayUtc must be a real UTC calendar day.',
  }).optional(),
}).strict().refine((value) => Boolean(value.afterCreatedAt) === Boolean(value.afterOrderId), {
  message: 'afterCreatedAt and afterOrderId must be supplied together.',
  path: ['afterOrderId'],
});

@Controller('manage/cold-orders')
@UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
@RequireConsoleAccess(archiveReadAccess)
export class ManageColdArchiveController {
  constructor(private readonly manageColdArchiveService: ManageColdArchiveService) {}

  @Get()
  async list(@Query() query: unknown, @Req() request: ConsoleRequest) {
    const parsed = listQuerySchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException({
      code: 'INVALID_COLD_ORDER_LIST_REQUEST',
      issues: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
    });
    const fetched = await this.manageColdArchiveService.listOrders({
      ...parsed.data,
      afterCreatedAt: parsed.data.afterCreatedAt ? new Date(parsed.data.afterCreatedAt) : undefined,
      limit: parsed.data.limit + 1,
      actorUserId: request.consolePrincipal!.userId,
      requestId: request.id,
      sourceIp: request.ip,
    });
    const items = fetched.slice(0, parsed.data.limit);
    const last = items.at(-1);
    return {
      items,
      nextCursor: fetched.length > parsed.data.limit && last
        ? { createdAt: last.createdAt, orderId: last.id }
        : null,
    };
  }

  @Get(':orderId')
  async read(@Param('orderId') orderId: unknown, @Req() request: ConsoleRequest) {
    const parsedOrderId = z.string().uuid().safeParse(orderId);
    if (!parsedOrderId.success) throw new BadRequestException({ code: 'INVALID_COLD_ORDER_ID' });
    return this.manageColdArchiveService.readOrder({
      actorUserId: request.consolePrincipal!.userId,
      orderId: parsedOrderId.data,
      requestId: request.id,
      sourceIp: request.ip,
    });
  }
}
