import { describe, expect, it } from 'vitest';
import type { Asset } from '../store/db';
import { addDay, dayOf, isWorthSaving, MAX_HISTORY_BYTES, totalOfToday } from './dailyTotals';
import type { DailyTotal } from './dailyTotals';
import { savedSize } from './sources';

// A Wednesday evening, after both markets closed.
const NOW = new Date('2026-12-16T23:00:00Z').getTime();
const RATES = { CAD: 1.4, INR: 90, USD: 1 };
const row = (over: Partial<Asset>): Asset => ({
  id: 'a', name: 'Sample', quantity: 10, costBasis: 500, currency: 'CAD', owner: 'Asha', country: 'Canada', assetClass: 'Stocks', autoUpdate: false, currentPrice: 100, ...over,
});
const listed = (over: Partial<Asset>) => row({ ticker: 'TSE:SMPL', autoUpdate: true, priceAsOf: NOW - 3_600_000, priceCheckedAt: NOW - 3_600_000, ...over });
const stale = { priceAsOf: NOW - 3 * 86_400_000, priceCheckedAt: NOW - 3 * 86_400_000 };
const day = (name: string, over: Partial<DailyTotal> = {}): DailyTotal => ({ day: name, currency: 'CAD', net: 1, owed: 0, owners: [{ owner: 'Asha', net: 1, owed: 0 }], rates: { CAD: 1.4, INR: 90 }, oldShare: 0, ...over });

describe('totalOfToday', () => {
  it('adds up everything in one currency, less debts, and per person', () => {
    const total = totalOfToday([
      listed({}),
      row({ currency: 'USD', owner: ' Ravi ' }),
      row({ currency: 'INR', owner: 'Ravi', currentPrice: 90, quantity: 100 }),
      row({ assetClass: 'Credit Card', quantity: 1, currentPrice: 200 }),
      row({ hiddenFromDashboard: true, currentPrice: 9999 }),
    ], 'CAD', RATES, NOW)!;
    expect(total).toEqual({
      day: dayOf(NOW), currency: 'CAD', net: 2340, owed: 200, oldShare: 0, rates: { CAD: 1.4, INR: 90 },
      owners: [{ owner: 'Asha', net: 800, owed: 200 }, { owner: 'Ravi', net: 1540, owed: 0 }],
    });
    expect(total.owners.reduce((sum, { net }) => sum + net, 0)).toBe(total.net);
  });

  it('says how much had an old price, and refuses when that is most of it', () => {
    expect(totalOfToday([listed({}), listed({ ...stale, quantity: 5 })], 'CAD', RATES, NOW)?.oldShare).toBe(0.33);
    expect(totalOfToday([listed({}), listed({ ...stale, quantity: 11 })], 'CAD', RATES, NOW)).toBeNull();
  });

  it('counts a connected account that was last read days ago as old', () => {
    const connected = { sourceManaged: true, connectedProvider: 'upstox' as const };
    expect(totalOfToday([row({ ...connected, lastUpdated: NOW - 3_600_000 })], 'CAD', RATES, NOW)?.oldShare).toBe(0);
    expect(totalOfToday([row({ ...connected, lastUpdated: NOW - 5 * 86_400_000 })], 'CAD', RATES, NOW)).toBeNull();
  });

  it('saves nothing without holdings, a rate or an amount', () => {
    expect(totalOfToday([], 'CAD', RATES, NOW)).toBeNull();
    expect(totalOfToday([row({})], 'CAD', null, NOW)).toBeNull();
    expect(totalOfToday([row({})], 'CAD', { CAD: 1.4 }, NOW)).toBeNull();
    expect(totalOfToday([row({ currentPrice: undefined, costBasis: NaN })], 'CAD', RATES, NOW)).toBeNull();
  });
});

describe('history', () => {
  it('replaces a day only when more of it has the latest price', () => {
    const history = [day('2026-12-16', { oldShare: 0.3 })];
    expect(isWorthSaving(history, day('2026-12-16', { oldShare: 0.28 }))).toBe(false);
    expect(isWorthSaving(history, day('2026-12-16', { oldShare: 0.1 }))).toBe(true);
    expect(isWorthSaving(history, day('2026-12-17', { oldShare: 0.4 }))).toBe(true);
    expect(addDay(history, day('2026-12-16', { net: 5 }))).toEqual([day('2026-12-16', { net: 5 })]);
  });

  it('keeps every recent day, then the last of each month, within its limit', () => {
    let history: DailyTotal[] = [];
    const start = Date.UTC(2015, 0, 1, 12);
    const owners = ['Asha', 'Ravi', 'Sample Holdings Limited'].map((owner) => ({ owner, net: 1234567.89, owed: 0 }));
    for (let index = 0; index < 12 * 365; index += 1) history = addDay(history, day(new Date(start + index * 86_400_000).toISOString().slice(0, 10), { owners }));
    expect(savedSize(history)).toBeLessThanOrEqual(MAX_HISTORY_BYTES);
    const older = history.slice(0, -400).map(({ day: name }) => name);
    expect(older.length).toBeGreaterThan(24);
    expect(new Set(older.map((name) => name.slice(0, 7))).size).toBe(older.length);
    expect(older.slice(0, -1).every((name) => Number(name.slice(8)) >= 28)).toBe(true);
  });
});
