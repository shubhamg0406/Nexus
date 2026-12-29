// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchAutoMatchedPriceForAsset, fetchExchangeRates } from './api';
import { getFxRate } from './fx';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('getFxRate', () => {
  const rates = { USD: 1, CAD: 1.4, INR: 90 };

  it('converts through USD', () => {
    expect(getFxRate('USD', 'CAD', rates)).toBeCloseTo(1.4);
    expect(getFxRate('CAD', 'INR', rates)).toBeCloseTo(90 / 1.4);
    expect(getFxRate('INR', 'INR', null)).toBe(1);
  });

  it('returns null rather than 1 when a rate is missing', () => {
    expect(getFxRate('USD', 'CAD', null)).toBeNull();
    expect(getFxRate('EUR', 'CAD', rates)).toBeNull();
  });
});

describe('fetchExchangeRates', () => {
  it('uses the second source when the first one fails', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ base: 'USD', rates: { CAD: 1.43, INR: 93.5 } }) }));
    expect(await fetchExchangeRates()).toEqual({ USD: 1, CAD: 1.43, INR: 93.5 });
  });

  it('returns null when every source fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    expect(await fetchExchangeRates()).toBeNull();
  });
});

describe('fetchAutoMatchedPriceForAsset', () => {
  it('reports an unreachable price service as a temporary failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    const result = await fetchAutoMatchedPriceForAsset({ ticker: 'VTI', name: 'VTI', assetClass: 'ETF', country: 'Canada' });
    expect(result.price).toBeNull();
    expect(result.error).toContain('retry later');
  });
});
