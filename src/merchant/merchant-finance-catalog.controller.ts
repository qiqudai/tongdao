import { BadRequestException, Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';

import { ConsoleAuthGuard, ConsoleRequest } from '../console-access/console-auth.guard';
import { RequireConsoleAccess } from '../console-access/console-permission.decorator';
import { ConsolePermissionGuard } from '../console-access/console-permission.guard';
import { MerchantFinanceCatalogService } from './merchant-finance-catalog.service';

const entryType = z.enum([
  'collection_credit',
  'collection_refund_debit',
  'manual_credit',
  'manual_debit',
  'withdrawal_release_credit',
  'withdrawal_reserve_debit',
]);
const querySchema = z.object({
  entryType: entryType.optional(),
  occurredFrom: z.string().datetime({ offset: true }).optional(),
  occurredTo: z.string().datetime({ offset: true }).optional(),
  orderNo: z.string().trim().min(1).max(160).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
}).strict().refine((value) => Boolean(value.occurredFrom) === Boolean(value.occurredTo), {
  message: 'occurredFrom and occurredTo must be supplied together.',
  path: ['occurredTo'],
});

const merchantFinanceReadAccess = {
  permissionCodes: ['merchant:finance:read'],
  subjectTypes: ['merchant'] as const,
};

@Controller('merchant/finance/entries')
@UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
@RequireConsoleAccess(merchantFinanceReadAccess)
export class MerchantFinanceCatalogController {
  constructor(private readonly merchantFinanceCatalogService: MerchantFinanceCatalogService) {}

  @Get()
  async list(@Query() query: unknown, @Req() request: ConsoleRequest) {
    const parsed = querySchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException({
      code: 'INVALID_MERCHANT_FINANCE_ENTRY_LIST_REQUEST',
      issues: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
    });
    const snapshotAt = new Date();
    const occurredFrom = parsed.data.occurredFrom ? new Date(parsed.data.occurredFrom) : undefined;
    const occurredTo = parsed.data.occurredTo ? new Date(parsed.data.occurredTo) : undefined;
    if (occurredFrom && occurredTo && (occurredTo <= occurredFrom || occurredTo > snapshotAt)) {
      throw new BadRequestException({ code: 'INVALID_MERCHANT_FINANCE_ENTRY_TIME_RANGE' });
    }
    const inferredPlatformOrderId = parsed.data.orderNo && z.string().uuid().safeParse(parsed.data.orderNo).success
      ? parsed.data.orderNo
      : undefined;
    const result = await this.merchantFinanceCatalogService.listForPrincipal(request.consolePrincipal!, {
      entryType: parsed.data.entryType,
      limit: parsed.data.pageSize,
      occurredFrom,
      occurredTo,
      offset: (parsed.data.page - 1) * parsed.data.pageSize,
      orderNo: parsed.data.orderNo,
      platformOrderId: inferredPlatformOrderId,
      snapshotAt,
    });
    return {
      asOf: snapshotAt.toISOString(),
      dataScope: 'live' as const,
      items: result.items,
      pagination: { page: parsed.data.page, pageSize: parsed.data.pageSize, total: result.total },
      timeRange: {
        occurredFrom: occurredFrom?.toISOString() ?? null,
        occurredTo: occurredTo?.toISOString() ?? null,
      },
    };
  }
}
