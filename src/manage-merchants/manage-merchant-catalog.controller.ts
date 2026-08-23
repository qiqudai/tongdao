import { BadRequestException, Body, Controller, Get, Header, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';

import { ConsoleAuthGuard, ConsoleRequest } from '../console-access/console-auth.guard';
import { RequireConsoleAccess } from '../console-access/console-permission.decorator';
import { ConsolePermissionGuard } from '../console-access/console-permission.guard';
import {
  ManageMerchantApplicationStatus,
  ManageMerchantProductStatus,
  ManageMerchantStatus,
} from './manage-merchant-catalog.repository';
import { ManageMerchantCatalogService } from './manage-merchant-catalog.service';

const applicationIdentifierSchema = z.string().uuid();
const merchantIdentifierSchema = z.string().regex(/^1\d{4,5}$/);
const agentIdentifierSchema = z.string().regex(/^[1-9]\d{0,9}$/);
const listSchema = z.object({
  afterMerchantNo: merchantIdentifierSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  merchantNo: merchantIdentifierSchema.optional(),
  status: z.enum(['active', 'archived', 'pending', 'suspended']).optional(),
}).strict();
const applicationListSchema = z.object({
  afterAppId: z.string().trim().min(1).max(96).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  status: z.enum(['active', 'revoked', 'suspended']).optional(),
}).strict();
const productListSchema = z.object({
  afterProductCode: z.string().trim().min(1).max(64).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  status: z.enum(['active', 'archived', 'suspended']).optional(),
}).strict();
const merchantLoginNameSchema = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{2,95}$/);
const onboardingSchema = z.object({
  displayName: z.string().trim().min(1).max(160),
  loginName: merchantLoginNameSchema,
  password: z.string().min(12).max(256),
}).strict();
const updateSchema = z.object({
  agentId: agentIdentifierSchema.nullable().optional(),
  displayName: z.string().trim().min(1).max(160).optional(),
  payoutEnabled: z.boolean().optional(),
  status: z.enum(['active', 'suspended']).optional(),
}).strict().refine((input) => Object.values(input).some((value) => value !== undefined), {
  message: 'At least one update field is required.',
});
const platformMerchantRead = { permissionCodes: ['merchant:read'], subjectTypes: ['platform'] as const };
const platformMerchantOnboard = {
  permissionCodes: ['merchant:write'],
  subjectTypes: ['platform'] as const,
  requireRecentMfa: true,
};
const platformMerchantWrite = {
  permissionCodes: ['merchant:write'],
  subjectTypes: ['platform'] as const,
};
const platformMerchantCredentialRead = {
  permissionCodes: ['merchant:credential:read'],
  subjectTypes: ['platform'] as const,
  requireRecentMfa: true,
};
const platformMerchantCredentialRotate = {
  permissionCodes: ['merchant:credential:rotate'],
  subjectTypes: ['platform'] as const,
  requireRecentMfa: true,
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

@Controller('manage/merchants')
@UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
export class ManageMerchantCatalogController {
  constructor(private readonly manageMerchantCatalogService: ManageMerchantCatalogService) {}

  @Post()
  @RequireConsoleAccess(platformMerchantOnboard)
  async onboard(@Body() body: unknown, @Req() request: ConsoleRequest) {
    return this.manageMerchantCatalogService.onboard(
      request.consolePrincipal!,
      parseOrThrow(onboardingSchema, body, 'INVALID_MANAGE_MERCHANT_ONBOARDING_REQUEST'),
      { requestId: request.id, sourceIp: request.ip },
    );
  }

  @Post(':merchantId/apps/:applicationId/credentials/reveal')
  @Header('Cache-Control', 'no-store, private, max-age=0')
  @RequireConsoleAccess(platformMerchantCredentialRead)
  async revealCredentials(
    @Param('merchantId') merchantId: unknown,
    @Param('applicationId') applicationId: unknown,
    @Req() request: ConsoleRequest,
  ) {
    return this.manageMerchantCatalogService.revealApplicationCredentials(
      request.consolePrincipal!,
      {
        applicationId: parseOrThrow(applicationIdentifierSchema, applicationId, 'INVALID_MANAGE_MERCHANT_APPLICATION_ID'),
        merchantId: parseOrThrow(merchantIdentifierSchema, merchantId, 'INVALID_MANAGE_MERCHANT_ID'),
      },
      { requestId: request.id, sourceIp: request.ip },
    );
  }

  @Post(':merchantId/apps/:applicationId/credentials/rotate')
  @RequireConsoleAccess(platformMerchantCredentialRotate)
  async rotateCredentials(
    @Param('merchantId') merchantId: unknown,
    @Param('applicationId') applicationId: unknown,
    @Req() request: ConsoleRequest,
  ) {
    return this.manageMerchantCatalogService.rotateApplicationCredentials(
      request.consolePrincipal!,
      {
        applicationId: parseOrThrow(applicationIdentifierSchema, applicationId, 'INVALID_MANAGE_MERCHANT_APPLICATION_ID'),
        merchantId: parseOrThrow(merchantIdentifierSchema, merchantId, 'INVALID_MANAGE_MERCHANT_ID'),
      },
      { requestId: request.id, sourceIp: request.ip },
    );
  }

  @Get()
  @RequireConsoleAccess(platformMerchantRead)
  async list(@Query() query: unknown) {
    const input = parseOrThrow(listSchema, query, 'INVALID_MANAGE_MERCHANT_LIST_REQUEST');
    const items = await this.manageMerchantCatalogService.list({
      ...input,
      limit: input.limit + 1,
      status: input.status as ManageMerchantStatus | undefined,
    });
    const visibleItems = items.slice(0, input.limit);
    return {
      items: visibleItems,
      nextAfterMerchantNo: items.length > input.limit ? visibleItems.at(-1)?.merchantNo ?? null : null,
    };
  }

  @Get(':merchantId')
  @RequireConsoleAccess(platformMerchantRead)
  async detail(@Param('merchantId') merchantId: unknown) {
    return this.manageMerchantCatalogService.find(
      parseOrThrow(merchantIdentifierSchema, merchantId, 'INVALID_MANAGE_MERCHANT_ID'),
    );
  }

  @Patch(':merchantId')
  @RequireConsoleAccess(platformMerchantWrite)
  async update(@Param('merchantId') merchantId: unknown, @Body() body: unknown, @Req() request: ConsoleRequest) {
    return this.manageMerchantCatalogService.update(
      request.consolePrincipal!,
      {
        ...parseOrThrow(updateSchema, body, 'INVALID_MANAGE_MERCHANT_UPDATE_REQUEST'),
        merchantId: parseOrThrow(merchantIdentifierSchema, merchantId, 'INVALID_MANAGE_MERCHANT_ID'),
      },
      { requestId: request.id, sourceIp: request.ip },
    );
  }

  @Get(':merchantId/apps')
  @RequireConsoleAccess(platformMerchantRead)
  async listApplications(@Param('merchantId') merchantId: unknown, @Query() query: unknown) {
    const parsedMerchantId = parseOrThrow(merchantIdentifierSchema, merchantId, 'INVALID_MANAGE_MERCHANT_ID');
    const input = parseOrThrow(applicationListSchema, query, 'INVALID_MANAGE_MERCHANT_APPLICATION_LIST_REQUEST');
    const items = await this.manageMerchantCatalogService.listApplications({
      ...input,
      limit: input.limit + 1,
      merchantId: parsedMerchantId,
      status: input.status as ManageMerchantApplicationStatus | undefined,
    });
    const visibleItems = items.slice(0, input.limit);
    return {
      items: visibleItems,
      nextAfterAppId: items.length > input.limit ? visibleItems.at(-1)?.appId ?? null : null,
    };
  }

  @Get(':merchantId/products')
  @RequireConsoleAccess(platformMerchantRead)
  async listProducts(@Param('merchantId') merchantId: unknown, @Query() query: unknown) {
    const parsedMerchantId = parseOrThrow(merchantIdentifierSchema, merchantId, 'INVALID_MANAGE_MERCHANT_ID');
    const input = parseOrThrow(productListSchema, query, 'INVALID_MANAGE_MERCHANT_PRODUCT_LIST_REQUEST');
    const items = await this.manageMerchantCatalogService.listProducts({
      ...input,
      limit: input.limit + 1,
      merchantId: parsedMerchantId,
      status: input.status as ManageMerchantProductStatus | undefined,
    });
    const visibleItems = items.slice(0, input.limit);
    return {
      items: visibleItems,
      nextAfterProductCode: items.length > input.limit ? visibleItems.at(-1)?.productCode ?? null : null,
    };
  }
}
