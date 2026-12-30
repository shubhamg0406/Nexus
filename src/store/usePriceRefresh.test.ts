// @vitest-environment happy-dom
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PRICE_PROVIDER_SETTINGS } from '../lib/api';
import type { Asset } from './db';
import { usePriceRefresh } from './usePriceRefresh';

const google = vi.hoisted(() => ({
  clientId: 'client', hasToken: false,
  requestGoogleToken: vi.fn(), openPriceSheet: vi.fn(), readPriceSheet: vi.fn(), forgetGoogleToken: vi.fn(),
}));
vi.mock('../lib/priceSheetClient', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/priceSheetClient')>()),
  getGoogleClientId: () => google.clientId,
  hasGoogleToken: () => google.hasToken,
  preloadGoogleSignIn: async () => {},
  requestGoogleToken: google.requestGoogleToken,
  openPriceSheet: google.openPriceSheet,
  readPriceSheet: google.readPriceSheet,
  forgetGoogleToken: google.forgetGoogleToken,
}));
const refreshAssetPrices = vi.hoisted(() => vi.fn());
vi.mock('./priceRefresh', async (importOriginal) => ({ ...(await importOriginal<typeof import('./priceRefresh')>()), refreshAssetPrices }));

const { PriceSheetError } = await import('../lib/priceSheetClient');
const KEY = 'nexus.priceSheet.v1.user';

const row = (id: string, overrides: Partial<Asset> = {}): Asset => ({
  id, name: id, ticker: `NYSE:${id.toUpperCase()}`, quantity: 1, costBasis: 1, currency: 'USD', owner: 'Alex', country: 'Canada', assetClass: 'ETF',
  autoUpdate: true, currentPrice: 10, priceAsOf: 1000, priceCheckedAt: 1000, ...overrides,
});
const quote = (price: number) => ({ price, previousClose: null, currency: 'USD', asOf: Date.now(), checkedAt: Date.now() });

function start(assets: Asset[], ready = true) {
  const savePrices = vi.fn(async (_rows: Asset[]) => {});
  const hook = renderHook((props: { assets: Asset[]; ready: boolean }) => usePriceRefresh({
    uid: 'user', baseRates: { USD: 1, CAD: 1.4, INR: 85 }, loadRates: async () => null, settings: DEFAULT_PRICE_PROVIDER_SETTINGS, savePrices, ...props,
  }), { initialProps: { assets, ready } });
  return { ...hook, savePrices };
}
const lookedUp = () => refreshAssetPrices.mock.calls.map(([rows]) => rows.map((asset: Asset) => asset.id));

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  google.clientId = 'client';
  google.hasToken = false;
  google.requestGoogleToken.mockResolvedValue('token');
  google.openPriceSheet.mockResolvedValue('file');
  google.readPriceSheet.mockResolvedValue(undefined);
  refreshAssetPrices.mockImplementation(async (rows: Asset[]) => rows.map((asset) => ({ ...asset, currentPrice: 11 })));
});
afterEach(() => vi.restoreAllMocks());

describe('on open', () => {
  it('looks up old prices once, without a tap, and leaves the rest alone', async () => {
    const now = Date.now();
    const assets = [row('old'), row('fresh', { priceAsOf: now, priceCheckedAt: now }), row('manual', { autoUpdate: false }), row('none', { ticker: '' })];
    const { result, rerender, savePrices } = start(assets, false);
    expect(refreshAssetPrices).not.toHaveBeenCalled();
    rerender({ assets, ready: true });
    await waitFor(() => expect(savePrices).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(result.current.isRefreshing).toBe(false));
    rerender({ assets: [...assets], ready: true });
    expect(lookedUp()).toEqual([['old']]);
    expect(google.requestGoogleToken).not.toHaveBeenCalled();
  });

  it('never opens a Google window by itself when the session has ended', async () => {
    localStorage.setItem(KEY, JSON.stringify({ fileId: 'file', quotes: {} }));
    const { savePrices } = start([row('old')]);
    await waitFor(() => expect(savePrices).toHaveBeenCalled());
    expect(google.requestGoogleToken).not.toHaveBeenCalled();
  });
});

describe('with the sheet connected', () => {
  beforeEach(() => localStorage.setItem(KEY, JSON.stringify({ fileId: 'file', quotes: {} })));

  async function settled(assets: Asset[]) {
    const hook = start(assets);
    await waitFor(() => expect(hook.savePrices).toHaveBeenCalled());
    await waitFor(() => expect(hook.result.current.isRefreshing).toBe(false));
    refreshAssetPrices.mockClear();
    hook.savePrices.mockClear();
    return hook;
  }

  it('uses Google first and the other sources only for what it did not answer', async () => {
    const { result, savePrices } = await settled([row('a'), row('b')]);
    google.readPriceSheet.mockImplementation(async (_token, _file, symbols: string[], onQuotes) => {
      expect(symbols).toEqual(['CURRENCY:USDCAD', 'CURRENCY:USDINR', 'NYSE:A', 'NYSE:B']);
      onQuotes({ 'NYSE:A': quote(50) });
    });
    await act(() => result.current.refreshPrices());
    expect(lookedUp()).toEqual([['b']]);
    expect(result.current.shownAssets[0]).toMatchObject({ currentPrice: 50, priceProvider: 'google' });
    // Google's price stays on the device.
    expect(savePrices.mock.calls.flatMap(([rows]) => rows).some((asset) => asset.priceProvider === 'google')).toBe(false);
    expect(localStorage.getItem(KEY)).toContain('NYSE:A');
  });

  it('falls back completely when the sign-in ended, and says what to do', async () => {
    const { result } = await settled([row('a')]);
    google.requestGoogleToken.mockRejectedValue(new PriceSheetError('signin'));
    await act(() => result.current.refreshPrices());
    expect(lookedUp()).toEqual([['a']]);
    expect(result.current.priceNote).toContain('sign in again');
    expect(result.current.priceSheet.status).toBe('connected');
  });

  it('keeps the first half when the session ends midway', async () => {
    const { result } = await settled([row('a'), row('b')]);
    google.readPriceSheet.mockImplementation(async (_token, _file, _symbols, onQuotes) => {
      onQuotes({ 'NYSE:A': quote(50) });
      throw new PriceSheetError('signin');
    });
    await act(() => result.current.refreshPrices());
    expect(result.current.shownAssets[0].currentPrice).toBe(50);
    expect(lookedUp()).toEqual([['b']]);
  });

  it('disconnects itself when the sheet was deleted', async () => {
    const { result } = await settled([row('a')]);
    google.readPriceSheet.mockRejectedValue(new PriceSheetError('missing'));
    await act(() => result.current.refreshPrices());
    expect(result.current.priceSheet.status).toBe('off');
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('disconnect removes Google\'s prices from the device and the screen', async () => {
    const { result } = await settled([row('a')]);
    google.readPriceSheet.mockImplementation(async (_token, _file, _symbols, onQuotes) => onQuotes({ 'NYSE:A': quote(50) }));
    await act(() => result.current.refreshPrices());
    await act(async () => result.current.priceSheet.disconnect());
    expect(result.current.shownAssets[0].currentPrice).toBe(10);
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(google.forgetGoogleToken).toHaveBeenCalled();
  });
});

it('connects in one tap and reads prices straight away', async () => {
  const now = Date.now();
  const { result } = start([row('a', { priceAsOf: now, priceCheckedAt: now })]);
  expect(result.current.priceSheet.status).toBe('off');
  await act(() => result.current.priceSheet.connect());
  expect(google.readPriceSheet).toHaveBeenCalledTimes(1);
  expect(result.current.priceSheet).toMatchObject({ status: 'connected', url: 'https://docs.google.com/spreadsheets/d/file' });
});

it('stays off when permission is refused', async () => {
  google.requestGoogleToken.mockRejectedValue(new PriceSheetError('blocked'));
  const { result } = start([]);
  await act(() => result.current.priceSheet.connect());
  expect(result.current.priceSheet.status).toBe('off');
  expect(result.current.priceNote).toContain('refused');
});

it('is unavailable without a client ID', () => {
  google.clientId = '';
  expect(start([]).result.current.priceSheet.status).toBe('unavailable');
});

it('says so when prices could not be saved', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const now = Date.now();
  const { result, savePrices } = start([row('a', { priceAsOf: now, priceCheckedAt: now })]);
  savePrices.mockRejectedValue(new Error('offline'));
  await act(() => result.current.refreshRow('a'));
  expect(result.current.priceNote).toContain('could not be saved');
  expect(result.current.isRefreshing).toBe(false);
});
