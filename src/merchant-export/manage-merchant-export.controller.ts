import { BadRequestException, Body, Controller, Get, Headers, HttpCode, Param, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';

import { ConsoleAuthGuard, ConsoleRequest } from '../console-access/console-auth.guard';
import { RequireConsoleAccess } from '../console-access/console-permission.decorator';
import { ConsolePermissionGuard } from '../console-access/console-permission.guard';
import { MerchantExportService } from './merchant-export.service';

const platformAuditAccess = {
  permissionCodes: ['audit:read'],
  requireRecentMfa: true,
  subjectTypes: ['platform'] as const,
};
const exportIdSchema = z.string().uuid();
const downloadTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{32,512}$/);
const listSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  merchantId: z.string().regex(/^[1-9]\d{0,9}$/).optional(),
}).strict();
const revokeSchema = z.object({ reason: z.string().trim().min(5).max(500) }).strict();

@Controller('manage/merchant-exports')
@UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
@RequireConsoleAccess(platformAuditAccess)
export class ManageMerchantExportController {
  constructor(private readonly merchantExportService: MerchantExportService) {}

  @Get()
  async list(@Query() query: unknown, @Req() request: ConsoleRequest) {
    const parsed = listSchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException({ code: 'INVALID_MANAGE_MERCHANT_EXPORT_LIST_REQUEST' });
    return { items: await this.merchantExportService.listForPlatform(request.consolePrincipal!, parsed.data) };
  }

  @Post(':exportId/revoke')
  async revoke(@Body() body: unknown, @Param('exportId') exportId: unknown, @Req() request: ConsoleRequest) {
    const parsedExportId = exportIdSchema.safeParse(exportId);
    const parsedBody = revokeSchema.safeParse(body);
    if (!parsedExportId.success || !parsedBody.success) {
      throw new BadRequestException({ code: 'INVALID_MANAGE_MERCHANT_EXPORT_REVOCATION_REQUEST' });
    }
    return this.merchantExportService.revokeForPlatform({
      exportId: parsedExportId.data,
      principal: request.consolePrincipal!,
      reason: parsedBody.data.reason,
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
      scope: 'platform',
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
    const parsedToken = downloadTokenSchema.safeParse(downloadToken);
    if (!parsedExportId.success || !parsedToken.success) {
      throw new BadRequestException({ code: 'INVALID_MERCHANT_EXPORT_DOWNLOAD_REQUEST' });
    }
    const file = await this.merchantExportService.download({
      exportId: parsedExportId.data,
      principal: request.consolePrincipal!,
      requestId: request.id,
      scope: 'platform',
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
