import { VersioningType } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import Redis from 'ioredis';
import type { FastifyServerOptions } from 'fastify';
import { randomUUID } from 'node:crypto';

import { ApplicationConfigService, loadApplicationConfig } from './config/application-config';
import { ApplicationMode, readApplicationMode } from './core/application-mode';
import { MetricsService } from './metrics/metrics.service';
import { HttpExceptionFilter } from './platform/http-exception.filter';
import { runtimeModuleForMode } from './runtime/runtime.module';

async function connectRateLimitRedis(redisUrl: string): Promise<Redis> {
  const redis = new Redis(redisUrl, {
    connectTimeout: 1_000,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    lazyConnect: true,
  });
  redis.on('error', () => undefined);

  try {
    await redis.connect();
    await redis.ping();
    return redis;
  } catch (error) {
    redis.disconnect();
    throw error;
  }
}

export async function createApplication(
  logger: FastifyServerOptions['logger'] = true,
  mode: ApplicationMode = readApplicationMode(process.env.APP_MODE),
): Promise<NestFastifyApplication> {
  const configuredMode = readApplicationMode(process.env.APP_MODE);

  if (mode !== configuredMode) {
    throw new Error(`Runtime module mode ${mode} does not match APP_MODE ${configuredMode}.`);
  }

  const bootstrapConfig = loadApplicationConfig();
  const adapter = new FastifyAdapter({
    logger,
    trustProxy: bootstrapConfig.trustedProxyCidrs.length === 0 ? false : [...bootstrapConfig.trustedProxyCidrs],
    requestIdHeader: 'x-request-id',
    genReqId: () => randomUUID(),
    bodyLimit: 1_048_576,
  });
  const app = await NestFactory.create<NestFastifyApplication>(runtimeModuleForMode(mode), adapter, { bufferLogs: true });
  const metrics = app.get(MetricsService);
  const config = app.get(ApplicationConfigService).value;
  adapter.getInstance().decorate('collectionIpRateLimit', config.collectionIpRateLimit);
  adapter.getInstance().decorate('agentCallbackIpRateLimit', config.agentCallbackIpRateLimit);
  const rateLimitRedis = config.redisUrl ? await connectRateLimitRedis(config.redisUrl) : undefined;

  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(rateLimit, {
    max: config.rateLimit.max,
    timeWindow: config.rateLimit.windowMs,
    redis: rateLimitRedis,
    nameSpace: config.rateLimit.namespace,
    skipOnError: false,
    errorResponseBuilder: (_request, context) => Object.assign(new Error('Rate limit exceeded'), {
      statusCode: context.statusCode,
      code: context.statusCode === 429 ? 'RATE_LIMIT_EXCEEDED' : 'RATE_LIMIT_ACCESS_DENIED',
    }),
    keyGenerator: (request) => request.ip,
  });
  if (rateLimitRedis) {
    adapter.getInstance().addHook('onClose', async () => {
      if (rateLimitRedis.status === 'ready') {
        await rateLimitRedis.quit();
      } else {
        rateLimitRedis.disconnect();
      }
    });
  }

  adapter.getInstance().addHook('onRequest', async (request, reply) => {
    reply.header('x-request-id', request.id);
  });
  adapter.getInstance().addHook('onResponse', async (request, reply) => {
    metrics.recordHttpRequest(request.method, request.routeOptions.url ?? 'unmatched', reply.statusCode);
  });
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalFilters(new HttpExceptionFilter());
  app.enableShutdownHooks();

  return app;
}
