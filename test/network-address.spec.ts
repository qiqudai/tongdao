import { describe, expect, it } from 'vitest';

import { isForbiddenNetworkAddress, resolvePublicHttpsEndpoint } from '../src/core/network-address';
import { paymentRequestSchema } from '../src/payments/payment-request.schema';

describe('outbound endpoint SSRF boundary', () => {
  it.each([
    'localhost',
    '127.0.0.1',
    '10.1.2.3',
    '100.64.0.1',
    '169.254.169.254',
    '172.16.0.1',
    '192.168.0.1',
    '198.18.0.1',
    '203.0.113.5',
    '::1',
    '::ffff:127.0.0.1',
    'fc00::1',
    'fe80::1',
  ])('rejects non-public address %s', (address) => {
    expect(isForbiddenNetworkAddress(address)).toBe(true);
  });

  it.each(['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111', 'supplier.example.test'])(
    'permits public address or hostname %s during static validation',
    (address) => {
      expect(isForbiddenNetworkAddress(address)).toBe(false);
    },
  );

  it('fails closed when a configured hostname resolves to a private address', async () => {
    await expect(resolvePublicHttpsEndpoint(
      'https://supplier.example.test/orders',
      async () => [{ address: '127.0.0.1', family: 4 }],
    )).rejects.toThrow('forbidden local or private address');
  });

  it('rejects a mixed public/private DNS answer instead of selecting the public result', async () => {
    await expect(resolvePublicHttpsEndpoint(
      'https://supplier.example.test/orders',
      async () => [
        { address: '1.1.1.1', family: 4 },
        { address: '169.254.169.254', family: 4 },
      ],
    )).rejects.toThrow('forbidden local or private address');
  });

  it('returns every approved DNS answer for a future dispatcher to pin before connecting', async () => {
    const resolved = await resolvePublicHttpsEndpoint(
      'https://supplier.example.test/orders',
      async () => [
        { address: '1.1.1.1', family: 4 },
        { address: '2606:4700:4700::1111', family: 6 },
      ],
    );

    expect(resolved.endpoint.href).toBe('https://supplier.example.test/orders');
    expect(resolved.addresses).toEqual([
      { address: '1.1.1.1', family: 4 },
      { address: '2606:4700:4700::1111', family: 6 },
    ]);
  });

  it('rejects credentials, query strings, fragments, non-HTTPS schemes, and non-standard ports before DNS', async () => {
    const resolver = async () => [{ address: '1.1.1.1', family: 4 }];
    for (const endpoint of [
      'http://supplier.example.test/orders',
      'https://user:password@supplier.example.test/orders',
      'https://supplier.example.test/orders?debug=true',
      'https://supplier.example.test/orders#fragment',
      'https://supplier.example.test:8443/orders',
    ]) {
      await expect(resolvePublicHttpsEndpoint(endpoint, resolver)).rejects.toThrow('Outbound endpoint');
    }
  });

  it('allows a merchant callback to retain a non-reserved query and explicit HTTPS port only when that capability is requested', async () => {
    const resolved = await resolvePublicHttpsEndpoint(
      'https://merchant.example.test:8443/payment-notify?tenant=blue',
      async () => [{ address: '1.1.1.1', family: 4 }],
      { allowNonDefaultPort: true, allowQuery: true },
    );

    expect(resolved.endpoint.href).toBe('https://merchant.example.test:8443/payment-notify?tenant=blue');
  });

  it.each([
    'https://100.64.0.1/payment-notify',
    'https://198.18.0.1/payment-notify',
    'https://[::ffff:127.0.0.1]/payment-notify',
  ])('uses the shared address guard for merchant notification URL %s', (notifyUrl) => {
    const parsed = paymentRequestSchema.safeParse({
      merchantOrderNo: 'notify-url-guard-test',
      amountFen: 100,
      currency: 'CNY',
      productCode: 'test-product',
      notifyUrl,
    });

    expect(parsed.success).toBe(false);
  });

  it('allows a documented registration callback URL query string', () => {
    const parsed = paymentRequestSchema.safeParse({
      merchantOrderNo: 'notify-url-reserved-query-test',
      amountFen: 100,
      currency: 'CNY',
      productCode: 'test-product',
      notifyUrl: 'https://merchant.example.test/payment-notify?sign=attacker',
    });

    expect(parsed.success).toBe(true);
  });
});
