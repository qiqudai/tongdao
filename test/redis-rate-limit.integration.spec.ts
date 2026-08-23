import 'dotenv/config';

import Redis from 'ioredis';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createApplication } from '../src/app.factory';

function readRedisTestUrl(): string {
  const redisUrl = process.env.RATE_LIMIT_REDIS_TEST_URL;
  if (!redisUrl) {
    throw new Error('RATE_LIMIT_REDIS_TEST_URL is required. Distributed rate-limit tests cannot use an in-memory store.');
  }

  const parsed = new URL(redisUrl);
  if (!['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname)) {
    throw new Error('RATE_LIMIT_REDIS_TEST_URL must target a local Redis instance.');
  }

  return redisUrl;
}

describe('Redis shared rate-limit control plane', () => {
  const redisUrl = readRedisTestUrl();
  const namespace = `payment-rate-limit-test:${randomUUID()}:`;
  const originalDatabaseUrl = process.env.DATABASE_URL;
  const originalTestDatabaseUrl = process.env.TEST_DATABASE_URL;
  let firstApp: Awaited<ReturnType<typeof createApplication>>;
  let secondApp: Awaited<ReturnType<typeof createApplication>>;
  let verificationClient: Redis;

  beforeAll(async () => {
    verificationClient = new Redis(redisUrl, { connectTimeout: 1_000, maxRetriesPerRequest: 1 });
    await verificationClient.ping();

    process.env.NODE_ENV = 'test';
    process.env.APP_MODE = 'all';
    process.env.METRICS_TOKEN = 'redis-rate-limit-test-token-that-is-long-enough';
    process.env.MERCHANT_API_KEYS_JSON = JSON.stringify([{
      merchantId: 'mch_redis_test',
      apiKey: 'redis-rate-limit-test-merchant-api-key-that-is-long-enough',
    }]);
    process.env.TEST_REDIS_URL = redisUrl;
    process.env.RATE_LIMIT_MAX = '2';
    process.env.RATE_LIMIT_WINDOW_MS = '60000';
    process.env.RATE_LIMIT_NAMESPACE = namespace;
    process.env.COLLECTION_IP_RATE_LIMIT_MAX = '2';
    process.env.COLLECTION_IP_RATE_LIMIT_WINDOW_MS = '60000';
    delete process.env.DATABASE_URL;
    delete process.env.TEST_DATABASE_URL;

    firstApp = await createApplication(false);
    secondApp = await createApplication(false);
    await firstApp.init();
    await secondApp.init();
  });

  afterAll(async () => {
    await firstApp?.close();
    await secondApp?.close();
    await verificationClient?.quit();
    delete process.env.TEST_REDIS_URL;
    delete process.env.RATE_LIMIT_MAX;
    delete process.env.RATE_LIMIT_WINDOW_MS;
    delete process.env.RATE_LIMIT_NAMESPACE;
    delete process.env.COLLECTION_IP_RATE_LIMIT_MAX;
    delete process.env.COLLECTION_IP_RATE_LIMIT_WINDOW_MS;
    if (originalDatabaseUrl) process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalTestDatabaseUrl) process.env.TEST_DATABASE_URL = originalTestDatabaseUrl;
    delete process.env.APP_MODE;
  });

  it('enforces one shared limit across two API replicas', async () => {
    const first = await firstApp.inject({ method: 'GET', url: '/api/v1/health/live' });
    const second = await secondApp.inject({ method: 'GET', url: '/api/v1/health/live' });
    const exceeded = await firstApp.inject({ method: 'GET', url: '/api/v1/health/live' });
    const keys = await verificationClient.keys(`${namespace}*`);

    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(exceeded.statusCode, exceeded.body).toBe(429);
    expect(exceeded.json().error).toMatchObject({ code: 'RATE_LIMIT_EXCEEDED', message: '请求频率过高，请稍后再试。' });
    expect(keys.length).toBeGreaterThan(0);
  });

  it('separates the collection IP budget from general API traffic and shares it across replicas', async () => {
    const paymentRequest = {
      method: 'POST' as const,
      url: '/api/v1/payments',
      remoteAddress: '198.18.0.10',
      headers: { 'x-api-key': 'redis-rate-limit-test-merchant-api-key-that-is-long-enough' },
      payload: {
        merchantOrderNo: 'collection-rate-limit-test',
        amountFen: 100,
        currency: 'CNY',
        productCode: 'collection-rate-limit-test',
        notifyUrl: 'https://merchant.example.test/payment-notify',
      },
    };
    const first = await firstApp.inject(paymentRequest);
    const second = await secondApp.inject(paymentRequest);
    const generalTraffic = await firstApp.inject({
      method: 'GET',
      url: '/api/v1/health/live',
      remoteAddress: '198.18.0.10',
    });
    const otherIp = await firstApp.inject({ ...paymentRequest, remoteAddress: '198.18.0.11' });
    const exceeded = await firstApp.inject(paymentRequest);

    expect(first.statusCode).toBe(503);
    expect(second.statusCode).toBe(503);
    expect(generalTraffic.statusCode).toBe(200);
    expect(otherIp.statusCode).toBe(503);
    expect(exceeded.statusCode, exceeded.body).toBe(429);
    expect(exceeded.json().error).toMatchObject({ code: 'RATE_LIMIT_EXCEEDED', message: '请求频率过高，请稍后再试。' });
  });
});
