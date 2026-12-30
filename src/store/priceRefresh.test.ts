import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PRICE_PROVIDER_SETTINGS } from '../lib/api';
import { getPriceStatus } from '../lib/priceStatus';
import type { Asset } from './db';
import { applySheetQuotes, mergeRefreshedPrices, refreshAssetPrices, settleEditedPrice, withoutSheetPrices } from './priceRefresh';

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
  const [result] = await refreshAssetPrices([asset], RATES, DEFAULT_PRICE_PROVIDER_SETTINGS, true);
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

  describe('a Toronto ticker that trades on NEO', () => {
    const lookUp = async (neo: unknown, over: Partial<Asset> = {}) => {
      const asked: string[] = [];
      vi.stubGlobal('window', { location: { origin: 'http://localhost:6868' } });
      vi.stubGlobal('fetch', vi.fn(async (url: string | URL) => {
        const ticker = new URL(String(url), 'http://localhost:6868').searchParams.get('ticker') ?? '';
        asked.push(ticker);
        const answer = ticker.startsWith('NEOE:') ? neo : { price: null, error: 'Not found', issue: 'not_found' };
        return { ok: true, status: 200, json: async () => answer };
      }));
      const [result] = await refreshAssetPrices([makeAsset({ ticker: 'TSE:SMPL', autoUpdate: true, currentPrice: 40, ...over })], RATES, DEFAULT_PRICE_PROVIDER_SETTINGS);
      return { asked, result };
    };
    const quote = (price: number, currency = 'CAD') => ({ price, currency, provider: 'yahoo' });

    it('takes a near price in Canadian dollars', async () => {
      const { asked, result } = await lookUp(quote(42));
      expect(asked).toEqual(['TSE:SMPL', 'NEOE:SMPL']);
      expect(result).toMatchObject({ ticker: 'TSE:SMPL', currentPrice: 42, priceFetchStatus: 'success' });
    });
    it('refuses a far price, U.S. dollars and a holding without a known price', async () => {
      expect((await lookUp(quote(400))).result).toMatchObject({ currentPrice: 40, priceFetchStatus: 'failed' });
      expect((await lookUp(quote(41, 'USD'))).result).toMatchObject({ currentPrice: 40, priceFetchStatus: 'failed' });
      expect((await lookUp(quote(42), { currentPrice: undefined })).asked).toEqual(['TSE:SMPL']);
    });
  });

  it('leaves manual rows alone in an ordinary refresh', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const asset = makeAsset();
    expect(await refreshAssetPrices([asset], RATES, DEFAULT_PRICE_PROVIDER_SETTINGS)).toEqual([asset]);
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

describe('dates of prices', () => {
  afterEach(() => vi.unstubAllGlobals());
  const LAST_WEEK = Date.parse('2026-12-22T21:00:00Z');
  const YESTERDAY = Date.parse('2026-12-28T21:00:00Z');
  const priced = { autoUpdate: true, priceAsOf: LAST_WEEK, priceCheckedAt: LAST_WEEK, lastUpdated: LAST_WEEK, priceFetchStatus: 'success' as const };

  it('leaves the date unknown when the source does not give one', async () => {
    const result = await forceRefresh(makeAsset(priced), { price: 12, currency: 'CAD', provider: 'yahoo' });
    expect(result).toMatchObject({ currentPrice: 12, priceAsOf: undefined });
    expect(getPriceStatus(result).state).toBe('older');
  });

  it('puts the real date on a row saved with a wrong or missing one', async () => {
    const answer = { price: 12, currency: 'CAD', provider: 'yahoo', asOf: YESTERDAY };
    for (const priceAsOf of [undefined, Date.now()]) {
      expect(await forceRefresh(makeAsset({ ...priced, priceAsOf }), answer)).toMatchObject({ priceAsOf: YESTERDAY });
    }
  });

  it.each([
    ['rate limiting', { price: null, error: 'Too many requests (429)', issue: 'temporary' }, 'temporary'],
    ['an unknown ticker', { price: null, error: 'Not found', issue: 'not_found' }, 'not_found'],
    ['an unreadable answer', null, 'temporary'],
  ])('keep the price and its date after %s, and record an error', async (_case, response, issue) => {
    expect(await forceRefresh(makeAsset(priced), response)).toMatchObject({
      currentPrice: 11, priceAsOf: LAST_WEEK, priceCheckedAt: LAST_WEEK, lastUpdated: LAST_WEEK, priceFetchStatus: 'failed', priceIssue: issue,
    });
  });

  it('use the time the source gives, not the time of the lookup', async () => {
    const result = await forceRefresh(makeAsset({ ...priced, priceIssue: 'temporary' }), { price: 12, currency: 'CAD', provider: 'yahoo', asOf: YESTERDAY });
    expect(result).toMatchObject({ currentPrice: 12, priceAsOf: YESTERDAY, priceFetchStatus: 'success', priceIssue: undefined });
    expect(result.priceCheckedAt).toBeGreaterThan(YESTERDAY);
  });

  it('take a source\'s older saved price only when it is newer than ours, and still as a failure', async () => {
    const stale = { price: 12, currency: 'CAD', provider: 'yahoo', error: 'Temporarily unavailable', issue: 'temporary' };
    expect(await forceRefresh(makeAsset(priced), { ...stale, asOf: YESTERDAY })).toMatchObject({ currentPrice: 12, priceAsOf: YESTERDAY, priceCheckedAt: LAST_WEEK, priceFetchStatus: 'failed' });
    expect(await forceRefresh(makeAsset(priced), { ...stale, asOf: LAST_WEEK - 1 })).toMatchObject({ currentPrice: 11, priceAsOf: LAST_WEEK, priceFetchStatus: 'failed' });
  });

  it('look the same ticker up once for several accounts', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ price: 12, currency: 'CAD', provider: 'yahoo' }) });
    vi.stubGlobal('window', { location: { origin: 'http://localhost:6868' } });
    vi.stubGlobal('fetch', fetchMock);
    await refreshAssetPrices([makeAsset(priced), makeAsset({ ...priced, id: 'two' })], RATES, DEFAULT_PRICE_PROVIDER_SETTINGS);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('Google prices on this device', () => {
  const FRIDAY = Date.parse('2026-12-11T21:00:00Z');
  const MONDAY = Date.parse('2026-12-14T21:00:00Z');
  const saved = makeAsset({ ticker: 'TSE:ABCD', autoUpdate: true, priceAsOf: FRIDAY, priceCheckedAt: FRIDAY, priceProvider: 'yahoo', priceIssue: 'temporary', priceFetchStatus: 'failed' });
  const quote = { price: 20, previousClose: 19, currency: 'CAD', asOf: MONDAY, checkedAt: MONDAY };
  const show = (asset: Asset, overrides = {}) => applySheetQuotes([asset], { 'TSE:ABCD': { ...quote, ...overrides } }, RATES)[0];

  it('are shown over an older saved price', () => {
    expect(show(saved)).toMatchObject({ currentPrice: 20, previousClose: 19, priceAsOf: MONDAY, priceProvider: 'google', priceIssue: undefined, priceFetchStatus: 'success' });
  });

  it('convert to the currency of the holding', () => {
    expect(show({ ...saved, currency: 'INR' }).currentPrice).toBeCloseTo((20 / 1.4) * 85);
    expect(applySheetQuotes([{ ...saved, currency: 'INR' }], { 'TSE:ABCD': quote }, null)[0].currentPrice).toBe(11);
  });

  it.each([
    ['in the wrong currency', saved, { currency: 'USD' }],
    ['older than the saved price', { ...saved, priceAsOf: MONDAY + 86_400_000 }, {}],
    ['of the same day but checked earlier', { ...saved, priceAsOf: MONDAY, priceCheckedAt: MONDAY + 1 }, {}],
    ['without a date', saved, { asOf: null }],
    ['for a row priced by hand', { ...saved, autoUpdate: false }, {}],
  ])('are not used when %s', (_case, asset, overrides) => expect(show(asset as Asset, overrides)).toBe(asset));

  it('without a date fill a gap but do not clear the problem', () => {
    expect(show({ ...saved, currentPrice: undefined }, { asOf: null })).toMatchObject({ currentPrice: 20, priceAsOf: undefined, priceIssue: 'temporary' });
  });

  it('never reach the saved portfolio', () => {
    const shown = { ...show(saved), comments: 'edited' };
    expect(withoutSheetPrices([shown], [saved])[0]).toEqual({ ...saved, comments: 'edited', previousClose: undefined, priceFetchMessage: undefined, lastUpdated: undefined });
    expect(withoutSheetPrices([shown], [])[0]).toMatchObject({ currentPrice: undefined, priceProvider: undefined });
    expect(settleEditedPrice(shown, show(saved), saved)).toMatchObject({ currentPrice: 11, priceProvider: 'yahoo', comments: 'edited' });
  });
});

describe('settleEditedPrice', () => {
  const saved = makeAsset({ autoUpdate: true, priceAsOf: 1000, priceCheckedAt: 1000, priceIssue: 'not_found', previousClose: 10 });

  it('keeps the price when the edit form leaves it out', () => {
    expect(settleEditedPrice({ ...saved, currentPrice: undefined, name: 'New' }, saved, saved)).toMatchObject({ name: 'New', currentPrice: 11, priceAsOf: 1000 });
  });

  it('dates a typed price today', () => {
    const result = settleEditedPrice({ ...saved, currentPrice: 15 }, saved, saved);
    expect(result).toMatchObject({ currentPrice: 15, previousClose: undefined });
    expect(result.priceAsOf).toBeGreaterThan(1000);
  });

  it('forgets the date and the problem of the old ticker', () => {
    expect(settleEditedPrice({ ...saved, ticker: 'TSE:NEW' }, saved, saved)).toMatchObject({ currentPrice: 11, priceAsOf: undefined, priceIssue: undefined });
  });

  it('keeps the date the ticker editor found', () => {
    const edited = { ...saved, ticker: 'TSE:NEW', currentPrice: 15, priceAsOf: 5000, priceCheckedAt: 6000 };
    expect(settleEditedPrice(edited, saved, saved)).toMatchObject({ priceAsOf: 5000, priceIssue: undefined });
  });
});

it('writes refreshed prices without undoing edits made meanwhile', () => {
  const before = makeAsset({ autoUpdate: true });
  const refreshed = { ...before, currentPrice: 30 };
  const other = makeAsset({ id: 'other' });
  expect(mergeRefreshedPrices([{ ...before, quantity: 9 }, other], [refreshed])).toMatchObject([{ quantity: 9, currentPrice: 30 }, { id: 'other', currentPrice: 11 }]);
  expect(mergeRefreshedPrices([{ ...before, ticker: 'TSE:NEW' }], [refreshed])[0].currentPrice).toBe(11);
  expect(mergeRefreshedPrices([], [refreshed])).toEqual([]);
});
