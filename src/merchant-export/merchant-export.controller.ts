import { BadRequestException, Body, Controller, Get, Headers, HttpCode, Param, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';

import { ConsoleAuthGuard, ConsoleRequest } from '../console-access/console-auth.guard';
import { RequireConsoleAccess } from '../console-access/console-permission.decorator';
import { ConsolePermissionGuard } from '../console-access/console-permission.guard';
import { MerchantExportFilters, MerchantExportService, MerchantExportType } from './merchant-export.service';

const orderStatus = z.enum(['created', 'routing', 'awaiting_payment', 'unknown', 'paid', 'failed', 'expired', 'closed']);
const notificationState = z.enum(['pending', 'inflight', 'delivered', 'failed', 'stopped']);
const orderSource = z.enum(['api', 'manual_test', 'test']);
const repairStatus = z.enum(['none', 'requested', 'approved', 'rejected', 'applied']);
const orderStatuses = z.union([orderStatus, z.array(orderStatus).min(1).max(8)]).optional();
const booleanInput = z.union([z.boolean(), z.enum(['true', 'false']).transform((value) => value === 'true')]);
const orderFiltersSchema = z.object({
  appId: z.string().trim().min(1).max(96).optional(),
  channelCode: z.string().trim().min(1).max(64).optional(),
  createdFrom: z.string().datetime({ offset: true }).optional(),
  createdTo: z.string().datetime({ offset: true }).optional(),
  isCrossDayNotification: booleanInput.optional(),
  merchantOrderNo: z.string().trim().min(1).max(64).optional(),
  notificationStatus: notificationState.optional(),
  orderNo: z.string().trim().min(1).max(96).optional(),
  orderSource: orderSource.optional(),
  repairStatus: repairStatus.optional(),
  orderStatus: orderStatuses,
  paidFrom: z.string().datetime({ offset: true }).optional(),
  paidTo: z.string().datetime({ offset: true }).optional(),
  platformOrderId: z.string().uuid().optional(),
  productCode: z.string().trim().min(1).max(64).optional(),
}).strict()
  .refine((value) => Boolean(value.createdFrom) === Boolean(value.createdTo), {
    message: 'createdFrom and createdTo must be supplied together.', path: ['createdTo'],
  })
  .refine((value) => Boolean(value.paidFrom) === Boolean(value.paidTo), {
    message: 'paidFrom and paidTo must be supplied together.', path: ['paidTo'],
  });

const financeEntryType = z.enum([
  'collection_credit',
  'collection_refund_debit',
  'manual_credit',
  'manual_debit',
  'withdrawal_release_credit',
  'withdrawal_reserve_debit',
]);
const financeFiltersSchema = z.object({
  entryType: financeEntryType.optional(),
  occurredFrom: z.string().datetime({ offset: true }).optional(),
  occurredTo: z.string().datetime({ offset: true }).optional(),
  orderNo: z.string().trim().min(1).max(160).optional(),
}).strict().refine((value) => Boolean(value.occurredFrom) === Boolean(value.occurredTo), {
  message: 'occurredFrom and occurredTo must be supplied together.', path: ['occurredTo'],
});

const createExportSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('orders'), filters: orderFiltersSchema }).strict(),
  z.object({ type: z.literal('finance_entries'), filters: financeFiltersSchema }).strict(),
]);
const listSchema = z.object({ limit: z.coerce.number().int().min(1).max(100).default(30) }).strict();
const exportIdSchema = z.string().uuid();
const downloadTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{32,512}$/);

const merchantExportAccess = {
  permissionCodes: ['merchant:export:manage'],
  subjectTypes: ['merchant'] as const,
};
const liveRangeMs = 31 * 86_400_000;

function invalidRequest(code: string, issues: readonly { message: string; path: readonly PropertyKey[] }[]): never {
  throw new BadRequestException({
    code,
    issues: issues.map(({ path, message }) => ({ path: path.map(String).join('.'), message })),
  });
}

function ensureLiveRange(from: Date, to: Date, now: Date): void {
  if (to <= from || to > now || to.getTime() - from.getTime() > liveRangeMs) {
    throw new BadRequestException({ code: 'INVALID_MERCHANT_EXPORT_LIVE_TIME_RANGE' });
  }
  if (from.getTime() < now.getTime() - liveRangeMs) {
    throw new BadRequestException({ code: 'MERCHANT_EXPORT_ARCHIVE_RETRIEVAL_REQUIRED' });
  }
}

function normalizeOrderFilters(value: z.infer<typeof orderFiltersSchema>): MerchantExportFilters {
  const now = new Date();
  const createdFrom = value.createdFrom ? new Date(value.createdFrom) : value.paidFrom ? undefined : new Date(now.getTime() - 86_400_000);
  const createdTo = value.createdTo ? new Date(value.createdTo) : value.paidFrom ? undefined : now;
  const paidFrom = value.paidFrom ? new Date(value.paidFrom) : undefined;
  const paidTo = value.paidTo ? new Date(value.paidTo) : undefined;
  if (createdFrom && createdTo) ensureLiveRange(createdFrom, createdTo, now);
  if (paidFrom && paidTo) ensureLiveRange(paidFrom, paidTo, now);
  const inferredPlatformOrderId = value.orderNo && z.string().uuid().safeParse(value.orderNo).success ? value.orderNo : undefined;
  return {
    appId: value.appId ?? null,
    channelCode: value.channelCode ?? null,
    createdFrom: createdFrom?.toISOString() ?? null,
    createdTo: createdTo?.toISOString() ?? null,
    isCrossDayNotification: value.isCrossDayNotification ?? null,
    merchantOrderNo: value.merchantOrderNo ?? value.orderNo ?? null,
    notificationStatus: value.notificationStatus ?? null,
    orderSource: value.orderSource ?? null,
    repairStatus: value.repairStatus ?? null,
    orderStatuses: value.orderStatus === undefined ? null : Array.isArray(value.orderStatus) ? [...value.orderStatus] : [value.orderStatus],
    paidFrom: paidFrom?.toISOString() ?? null,
    paidTo: paidTo?.toISOString() ?? null,
    platformOrderId: value.platformOrderId ?? inferredPlatformOrderId ?? null,
    productCode: value.productCode ?? null,
  };
}

function normalizeFinanceFilters(value: z.infer<typeof financeFiltersSchema>): MerchantExportFilters {
  const now = new Date();
  const occurredFrom = value.occurredFrom ? new Date(value.occurredFrom) : new Date(now.getTime() - liveRangeMs);
  const occurredTo = value.occurredTo ? new Date(value.occurredTo) : now;
  ensureLiveRange(occurredFrom, occurredTo, now);
  const inferredPlatformOrderId = value.orderNo && z.string().uuid().safeParse(value.orderNo).success ? value.orderNo : undefined;
  return {
    entryType: value.entryType ?? null,
    occurredFrom: occurredFrom.toISOString(),
    occurredTo: occurredTo.toISOString(),
    orderNo: value.orderNo ?? null,
    platformOrderId: inferredPlatformOrderId ?? null,
  };
}

@Controller('merchant/exports')
@UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
@RequireConsoleAccess(merchantExportAccess)
export class MerchantExportController {
  constructor(private readonly merchantExportService: MerchantExportService) {}

  @Post()
  async create(@Body() body: unknown, @Req() request: ConsoleRequest) {
    const parsed = createExportSchema.safeParse(body);
    if (!parsed.success) return invalidRequest('INVALID_MERCHANT_EXPORT_CREATE_REQUEST', parsed.error.issues);
    const filters = parsed.data.type === 'orders'
      ? normalizeOrderFilters(parsed.data.filters)
      : normalizeFinanceFilters(parsed.data.filters);
    return this.merchantExportService.createForMerchant({
      filters,
      principal: request.consolePrincipal!,
      requestId: request.id,
      sourceIp: request.ip,
      type: parsed.data.type as MerchantExportType,
    });
  }

  @Get()
  async list(@Query() query: unknown, @Req() request: ConsoleRequest) {
    const parsed = listSchema.safeParse(query);
    if (!parsed.success) return invalidRequest('INVALID_MERCHANT_EXPORT_LIST_REQUEST', parsed.error.issues);
    return { items: await this.merchantExportService.listForMerchant(request.consolePrincipal!, parsed.data.limit) };
  }

  @Post(':exportId/cancel')
  async cancel(@Param('exportId') exportId: unknown, @Req() request: ConsoleRequest) {
    const parsed = exportIdSchema.safeParse(exportId);
    if (!parsed.success) throw new BadRequestException({ code: 'INVALID_MERCHANT_EXPORT_ID' });
    return this.merchantExportService.cancelForMerchant({
      exportId: parsed.data,
      principal: request.consolePrincipal!,
      requestId: request.id,
      sourceIp: request.ip,
    });
  }

  @Post(':exportId/download-token')
  async issueDownloadToken(@Param('exportId') exportId: unknown, @Req() request: ConsoleRequest) {
    const parsed = exportIdSchema.safeParse(exportId);
    if (!parsed.success) throw new BadRequestException({ code: 'INVALID_MERCHANT_EXPORT_ID' });
    return this.merchantExportService.issueDownloadToken({
      exportId: parsed.data,
      principal: request.consolePrincipal!,
      requestId: request.id,
      scope: 'merchant',
      sourceIp: request.ip,
    });
  }

  @Get(':exportId/download')
  @HttpCode(200)
  async download(
    @Headers('x-merchant-export-download-token') downloadToken: unknown,
    @Param('exportId') exportId: unknown,
    @Req() request: ConsoleRequest,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const parsedExportId = exportIdSchema.safeParse(exportId);
    if (!parsedExportId.success) throw new BadRequestException({ code: 'INVALID_MERCHANT_EXPORT_ID' });
    const parsedToken = downloadTokenSchema.safeParse(downloadToken);
    if (!parsedToken.success) throw new BadRequestException({ code: 'INVALID_MERCHANT_EXPORT_DOWNLOAD_TOKEN' });
    const file = await this.merchantExportService.download({
      exportId: parsedExportId.data,
      principal: request.consolePrincipal!,
      requestId: request.id,
      scope: 'merchant',
      sourceIp: request.ip,
      token: parsedToken.data,
    });
    reply
      .header('cache-control', 'no-store')
      .header('content-disposition', `attachment; filename="${file.filename}"`)
      .header('content-type', file.contentType)
      .send(file.content);
  }
}
