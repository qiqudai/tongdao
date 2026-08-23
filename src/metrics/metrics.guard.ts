import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import type { FastifyRequest } from 'fastify';

import { ApplicationConfigService } from '../config/application-config';

function secretsMatch(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);

  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

@Injectable()
export class MetricsGuard implements CanActivate {
  constructor(private readonly config: ApplicationConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const token = request.headers['x-metrics-token'];

    if (typeof token !== 'string' || !secretsMatch(token, this.config.value.metricsToken)) {
      throw new UnauthorizedException({ code: 'METRICS_TOKEN_INVALID' });
    }

    return true;
  }
}
