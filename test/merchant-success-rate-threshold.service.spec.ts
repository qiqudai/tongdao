import { describe, expect, it } from 'vitest';

import { PostgresService } from '../src/persistence/postgres.service';
import {
  MerchantSuccessRateThresholdService,
  MerchantSuccessRateThresholds,
} from '../src/merchant/merchant-success-rate-threshold.service';

const defaults: MerchantSuccessRateThresholds = {
  criticalThresholdPercent: 20,
  lowThresholdPercent: 40,
  goodThresholdPercent: 60,
  highThresholdPercent: 80,
  updatedAt: '2026-07-28T00:00:00.000Z',
  updatedByUserId: null,
};

describe('MerchantSuccessRateThresholdService.classify', () => {
  const service = new MerchantSuccessRateThresholdService({} as PostgresService);

  it('classifies the configured default boundaries, including 70.05% as good', () => {
    expect(service.classify(null, defaults)).toBe('no_data');
    expect(service.classify(0.1999, defaults)).toBe('critical');
    expect(service.classify(0.2, defaults)).toBe('low');
    expect(service.classify(0.4, defaults)).toBe('normal');
    expect(service.classify(0.6, defaults)).toBe('good');
    expect(service.classify(0.7005, defaults)).toBe('good');
    expect(service.classify(0.8, defaults)).toBe('high');
  });
});
