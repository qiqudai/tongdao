import { BadRequestException, Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';

import { ConsoleAuthGuard, ConsoleRequest } from '../console-access/console-auth.guard';
import { RequireConsoleAccess } from '../console-access/console-permission.decorator';
import { ConsolePermissionGuard } from '../console-access/console-permission.guard';
import { ChannelManagementContext, ManageChannelService } from './manage-channel.service';

const identifierSchema = z.string().uuid();
const codeSchema = z.string().trim().regex(/^[a-z][a-z0-9_.-]{0,63}$/);
const reasonSchema = z.string().trim().min(5).max(500);
const vaultReferenceSchema = z.string().trim().regex(
  /^vault:\/\/[a-zA-Z0-9][a-zA-Z0-9._/-]{2,240}$/,
  'Credential references must use a vault:// reference without query strings or fragments.',
);

const createChannelPartnerSchema = z.object({
  displayName: z.string().trim().min(1).max(160),
  reason: reasonSchema,
}).strict();

const accountVersionCommonSchema = z.object({
  supplierConnectionVersionId: identifierSchema,
  credentialRef: vaultReferenceSchema,
  costRateBps: z.number().int().min(0).max(10_000),
  costFixedFeeFen: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  merchantOperatingRateBps: z.number().int().min(0).max(10_000),
  merchantOperatingFixedFeeFen: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  agentOperatingRateBps: z.number().int().min(0).max(10_000).default(0),
  agentOperatingFixedFeeFen: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0),
  reason: reasonSchema,
}).strict();

const fixedAccountVersionSchema = accountVersionCommonSchema.extend({
  amountRuleType: z.literal('fixed'),
  fixedAmountsFen: z.array(z.number().int().min(1).max(Number.MAX_SAFE_INTEGER)).min(1).max(200)
    .refine((amounts) => new Set(amounts).size === amounts.length, 'Fixed amounts must be unique.'),
});

const rangeAccountVersionSchema = accountVersionCommonSchema.extend({
  amountRuleType: z.literal('range'),
  minAmountFen: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  maxAmountFen: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
}).refine((value) => value.maxAmountFen >= value.minAmountFen, {
  path: ['maxAmountFen'],
  message: 'maxAmountFen must be greater than or equal to minAmountFen.',
});

const accountVersionSchema = z.union([fixedAccountVersionSchema, rangeAccountVersionSchema]);

const createChannelSchema = z.union([
  fixedAccountVersionSchema.extend({
    supplierId: identifierSchema,
    channelPartnerId: z.coerce.number().int().positive().transform(String),
    channelCode: codeSchema,
    displayName: z.string().trim().min(1).max(160),
    externalChannelCode: codeSchema,
  }),
  rangeAccountVersionSchema.extend({
    supplierId: identifierSchema,
    channelPartnerId: z.coerce.number().int().positive().transform(String),
    channelCode: codeSchema,
    displayName: z.string().trim().min(1).max(160),
    externalChannelCode: codeSchema,
  }),
]);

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

function requestContext(request: ConsoleRequest): ChannelManagementContext {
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

@Controller('manage/channels')
@UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
export class ManageChannelController {
  constructor(private readonly manageChannelService: ManageChannelService) {}

  @Get()
  @RequireConsoleAccess(platformChannelRead)
  async listChannels() {
    return { items: await this.manageChannelService.listChannels() };
  }

  @Get('/partners')
  @RequireConsoleAccess(platformChannelRead)
  async listChannelPartners() {
    return { items: await this.manageChannelService.listChannelPartners() };
  }

  @Post('/partners')
  @RequireConsoleAccess(platformChannelConfigure)
  async createChannelPartner(@Body() body: unknown, @Req() request: ConsoleRequest) {
    const input = parseOrThrow(createChannelPartnerSchema, body, 'INVALID_CREATE_CHANNEL_PARTNER_REQUEST');
    return this.manageChannelService.createChannelPartner(input, requestContext(request));
  }

  @Post()
  @RequireConsoleAccess(platformChannelConfigure)
  async createChannel(@Body() body: unknown, @Req() request: ConsoleRequest) {
    const input = parseOrThrow(createChannelSchema, body, 'INVALID_CREATE_CHANNEL_REQUEST');
    return this.manageChannelService.createChannel({
      ...input,
      fixedAmountsFen: input.amountRuleType === 'fixed' ? input.fixedAmountsFen : [],
    }, requestContext(request));
  }

  @Get(':channelId/rate-versions')
  @RequireConsoleAccess(platformChannelRead)
  async listChannelRateVersions(@Param('channelId') channelId: unknown) {
    const parsedChannelId = parseOrThrow(identifierSchema, channelId, 'INVALID_CHANNEL_ID');
    return { items: await this.manageChannelService.listChannelRateVersions(parsedChannelId) };
  }

  @Post(':channelId/rate-versions')
  @RequireConsoleAccess(platformChannelConfigure)
  async createChannelRateVersion(
    @Param('channelId') channelId: unknown,
    @Body() body: unknown,
    @Req() request: ConsoleRequest,
  ) {
    const parsedChannelId = parseOrThrow(identifierSchema, channelId, 'INVALID_CHANNEL_ID');
    const input = parseOrThrow(accountVersionSchema, body, 'INVALID_CHANNEL_ACCOUNT_VERSION_REQUEST');
    return this.manageChannelService.createChannelRateVersion(parsedChannelId, {
      ...input,
      fixedAmountsFen: input.amountRuleType === 'fixed' ? input.fixedAmountsFen : [],
    }, requestContext(request));
  }
}
