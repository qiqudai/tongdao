import { describe, expect, it } from 'vitest';

import routes from './merchant';

describe('merchant routes', () => {
  it('keeps only the observed pay-in merchant business routes', () => {
    expect(routes.map((route) => route.path)).toEqual([
      '/merchant-payin/dashboard',
      '/merchant-payin/orders',
      '/merchant-payin/finance',
      '/merchant-payin/data-board',
      '/merchant-payin/withdrawal',
      '/merchant-payin/channel',
      '/developer',
      '/security',
    ]);
  });

  it('does not retain the superseded merchant menu roots', () => {
    const legacyRoots = new Set([
      '/collection',
      '/dashboard',
      '/finance',
      '/payout',
      '/statistics',
    ]);

    expect(routes.some((route) => legacyRoots.has(route.path))).toBe(false);
  });
});
