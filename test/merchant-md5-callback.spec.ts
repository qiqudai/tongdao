import { describe, expect, it } from 'vitest';

import {
  buildMerchantMd5CallbackPayload,
  formatCnyFen,
  signMerchantMd5Fields,
  verifyMerchantMd5Signature,
} from '../src/core/merchant-md5-callback';

describe('merchant API MD5 contract', () => {
  it('formats CNY fen exactly without floating-point rounding', () => {
    expect(formatCnyFen(1)).toBe('0.01');
    expect(formatCnyFen(1_050)).toBe('10.50');
    expect(formatCnyFen(10_000_000_000)).toBe('100000000.00');
  });

  it('sorts non-empty, non-zero fields and appends the key field exactly as the supplied contract requires', () => {
    const fields = {
      state: 1,
      mchId: 'M202508238512',
      amount: 10_500,
      sign: 'ignored',
      extParam: '',
      originTradeNo: 0,
      outTradeNo: 'merchant-001',
    };
    const signed = signMerchantMd5Fields(fields, 'test-signing-key');

    expect(signed.canonical).toBe('amount=10500&mchId=M202508238512&outTradeNo=merchant-001&state=1');
    expect(signed.sign).toBe('185f2ac00b7c6cb009c137c73de571cd');
    expect(verifyMerchantMd5Signature({ ...fields, sign: signed.sign }, 'test-signing-key')).toBe(true);
    expect(verifyMerchantMd5Signature({ ...fields, sign: '0'.repeat(32) }, 'test-signing-key')).toBe(false);
  });

  it('builds the documented JSON notification fields and a lower-case MD5 signature', () => {
    const payload = buildMerchantMd5CallbackPayload({
      amountFen: 1_050,
      merchantNo: 'mch_001',
      merchantOrderNo: 'merchant-001',
      platformOrderId: '0189e51d-798b-7cc6-8a19-6cccf47f84be',
      signingKey: 'test-signing-key',
      subject: 'Payment test',
    });

    expect(payload.fields).toMatchObject({
      mchId: 'mch_001',
      tradeNo: '0189e51d-798b-7cc6-8a19-6cccf47f84be',
      outTradeNo: 'merchant-001',
      amount: 1_050,
      subject: 'Payment test',
      state: 1,
      sign: expect.stringMatching(/^[0-9a-f]{32}$/),
    });
    expect(payload.serialized).toContain('"mchId":"mch_001"');
    expect(payload.payloadSha256).toMatch(/^[0-9a-f]{64}$/);
  });
});
