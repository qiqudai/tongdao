import { BadRequestException, Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';

import { ConsoleAuthGuard, ConsoleRequest } from '../console-access/console-auth.guard';
import { RequireConsoleAccess } from '../console-access/console-permission.decorator';
import { ConsolePermissionGuard } from '../console-access/console-permission.guard';
import { MerchantProductCatalogService } from './merchant-product-catalog.service';

const listSchema = z.object({
  status: z.enum(['active', 'suspended', 'archived']).optional(),
  afterProductCode: z.string().trim().regex(/^[a-z][a-z0-9_.-]{0,63}$/).optional(),
  displayName: z.string().trim().min(1).max(96).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  page: z.coerce.number().int().min(1).max(1_000_000).optional(),
  pageSize: z.coerce.number().int().min(1).max(200).optional(),
  productCode: z.string().trim().regex(/^[a-z][a-z0-9_.-]{0,63}$/).optional(),
}).strict();
const paginatedListSchema = listSchema.refine((value) => value.page === undefined || value.afterProductCode === undefined, {
  message: 'page pagination cannot be combined with a cursor.',
  path: ['page'],
}).refine((value) => value.page !== undefined || value.pageSize === undefined, {
  message: 'pageSize requires page pagination.',
  path: ['pageSize'],
});

const merchantProductReadAccess = { permissionCodes: ['merchant:product:read'], subjectTypes: ['merchant'] as const };

@Controller('merchant/products')
@UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
@RequireConsoleAccess(merchantProductReadAccess)
export class MerchantProductCatalogController {
  constructor(private readonly merchantProductCatalogService: MerchantProductCatalogService) {}

  @Get()
  async list(@Query() query: unknown, @Req() request: ConsoleRequest) {
    const parsed = paginatedListSchema.safeParse(query);
    if (!parsed.success) {
      throw new BadRequestException({
        code: 'INVALID_MERCHANT_PRODUCT_LIST_REQUEST',
        issues: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
      });
    }

    const pageSize = parsed.data.pageSize ?? 10;
    const result = await this.merchantProductCatalogService.listForPrincipal(request.consolePrincipal!, {
      ...parsed.data,
      limit: parsed.data.page === undefined ? parsed.data.limit + 1 : pageSize,
      offset: parsed.data.page === undefined ? undefined : (parsed.data.page - 1) * pageSize,
    });
    if (parsed.data.page !== undefined) {
      return {
        items: result.items,
        nextAfterProductCode: null,
        pagination: { page: parsed.data.page, pageSize, total: result.total },
      };
    }
    const limit = parsed.data.limit;
    const visibleItems = result.items.slice(0, limit);
    return {
      items: visibleItems,
      nextAfterProductCode: result.items.length > limit ? visibleItems.at(-1)?.productCode ?? null : null,
    };
  }

  @Get('channel-rates')
  async listChannelRates(@Req() request: ConsoleRequest) {
    return {
      items: await this.merchantProductCatalogService.listChannelRatesForPrincipal(request.consolePrincipal!),
    };
  }
}
