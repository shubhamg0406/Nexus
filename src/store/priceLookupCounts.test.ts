// @vitest-environment happy-dom
import { renderHook, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_PRICE_PROVIDER_SETTINGS } from '../lib/api';
import type { Asset } from './db';
import { usePriceRefresh } from './usePriceRefresh';

const HOUR = 3_600_000;
const FRIDAY_CLOSE = Date.parse('2026-12-11T21:00:00Z');
const SATURDAY = Date.parse('2026-12-12T15:00:00Z');
const MONDAY_NOON = Date.parse('2026-12-14T17:00:00Z');

/** 300 invented holdings: 200 have a price, 50 have a ticker nobody knows and 50 fail for now. */
const start = (): Asset[] => Array.from({ length: 300 }, (_, index) => ({
  id: `h${index}`, name: `Sample ${index}`, ticker: `NYSE:${index < 200 ? 'OK' : index < 250 ? 'NO' : 'ER'}${index}`, quantity: 1, costBasis: 1,
  currency: 'USD', owner: 'Alex', country: 'Canada', assetClass: 'ETF', autoUpdate: true, currentPrice: 10, priceAsOf: 1000,
}));

let clock: number;
let stored: Asset[];
const requests = vi.fn();
beforeEach(() => {
  localStorage.clear();
  stored = start();
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
  requests.mockReset();
  vi.stubGlobal('fetch', async (url: string) => {
    requests(url);
    const ticker = new URL(url).searchParams.get('ticker')!;
    const body = ticker.includes('OK') ? { price: 11, currency: 'USD', provider: 'yahoo', asOf: Math.min(clock, clock < MONDAY_NOON ? FRIDAY_CLOSE : clock) }
      : { price: null, provider: 'yahoo', error: 'No', issue: ticker.includes('NO') ? 'not_found' : 'temporary' };
    return new Response(JSON.stringify(body));
  });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** Opens Nexus, waits until it is quiet, closes it, and returns the number of requests it made. */
async function open(at: number) {
  clock = at;
  requests.mockClear();
  const hook = renderHook(() => {
    const [assets, setAssets] = useState(stored);
    return usePriceRefresh({
      uid: 'user', assets, baseRates: { USD: 1 }, loadRates: async () => null, ready: true, settings: DEFAULT_PRICE_PROVIDER_SETTINGS,
      savePrices: async (rows) => { const byId = new Map(rows.map((row) => [row.id, row])); stored = stored.map((row) => byId.get(row.id) ?? row); setAssets(stored); },
    });
  });
  await new Promise((resolve) => { setTimeout(resolve, 20); });
  await waitFor(() => expect(hook.result.current.isRefreshing).toBe(false), { timeout: 5000 });
  hook.unmount();
  return requests.mock.calls.length;
}

it('counts the requests for 300 holdings with 100 failing, while markets are closed', async () => {
  const counts = [await open(SATURDAY), await open(SATURDAY + 60_000), await open(SATURDAY + HOUR), await open(SATURDAY + HOUR + 60_000), await open(SATURDAY + 25 * HOUR)];
  expect(counts).toEqual([300, 0, 50, 0, 100]);
});

it('counts them while the market is open, when good prices are renewed too', async () => {
  const counts = [await open(MONDAY_NOON), await open(MONDAY_NOON + 60_000), await open(MONDAY_NOON + HOUR)];
  expect(counts).toEqual([300, 0, 250]);
});
