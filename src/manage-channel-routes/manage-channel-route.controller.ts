import { BadRequestException, Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';

import { ConsoleAuthGuard, ConsoleRequest } from '../console-access/console-auth.guard';
import { RequireConsoleAccess } from '../console-access/console-permission.decorator';
import { ConsolePermissionGuard } from '../console-access/console-permission.guard';
import { ChannelRouteManagementContext, ManageChannelRouteService } from './manage-channel-route.service';

const identifierSchema = z.string().uuid();
const merchantIdentifierSchema = z.string().regex(/^1\d{4,5}$/);
const reasonSchema = z.string().trim().min(5).max(500);
const routeDraftSchema = z.object({
  merchantId: merchantIdentifierSchema.optional(),
  supplierConnectionVersionId: identifierSchema.optional(),
  channelAccountVersionId: identifierSchema.optional(),
  priority: z.number().int().min(0).max(10_000),
  weight: z.number().int().min(1).max(10_000),
  reason: reasonSchema,
}).refine(
  (input) => Number(input.supplierConnectionVersionId !== undefined) + Number(input.channelAccountVersionId !== undefined) === 1,
  { message: 'Exactly one route source is required: supplierConnectionVersionId or channelAccountVersionId.' },
);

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

function requestContext(request: ConsoleRequest): ChannelRouteManagementContext {
  return {
    requestId: request.id,
    sourceIp: request.ip,
    principal: request.consolePrincipal!,
  };
}

const platformChannelRead = { permissionCodes: ['channel:read'], subjectTypes: ['platform'] as const };
const platformChannelConfigure = {
  permissionCodes: ['channel:configure'],
  subjectTypes: ['platform'] as const,
};

@Controller('manage/products')
@UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
export class ManageChannelRouteController {
  constructor(private readonly manageChannelRouteService: ManageChannelRouteService) {}

  @Get(':productId/channel-routes')
  @RequireConsoleAccess(platformChannelRead)
  async listRoutes(@Param('productId') productId: unknown, @Query('merchantId') merchantId: unknown) {
    const parsedProductId = parseOrThrow(identifierSchema, productId, 'INVALID_PRODUCT_ID');
    const parsedMerchantId = merchantId === undefined
      ? undefined
      : parseOrThrow(merchantIdentifierSchema, merchantId, 'INVALID_MERCHANT_ID');
    return { items: await this.manageChannelRouteService.listRoutes(parsedProductId, parsedMerchantId) };
  }

  @Post(':productId/channel-routes')
  @RequireConsoleAccess(platformChannelConfigure)
  async createRouteVersion(
    @Param('productId') productId: unknown,
    @Body() body: unknown,
    @Req() request: ConsoleRequest,
  ) {
    const parsedProductId = parseOrThrow(identifierSchema, productId, 'INVALID_PRODUCT_ID');
    const input = parseOrThrow(routeDraftSchema, body, 'INVALID_PRODUCT_CHANNEL_ROUTE_REQUEST');
    return this.manageChannelRouteService.createRouteVersion({ ...input, productId: parsedProductId }, requestContext(request));
  }

  @Post(':productId/channel-routes/:routeVersionId/activate')
  @RequireConsoleAccess(platformChannelConfigure)
  async activateLegacyRouteVersion(
    @Param('productId') productId: unknown,
    @Param('routeVersionId') routeVersionId: unknown,
    @Body() body: unknown,
    @Req() request: ConsoleRequest,
  ) {
    const parsedProductId = parseOrThrow(identifierSchema, productId, 'INVALID_PRODUCT_ID');
    const parsedRouteVersionId = parseOrThrow(identifierSchema, routeVersionId, 'INVALID_PRODUCT_CHANNEL_ROUTE_VERSION_ID');
    const input = parseOrThrow(z.object({ reason: reasonSchema }), body, 'INVALID_PRODUCT_CHANNEL_ROUTE_ACTIVATION_REQUEST');
    return this.manageChannelRouteService.activateLegacyRouteVersion(
      parsedProductId,
      parsedRouteVersionId,
      input.reason,
      requestContext(request),
    );
  }
}
