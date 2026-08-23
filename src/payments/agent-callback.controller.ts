import { Body, Controller, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import type { FastifyReply, FastifyRequest } from 'fastify';

import { AgentCallbackIngressService } from './agent-callback-ingress.service';

function agentCallbackIpRateLimit(request: FastifyRequest): { max: number; windowMs: number } {
  return (request.server as unknown as {
    agentCallbackIpRateLimit: { max: number; windowMs: number };
  }).agentCallbackIpRateLimit;
}

@Controller('channel-callbacks')
export class AgentCallbackController {
  constructor(private readonly ingress: AgentCallbackIngressService) {}

  @Post(':supplierConnectionVersionId')
  @HttpCode(200)
  @RouteConfig({
    rateLimit: {
      max: (request: FastifyRequest) => agentCallbackIpRateLimit(request).max,
      timeWindow: (request: FastifyRequest) => agentCallbackIpRateLimit(request).windowMs,
      groupId: 'agent-callback',
    },
  })
  async accept(
    @Param('supplierConnectionVersionId') supplierConnectionVersionId: string,
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const accepted = await this.ingress.accept(supplierConnectionVersionId, request.ip, body);
    reply
      .code(accepted.acknowledgement.httpStatus)
      .header('content-type', `${accepted.acknowledgement.contentType}; charset=utf-8`)
      .send(accepted.acknowledgement.body);
  }
}
