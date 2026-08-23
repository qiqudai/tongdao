import { BadRequestException, Body, Controller, HttpCode, Post, Req, UseFilters } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';

import { formatCnyFen } from '../core/merchant-md5-callback';
import { PostgresService } from '../persistence/postgres.service';
import { ExecutionGateService } from '../service/execution-gate.service';
import { MerchantPayinAuthService } from './merchant-payin-auth.service';
import { MerchantPayinExceptionFilter } from './merchant-payin-exception.filter';

const merchantApiEnvelopeSchema = z.object({
  mchId: z.string().trim().min(1).max(64),
  reqTime: z.number().int().positive().refine((value) => String(value).length === 13, 'reqTime must be a 13-digit millisecond timestamp'),
  sign: z.string().regex(/^[0-9a-f]{32}$/),
}).passthrough();

const payinOrderSchema = merchantApiEnvelopeSchema.extend({
  amount: z.number().int().positive().max(10_000_000_000),
  clientIp: z.string().trim().min(1).max(128),
  notifyUrl: z.url().max(2_048),
  outTradeNo: z.string().trim().min(1).max(64),
  subject: z.string().trim().min(1).max(256),
  wayCode: z.string().trim().min(1).max(64),
  body: z.string().trim().max(1_024).optional(),
  extParam: z.string().max(1_024).optional(),
  returnUrl: z.url().max(2_048).optional(),
});

const payinQuerySchema = merchantApiEnvelopeSchema.extend({
  outTradeNo: z.string().trim().min(1).max(64),
});

function parseOrThrow<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw new BadRequestException({
      code: 'MERCHANT_API_REQUEST_INVALID',
      message: result.error.issues.map((issue) => issue.message).join('; '),
    });
  }
  return result.data;
}

function formatAvailableBalance(value: string | undefined): string {
  const amount = BigInt(value ?? '0');
  const negative = amount < 0n;
  const absolute = negative ? -amount : amount;
  const yuan = absolute / 100n;
  const fen = String(absolute % 100n).padStart(2, '0');
  return `${negative ? '-' : ''}${yuan}.${fen}`;
}

function collectionIpRateLimit(request: FastifyRequest): { max: number; windowMs: number } {
  return (request.server as unknown as {
    collectionIpRateLimit: { max: number; windowMs: number };
  }).collectionIpRateLimit;
}

@Controller('merchant')
@UseFilters(MerchantPayinExceptionFilter)
export class MerchantPayinController {
  constructor(
    private readonly auth: MerchantPayinAuthService,
    private readonly executionGate: ExecutionGateService,
    private readonly postgres: PostgresService,
  ) {}

  @Post('pay')
  @HttpCode(200)
  @RouteConfig({
    rateLimit: {
      max: (request: FastifyRequest) => collectionIpRateLimit(request).max,
      timeWindow: (request: FastifyRequest) => collectionIpRateLimit(request).windowMs,
      groupId: 'merchant-payin-create',
    },
  })
  async pay(@Body() body: unknown, @Req() request: FastifyRequest) {
    await this.auth.authenticate(body, request.ip);
    parseOrThrow(payinOrderSchema, body);
    return this.executionGate.unavailable(
      'PERSISTENCE_NOT_READY',
      'Payment execution is disabled until agent order dispatch and callback validation are configured.',
    );
  }

  @Post('query')
  @HttpCode(200)
  async query(@Body() body: unknown, @Req() request: FastifyRequest) {
    const principal = await this.auth.authenticate(body, request.ip);
    const input = parseOrThrow(payinQuerySchema, body);
    const rows = await this.postgres.query<{ id: string }>(`
      SELECT order_id AS id
      FROM payment_order_registry
      WHERE merchant_id = $1
        AND app_id = $2
        AND merchant_order_no = $3
        AND storage_tier = 'live'
    `, [principal.merchantId, principal.appId, input.outTradeNo]);
    if (!rows[0]) {
      throw new BadRequestException({ code: 'MERCHANT_PAYMENT_ORDER_NOT_FOUND', message: 'payment order not found' });
    }
    return this.executionGate.unavailable(
      'PERSISTENCE_NOT_READY',
      'Payment query data is unavailable until agent order execution is configured.',
    );
  }

  @Post('balance')
  @HttpCode(200)
  async balance(@Body() body: unknown, @Req() request: FastifyRequest) {
    const principal = await this.auth.authenticate(body, request.ip);
    parseOrThrow(merchantApiEnvelopeSchema, body);
    const rows = await this.postgres.query<{ available_amount_fen: string }>(`
      SELECT available_amount_fen
      FROM merchant_withdrawable_balance
      WHERE merchant_id = $1
    `, [principal.merchantId]);
    return this.auth.signResponse(principal, {
      mchId: principal.merchantNo,
      balance: formatAvailableBalance(rows[0]?.available_amount_fen),
      // Prepayment is explicitly out of scope for this product version.
      bond: formatCnyFen(0),
      zbond: formatCnyFen(0),
    });
  }
}
