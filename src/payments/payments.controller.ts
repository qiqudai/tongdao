import { BadRequestException, Body, Controller, Post, UseGuards } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import type { FastifyRequest } from 'fastify';

import { MerchantAccessGuard } from '../access/merchant-access.guard';
import { ExecutionGateService } from '../service/execution-gate.service';
import { paymentRequestSchema } from './payment-request.schema';

function collectionIpRateLimit(request: FastifyRequest): { max: number; windowMs: number } {
  return (request.server as unknown as {
    collectionIpRateLimit: { max: number; windowMs: number };
  }).collectionIpRateLimit;
}

@Controller('payments')
@UseGuards(MerchantAccessGuard)
export class PaymentsController {
  constructor(private readonly executionGate: ExecutionGateService) {}

  @Post()
  @RouteConfig({
    rateLimit: {
      max: (request: FastifyRequest) => collectionIpRateLimit(request).max,
      timeWindow: (request: FastifyRequest) => collectionIpRateLimit(request).windowMs,
      groupId: 'collection-payment-create',
    },
  })
  create(@Body() body: unknown) {
    const request = paymentRequestSchema.safeParse(body);

    if (!request.success) {
      throw new BadRequestException({
        code: 'INVALID_PAYMENT_REQUEST',
        issues: request.error.issues.map(({ path, message }) => ({ path: path.join('.'), message })),
      });
    }

    return this.executionGate.unavailable(
      'PERSISTENCE_NOT_READY',
      'Payment execution is disabled until channel routing, callback validation, and transactional delivery are configured.',
    );
  }
}
