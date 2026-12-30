import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PRICE_PROVIDER_SETTINGS } from '../lib/api';
import type { Asset } from './db';
import { refreshAssetPrices } from './PortfolioContext';

const RATES = { USD: 1, CAD: 1.4, INR: 85 };

function makeAsset(overrides: Partial<Asset> = {}): Asset {
  return {
    id: 'sample', name: 'Sample ETF', ticker: 'NEOE:ABCD', quantity: 1, costBasis: 10, currency: 'CAD', owner: 'Demo User',
    country: 'Canada', assetClass: 'ETF', autoUpdate: false, currentPrice: 11, ...overrides,
  };
}

/** The row-level refresh button forces a lookup even for a manually priced row. */
async function forceRefresh(asset: Asset, response: unknown) {
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => response });
  vi.stubGlobal('window', { location: { origin: 'http://localhost:6868' } });
  vi.stubGlobal('fetch', fetchMock);
  const [result] = await refreshAssetPrices([asset], RATES, DEFAULT_PRICE_PROVIDER_SETTINGS, false, true);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  return result;
}

describe('refreshAssetPrices', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['a failed lookup', { price: null, error: 'Not found' }],
    ['a quote in another market\'s currency', { price: 37, currency: 'USD', provider: 'yahoo' }],
    ['a quote without a currency', { price: 37, provider: 'yahoo' }],
    ['a zero price', { price: 0, currency: 'CAD', provider: 'yahoo' }],
  ])('keeps a manual price after %s', async (_case, response) => {
    const result = await forceRefresh(makeAsset(), response);
    expect(result).toMatchObject({ currentPrice: 11, autoUpdate: false, priceFetchStatus: 'failed' });
  });

  it('keeps a manual price while a fund waits for confirmation', async () => {
    const result = await forceRefresh(
      makeAsset({ ticker: 'MUTF_IN:SAMP_FUND_1', country: 'India', currency: 'INR', assetClass: 'Mutual Funds' }),
      { error: 'Confirm which fund this is', provider: 'amfi', currency: 'INR', candidates: [{ schemeCode: '900001', name: 'Sample', nav: 50, date: '28-Dec-2026' }] },
    );
    expect(result).toMatchObject({ currentPrice: 11, priceFetchStatus: 'failed' });
  });

  it('leaves manual rows alone in an ordinary refresh', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const asset = makeAsset();
    expect(await refreshAssetPrices([asset], RATES, DEFAULT_PRICE_PROVIDER_SETTINGS, false)).toEqual([asset]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('uses the currency of the quote, not one saved from an earlier wrong listing', async () => {
    const result = await forceRefresh(
      makeAsset({ autoUpdate: true, priceSourceCurrency: 'USD', priceTargetCurrency: 'CAD' }),
      { price: 9, currency: 'CAD', provider: 'yahoo' },
    );
    expect(result.currentPrice).toBe(9);
  });
});
