import { BadRequestException, Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';

import { ConsoleAuthGuard, ConsoleRequest } from '../console-access/console-auth.guard';
import { RequireConsoleAccess } from '../console-access/console-permission.decorator';
import { ConsolePermissionGuard } from '../console-access/console-permission.guard';
import { ManageProductStatus } from './manage-product.repository';
import { ManageProductService, ManagementRequestContext } from './manage-product.service';

const productCodeSchema = z.string().trim().regex(/^[a-z][a-z0-9_.-]{0,63}$/);
const identifierSchema = z.string().uuid();
const merchantIdentifierSchema = z.coerce.number().int().min(10_000).max(199_999).transform(String);
const reasonSchema = z.string().trim().min(5).max(500);

const createProductSchema = z.object({
  productCode: productCodeSchema,
  displayName: z.string().trim().min(1).max(160),
  paymentMethod: z.string().trim().regex(/^[a-z][a-z0-9_.-]{0,63}$/),
  reason: reasonSchema,
});

const enableMerchantProductSchema = z.object({
  merchantId: merchantIdentifierSchema,
  productCode: productCodeSchema,
  minAmountFen: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  maxAmountFen: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional(),
  reason: reasonSchema,
}).refine((value) => value.maxAmountFen === undefined || value.maxAmountFen >= value.minAmountFen, {
  message: 'maxAmountFen must be greater than or equal to minAmountFen.',
  path: ['maxAmountFen'],
});

const createPricingVersionSchema = z.object({
  merchantRateBps: z.number().int().min(0).max(10_000),
  merchantFixedFeeFen: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  roundingMode: z.enum(['floor', 'half_up', 'ceiling']),
  reason: reasonSchema,
});

const productStatusSchema = z.enum(['active', 'suspended', 'archived']);
const versionSchema = z.coerce.number().int().positive();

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

function requestContext(request: ConsoleRequest): ManagementRequestContext {
  return {
    requestId: request.id,
    sourceIp: request.ip,
    principal: request.consolePrincipal!,
  };
}

const platformProductRead = { permissionCodes: ['product:read'], subjectTypes: ['platform'] as const };
const platformProductConfigure = {
  permissionCodes: ['product:configure'],
  subjectTypes: ['platform'] as const,
};

@Controller('manage')
@UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
export class ManageProductController {
  constructor(private readonly manageProductService: ManageProductService) {}

  @Get('products')
  @RequireConsoleAccess(platformProductRead)
  async listProducts(@Query('status') status: unknown) {
    const parsedStatus = status === undefined ? undefined : parseOrThrow(productStatusSchema, status, 'INVALID_PRODUCT_LIST_REQUEST');
    return { items: await this.manageProductService.listProducts(parsedStatus as ManageProductStatus | undefined) };
  }

  @Post('products')
  @RequireConsoleAccess(platformProductConfigure)
  async createProduct(@Body() body: unknown, @Req() request: ConsoleRequest) {
    const input = parseOrThrow(createProductSchema, body, 'INVALID_CREATE_PRODUCT_REQUEST');
    return this.manageProductService.createProduct(input, requestContext(request));
  }

  @Post('merchant-products')
  @RequireConsoleAccess(platformProductConfigure)
  async enableMerchantProduct(@Body() body: unknown, @Req() request: ConsoleRequest) {
    const input = parseOrThrow(enableMerchantProductSchema, body, 'INVALID_ENABLE_MERCHANT_PRODUCT_REQUEST');
    return this.manageProductService.enableMerchantProduct(input, requestContext(request));
  }

  @Post('merchant-products/:merchantProductId/pricing-versions')
  @RequireConsoleAccess(platformProductConfigure)
  async createPricingVersion(
    @Param('merchantProductId') merchantProductId: unknown,
    @Body() body: unknown,
    @Req() request: ConsoleRequest,
  ) {
    const parsedMerchantProductId = parseOrThrow(identifierSchema, merchantProductId, 'INVALID_MERCHANT_PRODUCT_ID');
    const input = parseOrThrow(createPricingVersionSchema, body, 'INVALID_PRICING_VERSION_REQUEST');
    return this.manageProductService.createPricingVersion({ ...input, merchantProductId: parsedMerchantProductId }, requestContext(request));
  }

  @Post('merchant-products/:merchantProductId/pricing-versions/:version/activate')
  @RequireConsoleAccess(platformProductConfigure)
  async activateLegacyPricingDraft(
    @Param('merchantProductId') merchantProductId: unknown,
    @Param('version') version: unknown,
    @Body() body: unknown,
    @Req() request: ConsoleRequest,
  ) {
    const parsedMerchantProductId = parseOrThrow(identifierSchema, merchantProductId, 'INVALID_MERCHANT_PRODUCT_ID');
    const parsedVersion = parseOrThrow(versionSchema, version, 'INVALID_PRICING_VERSION');
    const input = parseOrThrow(z.object({ reason: reasonSchema }), body, 'INVALID_PRICING_ACTIVATION_REQUEST');
    return this.manageProductService.activateLegacyPricingDraft(
      parsedMerchantProductId,
      parsedVersion,
      input.reason,
      requestContext(request),
    );
  }
}
