import 'dotenv/config';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createApplication } from '../src/app.factory';
import { loadApplicationConfig } from '../src/config/application-config';

describe('trusted proxy source-IP handling', () => {
  const original = {
    appMode: process.env.APP_MODE,
    databaseUrl: process.env.DATABASE_URL,
    testDatabaseUrl: process.env.TEST_DATABASE_URL,
    testRedisUrl: process.env.TEST_REDIS_URL,
    collectionMax: process.env.COLLECTION_IP_RATE_LIMIT_MAX,
    collectionWindowMs: process.env.COLLECTION_IP_RATE_LIMIT_WINDOW_MS,
    trustedProxyCidrs: process.env.TRUSTED_PROXY_CIDRS,
  };
  let app: Awaited<ReturnType<typeof createApplication>>;

  const paymentRequest = {
    method: 'POST' as const,
    url: '/api/v1/payments',
    headers: { 'x-api-key': 'trusted-proxy-test-merchant-api-key-that-is-long-enough' },
    payload: {
      merchantOrderNo: 'trusted-proxy-rate-limit-test',
      amountFen: 100,
      currency: 'CNY',
      productCode: 'trusted-proxy-rate-limit-test',
      notifyUrl: 'https://merchant.example.test/payment-notify',
    },
  };

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.APP_MODE = 'all';
    process.env.METRICS_TOKEN = 'trusted-proxy-test-metrics-token-that-is-long-enough';
    process.env.MERCHANT_API_KEYS_JSON = JSON.stringify([{
      merchantId: 'mch_trusted_proxy_test',
      apiKey: 'trusted-proxy-test-merchant-api-key-that-is-long-enough',
    }]);
    process.env.COLLECTION_IP_RATE_LIMIT_MAX = '1';
    process.env.COLLECTION_IP_RATE_LIMIT_WINDOW_MS = '60000';
    process.env.TRUSTED_PROXY_CIDRS = '203.0.113.0/24';
    delete process.env.DATABASE_URL;
    delete process.env.TEST_DATABASE_URL;
    delete process.env.TEST_REDIS_URL;

    app = await createApplication(false);
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    if (original.appMode) process.env.APP_MODE = original.appMode;
    if (original.databaseUrl) process.env.DATABASE_URL = original.databaseUrl;
    if (original.testDatabaseUrl) process.env.TEST_DATABASE_URL = original.testDatabaseUrl;
    if (original.testRedisUrl) process.env.TEST_REDIS_URL = original.testRedisUrl;
    if (original.collectionMax) process.env.COLLECTION_IP_RATE_LIMIT_MAX = original.collectionMax;
    else delete process.env.COLLECTION_IP_RATE_LIMIT_MAX;
    if (original.collectionWindowMs) process.env.COLLECTION_IP_RATE_LIMIT_WINDOW_MS = original.collectionWindowMs;
    else delete process.env.COLLECTION_IP_RATE_LIMIT_WINDOW_MS;
    if (original.trustedProxyCidrs) process.env.TRUSTED_PROXY_CIDRS = original.trustedProxyCidrs;
    else delete process.env.TRUSTED_PROXY_CIDRS;
  });

  it('uses forwarded clients only when the direct peer belongs to the trusted proxy CIDR', async () => {
    const trustedFirst = await app.inject({
      ...paymentRequest,
      remoteAddress: '203.0.113.10',
      headers: { ...paymentRequest.headers, 'x-forwarded-for': '198.18.0.10' },
    });
    const trustedSecondClient = await app.inject({
      ...paymentRequest,
      remoteAddress: '203.0.113.10',
      headers: { ...paymentRequest.headers, 'x-forwarded-for': '198.18.0.11' },
    });
    const untrustedFirst = await app.inject({
      ...paymentRequest,
      remoteAddress: '198.51.100.10',
      headers: { ...paymentRequest.headers, 'x-forwarded-for': '198.18.0.12' },
    });
    const untrustedForwardedChange = await app.inject({
      ...paymentRequest,
      remoteAddress: '198.51.100.10',
      headers: { ...paymentRequest.headers, 'x-forwarded-for': '198.18.0.13' },
    });

    expect(trustedFirst.statusCode).toBe(503);
    expect(trustedSecondClient.statusCode).toBe(503);
    expect(untrustedFirst.statusCode).toBe(503);
    expect(untrustedForwardedChange.statusCode, untrustedForwardedChange.body).toBe(429);
    expect(untrustedForwardedChange.json().error).toMatchObject({ code: 'RATE_LIMIT_EXCEEDED' });
  });

  it('rejects a blanket trusted-proxy value during configuration loading', () => {
    const configuredTrustedProxyCidrs = process.env.TRUSTED_PROXY_CIDRS;
    process.env.TRUSTED_PROXY_CIDRS = 'true';

    try {
      expect(() => loadApplicationConfig()).toThrow('TRUSTED_PROXY_CIDRS contains an invalid address: true.');
    } finally {
      if (configuredTrustedProxyCidrs) process.env.TRUSTED_PROXY_CIDRS = configuredTrustedProxyCidrs;
      else delete process.env.TRUSTED_PROXY_CIDRS;
    }
  });
});
