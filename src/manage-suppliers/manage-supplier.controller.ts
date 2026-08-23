import { BadRequestException, Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { isIP } from 'node:net';
import { z } from 'zod';

import { ConsoleAuthGuard, ConsoleRequest } from '../console-access/console-auth.guard';
import { RequireConsoleAccess } from '../console-access/console-permission.decorator';
import { ConsolePermissionGuard } from '../console-access/console-permission.guard';
import { isForbiddenNetworkAddress } from '../core/network-address';
import { ManageSupplierService, SupplierManagementContext } from './manage-supplier.service';

const identifierSchema = z.string().uuid();
const supplierCodeSchema = z.string().trim().regex(/^[a-z][a-z0-9_.-]{0,63}$/);
const reasonSchema = z.string().trim().min(5).max(500);
const mappingFieldSchema = z.string().regex(/^[a-z][A-Za-z0-9_.-]{0,127}$/);
const sensitiveFieldName = /(^|[._-])(api[-_]?key|authorization|credential|key|password|secret|sign|signature|token)([._-]|$)/i;

const httpsEndpointSchema = z.string().trim().min(1).max(2_048).superRefine((value, context) => {
  let endpoint: URL;
  try {
    endpoint = new URL(value);
  } catch {
    context.addIssue({ code: 'custom', message: 'Endpoint must be an absolute URL.' });
    return;
  }
  if (endpoint.protocol !== 'https:') {
    context.addIssue({ code: 'custom', message: 'Only HTTPS endpoints are allowed.' });
  }
  if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    context.addIssue({ code: 'custom', message: 'Endpoint must not contain credentials, query parameters, or fragments.' });
  }
  if (endpoint.port && endpoint.port !== '443') {
    context.addIssue({ code: 'custom', message: 'Endpoint must use the default HTTPS port.' });
  }
  if (isForbiddenNetworkAddress(endpoint.hostname)) {
    context.addIssue({ code: 'custom', message: 'Local, private, and link-local endpoint addresses are forbidden.' });
  }
});

const vaultReferenceSchema = z.string().trim().regex(
  /^vault:\/\/[a-zA-Z0-9][a-zA-Z0-9._/-]{2,240}$/,
  'Credential references must use a vault:// reference without query strings or fragments.',
);

const mappingEntrySchema = z.object({
  target: mappingFieldSchema,
  source: mappingFieldSchema,
}).strict().superRefine((value, context) => {
  if (sensitiveFieldName.test(value.target) || sensitiveFieldName.test(value.source)) {
    context.addIssue({
      code: 'custom',
      message: 'Mapping keys may not carry credentials, signatures, or secrets; use a Vault reference for credentials.',
    });
  }
});

const fieldMappingSchema = z.object({
  fields: z.array(mappingEntrySchema).min(1).max(128).superRefine((fields, context) => {
    const targets = new Set<string>();
    fields.forEach((field, index) => {
      if (targets.has(field.target)) {
        context.addIssue({ code: 'custom', path: [index, 'target'], message: 'Mapping targets must be unique.' });
      }
      targets.add(field.target);
    });
  }),
}).strict();

const callbackEventSchema = z.object({
  orderIdField: mappingFieldSchema,
  providerEventIdField: mappingFieldSchema,
  providerTransactionIdField: mappingFieldSchema,
  statusField: mappingFieldSchema,
  paidValues: z.array(z.string().trim().min(1).max(96)).min(1).max(32)
    .refine((values) => new Set(values).size === values.length, 'Paid values must be unique.'),
  amountFenField: mappingFieldSchema,
  currencyField: mappingFieldSchema,
  occurredAtField: mappingFieldSchema,
  duplicateHandling: z.literal('first_event_wins'),
}).strict();

const callbackAcknowledgementSchema = z.object({
  httpStatus: z.number().int().min(200).max(299),
  contentType: z.enum(['text/plain', 'application/json']),
  body: z.string().max(256),
}).strict().superRefine((value, context) => {
  if (value.httpStatus === 204 && value.body.length > 0) {
    context.addIssue({ code: 'custom', path: ['body'], message: 'A 204 acknowledgement must not contain a body.' });
  }
  if (value.httpStatus !== 204 && value.body.length === 0) {
    context.addIssue({ code: 'custom', path: ['body'], message: 'A non-204 acknowledgement must contain the supplier-required success body.' });
  }
});

const integrationProfileSchema = z.object({
  version: z.literal(4),
  order: z.object({ request: fieldMappingSchema, response: fieldMappingSchema }).strict(),
  query: z.object({ request: fieldMappingSchema, response: fieldMappingSchema }).strict(),
  callback: z.object({
    fields: fieldMappingSchema.shape.fields,
    event: callbackEventSchema,
    acknowledgement: callbackAcknowledgementSchema,
  }).strict(),
}).strict();

const callbackSourceIpSchema = z.string().trim().superRefine((value, context) => {
  if (value.includes('/') || isIP(value) === 0 || value === '0.0.0.0' || value === '::') {
    context.addIssue({ code: 'custom', message: 'Callback source IP must be one exact, routable host address; CIDRs and wildcard addresses are forbidden.' });
  }
});

const createSupplierSchema = z.object({
  supplierCode: supplierCodeSchema,
  displayName: z.string().trim().min(1).max(160),
  reason: reasonSchema,
});

const submitConnectionVersionSchema = z.object({
  credentialRef: vaultReferenceSchema,
  orderEndpoint: httpsEndpointSchema,
  queryEndpoint: httpsEndpointSchema,
  integrationProfile: integrationProfileSchema,
  callbackSourceIps: z.array(callbackSourceIpSchema).min(1).max(32).superRefine((values, context) => {
    const unique = new Set(values.map((value) => value.toLowerCase()));
    if (unique.size !== values.length) {
      context.addIssue({ code: 'custom', message: 'Callback source IP addresses must be unique.' });
    }
  }),
  reason: reasonSchema,
});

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

function requestContext(request: ConsoleRequest): SupplierManagementContext {
  return {
    requestId: request.id,
    sourceIp: request.ip,
    principal: request.consolePrincipal!,
  };
}

const platformSupplierRead = { permissionCodes: ['channel:read'], subjectTypes: ['platform'] as const };
const platformSupplierConfigure = {
  permissionCodes: ['channel:configure'],
  subjectTypes: ['platform'] as const,
};
const platformSupplierActivate = {
  permissionCodes: ['channel:activate'],
  subjectTypes: ['platform'] as const,
};

@Controller('manage/suppliers')
@UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
export class ManageSupplierController {
  constructor(private readonly manageSupplierService: ManageSupplierService) {}

  @Get()
  @RequireConsoleAccess(platformSupplierRead)
  async listSuppliers() {
    return { items: await this.manageSupplierService.listSuppliers() };
  }

  @Post()
  @RequireConsoleAccess(platformSupplierConfigure)
  async createSupplier(@Body() body: unknown, @Req() request: ConsoleRequest) {
    const input = parseOrThrow(createSupplierSchema, body, 'INVALID_CREATE_SUPPLIER_REQUEST');
    return this.manageSupplierService.createSupplier(input, requestContext(request));
  }

  @Get(':supplierId/connection-versions')
  @RequireConsoleAccess(platformSupplierRead)
  async listConnectionVersions(@Param('supplierId') supplierId: unknown) {
    const parsedSupplierId = parseOrThrow(identifierSchema, supplierId, 'INVALID_SUPPLIER_ID');
    return { items: await this.manageSupplierService.listConnectionVersions(parsedSupplierId) };
  }

  @Post(':supplierId/connection-versions')
  @RequireConsoleAccess(platformSupplierConfigure)
  async createConnectionVersion(
    @Param('supplierId') supplierId: unknown,
    @Body() body: unknown,
    @Req() request: ConsoleRequest,
  ) {
    const parsedSupplierId = parseOrThrow(identifierSchema, supplierId, 'INVALID_SUPPLIER_ID');
    const input = parseOrThrow(submitConnectionVersionSchema, body, 'INVALID_SUPPLIER_CONNECTION_REQUEST');
    return this.manageSupplierService.createConnectionVersion({
      ...input,
      supplierId: parsedSupplierId,
      integrationProfile: input.integrationProfile as Record<string, unknown>,
    }, requestContext(request));
  }

  @Post(':supplierId/connection-versions/:version/activate')
  @RequireConsoleAccess(platformSupplierActivate)
  async activateConnectionVersion(
    @Param('supplierId') supplierId: unknown,
    @Param('version') version: unknown,
    @Body() body: unknown,
    @Req() request: ConsoleRequest,
  ) {
    const parsedSupplierId = parseOrThrow(identifierSchema, supplierId, 'INVALID_SUPPLIER_ID');
    const parsedVersion = parseOrThrow(versionSchema, version, 'INVALID_SUPPLIER_CONNECTION_VERSION');
    const input = parseOrThrow(z.object({ reason: reasonSchema }), body, 'INVALID_SUPPLIER_CONNECTION_ACTIVATION_REQUEST');
    return this.manageSupplierService.activateConnectionVersion(parsedSupplierId, parsedVersion, input.reason, requestContext(request));
  }

  @Post(':supplierId/suspend')
  @RequireConsoleAccess(platformSupplierActivate)
  async suspendSupplier(
    @Param('supplierId') supplierId: unknown,
    @Body() body: unknown,
    @Req() request: ConsoleRequest,
  ) {
    const parsedSupplierId = parseOrThrow(identifierSchema, supplierId, 'INVALID_SUPPLIER_ID');
    const input = parseOrThrow(z.object({ reason: reasonSchema }), body, 'INVALID_SUPPLIER_SUSPEND_REQUEST');
    return this.manageSupplierService.suspendSupplier(parsedSupplierId, input.reason, requestContext(request));
  }
}
