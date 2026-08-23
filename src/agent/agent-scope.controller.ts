import { BadRequestException, Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';

import { ConsoleAuthGuard, ConsoleRequest } from '../console-access/console-auth.guard';
import { RequireConsoleAccess } from '../console-access/console-permission.decorator';
import { ConsolePermissionGuard } from '../console-access/console-permission.guard';
import { AgentOrderCatalogItem } from './agent-scope.repository';
import { AgentScopeService } from './agent-scope.service';

const agentStatus = z.enum(['active', 'suspended', 'archived']);
const merchantStatus = z.enum(['pending', 'active', 'suspended', 'archived']);
const subordinateListSchema = z.object({
  status: agentStatus.optional(),
  afterAgentNo: z.string().trim().min(1).max(64).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
}).strict();
const merchantListSchema = z.object({
  status: merchantStatus.optional(),
  afterMerchantNo: z.string().trim().min(1).max(64).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
}).strict();
const productVisibilityListSchema = z.object({
  merchantNo: z.string().trim().min(1).max(64).optional(),
  productCode: z.string().trim().min(1).max(64).optional(),
  afterMerchantNo: z.string().trim().min(1).max(64).optional(),
  afterProductCode: z.string().trim().min(1).max(64).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
}).strict().refine(
  (value) => Boolean(value.afterMerchantNo) === Boolean(value.afterProductCode),
  { message: 'afterMerchantNo and afterProductCode must be supplied together.', path: ['afterProductCode'] },
);
const orderStatus = z.enum(['created', 'routing', 'awaiting_payment', 'unknown', 'paid', 'failed', 'expired', 'closed']);
const orderListSchema = z.object({
  createdFrom: z.string().datetime({ offset: true }).optional(),
  createdTo: z.string().datetime({ offset: true }).optional(),
  orderStatus: orderStatus.optional(),
  merchantNo: z.string().trim().min(1).max(64).optional(),
  afterCursor: z.string().trim().min(24).max(1024).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
}).strict();
const collectionStatisticSchema = z.object({
  createdFrom: z.string().datetime({ offset: true }).optional(),
  createdTo: z.string().datetime({ offset: true }).optional(),
  merchantNo: z.string().trim().min(1).max(64).optional(),
  afterMerchantNo: z.string().trim().min(1).max(64).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
}).strict();

const agentSubordinateReadAccess = { permissionCodes: ['agent:subagent:read'], subjectTypes: ['agent'] as const };
const agentMerchantReadAccess = { permissionCodes: ['agent:merchant:read'], subjectTypes: ['agent'] as const };
const agentProductReadAccess = { permissionCodes: ['agent:product:read'], subjectTypes: ['agent'] as const };
const agentOrderReadAccess = { permissionCodes: ['agent:order:read'], subjectTypes: ['agent'] as const };
const agentStatisticsReadAccess = { permissionCodes: ['agent:statistics:read'], subjectTypes: ['agent'] as const };

interface AgentOrderCursor {
  createdAt: string;
  orderId: string;
}

function sessionCipherKey(sessionId: string): Buffer {
  return createHash('sha256').update(`agent-order-reference:${sessionId}`).digest();
}

function uuidBytes(orderId: string): Buffer {
  if (!z.string().uuid().safeParse(orderId).success) throw new Error('invalid UUID');
  return Buffer.from(orderId.replaceAll('-', ''), 'hex');
}

function uuidFromBytes(value: Buffer): string {
  if (value.length !== 16) throw new Error('invalid UUID bytes');
  const hex = value.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function encryptOrderReference(plaintext: Buffer, sessionId: string): string {
  const initializationVector = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', sessionCipherKey(sessionId), initializationVector);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([initializationVector, cipher.getAuthTag(), ciphertext]).toString('base64url');
}

function decryptOrderReference(value: string, sessionId: string): Buffer {
  try {
    const raw = Buffer.from(value, 'base64url');
    if (raw.length < 29) throw new Error('reference is too short');
    const decipher = createDecipheriv('aes-256-gcm', sessionCipherKey(sessionId), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]);
  } catch {
    throw new BadRequestException({ code: 'INVALID_AGENT_ORDER_REFERENCE' });
  }
}

function encodeOrderReference(orderId: string, sessionId: string): string {
  return encryptOrderReference(uuidBytes(orderId), sessionId);
}

function decodeOrderReference(value: string, sessionId: string): string {
  try {
    return uuidFromBytes(decryptOrderReference(value, sessionId));
  } catch (error) {
    if (error instanceof BadRequestException) throw error;
    throw new BadRequestException({ code: 'INVALID_AGENT_ORDER_REFERENCE' });
  }
}

function encodeOrderCursor(value: AgentOrderCursor, sessionId: string): string {
  const timestamp = Date.parse(value.createdAt);
  if (!Number.isSafeInteger(timestamp)) throw new Error('invalid order cursor time');
  const plaintext = Buffer.allocUnsafe(24);
  plaintext.writeBigInt64BE(BigInt(timestamp), 0);
  uuidBytes(value.orderId).copy(plaintext, 8);
  return encryptOrderReference(plaintext, sessionId);
}

function decodeOrderCursor(value: string, sessionId: string): AgentOrderCursor {
  try {
    const plaintext = decryptOrderReference(value, sessionId);
    if (plaintext.length !== 24) throw new Error('invalid cursor bytes');
    const createdAt = new Date(Number(plaintext.readBigInt64BE(0)));
    if (Number.isNaN(createdAt.valueOf())) throw new Error('invalid cursor timestamp');
    return { createdAt: createdAt.toISOString(), orderId: uuidFromBytes(plaintext.subarray(8)) };
  } catch (error) {
    if (error instanceof BadRequestException) throw error;
    throw new BadRequestException({ code: 'INVALID_AGENT_ORDER_REFERENCE' });
  }
}

function maskOrderIdentifier(value: string): string {
  return value.length <= 8 ? '****' : `${value.slice(0, 4)}****${value.slice(-4)}`;
}

function projectOrder(item: AgentOrderCatalogItem, sessionId: string) {
  return {
    orderReference: encodeOrderReference(item.orderId, sessionId),
    createdAt: item.createdAt,
    merchantNo: item.merchantNo,
    merchantDisplayName: item.merchantDisplayName,
    merchantOrderNo: maskOrderIdentifier(item.merchantOrderNo),
    platformOrderId: maskOrderIdentifier(item.orderId),
    productCode: item.productCode,
    // The agent sees its frozen entitlement, never the merchant's request amount.
    amountFen: item.agentOperatingFeeFen,
    feeFen: 0,
    incomeFen: item.agentOperatingFeeFen,
    balanceDeltaFen: item.agentOperatingFeeFen,
    agentOperatingRateBps: item.agentOperatingRateBps,
    currency: item.currency,
    orderStatus: item.orderStatus,
    notificationStatus: item.notificationStatus,
    reconciliationStatus: item.reconciliationStatus,
    storageTier: item.storageTier,
  };
}

@Controller('agent')
@UseGuards(ConsoleAuthGuard, ConsolePermissionGuard)
export class AgentScopeController {
  constructor(private readonly agentScopeService: AgentScopeService) {}

  @Get('subagents')
  @RequireConsoleAccess(agentSubordinateReadAccess)
  async listSubagents(@Query() query: unknown, @Req() request: ConsoleRequest) {
    const parsed = subordinateListSchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException({
      code: 'INVALID_AGENT_SUBORDINATE_LIST_REQUEST',
      issues: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
    });
    const items = await this.agentScopeService.listSubordinates(request.consolePrincipal!, {
      ...parsed.data,
      limit: parsed.data.limit + 1,
    });
    const visibleItems = items.slice(0, parsed.data.limit);
    const last = visibleItems.at(-1);
    return {
      items: visibleItems,
      nextAfterAgentNo: items.length > parsed.data.limit && last ? last.agentNo : null,
    };
  }

  @Get('merchants')
  @RequireConsoleAccess(agentMerchantReadAccess)
  async listMerchants(@Query() query: unknown, @Req() request: ConsoleRequest) {
    const parsed = merchantListSchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException({
      code: 'INVALID_AGENT_MERCHANT_LIST_REQUEST',
      issues: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
    });
    const items = await this.agentScopeService.listMerchants(request.consolePrincipal!, {
      ...parsed.data,
      limit: parsed.data.limit + 1,
    });
    const visibleItems = items.slice(0, parsed.data.limit);
    const last = visibleItems.at(-1);
    return {
      items: visibleItems,
      nextAfterMerchantNo: items.length > parsed.data.limit && last ? last.merchantNo : null,
    };
  }

  @Get('products')
  @RequireConsoleAccess(agentProductReadAccess)
  async listProductVisibility(@Query() query: unknown, @Req() request: ConsoleRequest) {
    const parsed = productVisibilityListSchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException({
      code: 'INVALID_AGENT_PRODUCT_VISIBILITY_LIST_REQUEST',
      issues: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
    });
    const items = await this.agentScopeService.listProductVisibility(request.consolePrincipal!, {
      ...parsed.data,
      limit: parsed.data.limit + 1,
    });
    const visibleItems = items.slice(0, parsed.data.limit);
    const last = visibleItems.at(-1);
    return {
      items: visibleItems,
      nextCursor: items.length > parsed.data.limit && last
        ? { merchantNo: last.merchantNo, productCode: last.productCode }
        : null,
    };
  }

  @Get('orders')
  @RequireConsoleAccess(agentOrderReadAccess)
  async listOrders(@Query() query: unknown, @Req() request: ConsoleRequest) {
    const parsed = orderListSchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException({
      code: 'INVALID_AGENT_ORDER_LIST_REQUEST',
      issues: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
    });
    const now = new Date();
    const createdTo = parsed.data.createdTo ? new Date(parsed.data.createdTo) : now;
    const createdFrom = parsed.data.createdFrom ? new Date(parsed.data.createdFrom) : new Date(now.getTime() - 86_400_000);
    if (createdTo <= createdFrom || createdTo.getTime() - createdFrom.getTime() > 31 * 86_400_000) {
      throw new BadRequestException({ code: 'INVALID_AGENT_ORDER_TIME_RANGE' });
    }
    const principal = request.consolePrincipal!;
    const cursor = parsed.data.afterCursor ? decodeOrderCursor(parsed.data.afterCursor, principal.sessionId) : undefined;
    const items = await this.agentScopeService.listOrders(principal, {
      ...parsed.data,
      createdFrom,
      createdTo,
      afterCreatedAt: cursor ? new Date(cursor.createdAt) : undefined,
      afterOrderId: cursor?.orderId,
      limit: parsed.data.limit + 1,
    });
    const visibleItems = items.slice(0, parsed.data.limit);
    const last = visibleItems.at(-1);
    return {
      items: visibleItems.map((item) => projectOrder(item, principal.sessionId)),
      nextCursor: items.length > parsed.data.limit && last
        ? encodeOrderCursor({ createdAt: last.createdAt, orderId: last.orderId }, principal.sessionId)
        : null,
      storageTiers: ['live'],
    };
  }

  @Get('orders/detail/:orderReference')
  @RequireConsoleAccess(agentOrderReadAccess)
  async orderDetail(@Param('orderReference') orderReference: unknown, @Req() request: ConsoleRequest) {
    const parsedOrderReference = z.string().min(24).max(1024).safeParse(orderReference);
    if (!parsedOrderReference.success) throw new BadRequestException({ code: 'INVALID_AGENT_ORDER_REFERENCE' });
    const principal = request.consolePrincipal!;
    const orderId = decodeOrderReference(parsedOrderReference.data, principal.sessionId);
    const order = await this.agentScopeService.findOrder(principal, orderId);
    return { ...projectOrder(order, principal.sessionId), events: order.events };
  }

  @Get('collection-statistics')
  @RequireConsoleAccess(agentStatisticsReadAccess)
  async collectionStatistics(@Query() query: unknown, @Req() request: ConsoleRequest) {
    const parsed = collectionStatisticSchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException({
      code: 'INVALID_AGENT_COLLECTION_STATISTICS_REQUEST',
      issues: parsed.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
    });
    const now = new Date();
    const createdTo = parsed.data.createdTo ? new Date(parsed.data.createdTo) : now;
    const createdFrom = parsed.data.createdFrom ? new Date(parsed.data.createdFrom) : new Date(now.getTime() - 86_400_000);
    if (createdTo <= createdFrom || createdTo.getTime() - createdFrom.getTime() > 31 * 86_400_000) {
      throw new BadRequestException({ code: 'INVALID_AGENT_COLLECTION_STATISTICS_TIME_RANGE' });
    }
    const items = await this.agentScopeService.listCollectionStatistics(request.consolePrincipal!, {
      ...parsed.data,
      createdFrom,
      createdTo,
      limit: parsed.data.limit + 1,
    });
    const visibleItems = items.slice(0, parsed.data.limit);
    const last = visibleItems.at(-1);
    return {
      items: visibleItems,
      nextAfterMerchantNo: items.length > parsed.data.limit && last ? last.merchantNo : null,
      storageTiers: ['live'],
      aggregation: 'operational_live_orders_only',
      timeRange: { createdFrom: createdFrom.toISOString(), createdTo: createdTo.toISOString() },
    };
  }
}
