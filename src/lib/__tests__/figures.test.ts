import { describe, expect, it } from 'vitest';
import type { Asset } from '../../store/db';
import { addUp, describeFreshness, labelOf, missingRates, sortRows, splitBy, toRows, valueHoldings } from '../figures';
import type { Dimension } from '../figures';
import { filterHoldings, listChips, NO_FILTER } from '../holdingsFilter';
import { listNeeds } from '../needs';
import type { SourceRow } from '../sources';

const NOW = Date.UTC(2026, 5, 17, 18);
const DAY = 86_400_000;
const rates = { USD: 1, CAD: 1.37, INR: 84.13 };
let id = 0;
const asset = (name: string, extra: Partial<Asset> = {}): Asset => {
  id += 1;
  const isPriced = Boolean(extra.ticker);
  return {
    id: `h${id}`, name, quantity: 1, currentPrice: 100, costBasis: 80, currency: 'CAD', owner: 'Alex', country: 'Canada', assetClass: isPriced ? 'Stocks' : 'Cash', holdingPlatform: 'Example Bank', autoUpdate: isPriced, lastUpdated: NOW - DAY,
    ...(isPriced ? { priceAsOf: NOW - 60_000, priceCheckedAt: NOW - 60_000, priceProvider: 'yahoo', previousClose: 99 } : {}), ...extra,
  };
};
const card = (extra: Partial<Asset> = {}) => asset('Card', { assetClass: 'Credit Card', currentPrice: 40.37, costBasis: 40.37, ...extra });
const value = (assets: Asset[], currency: 'CAD' | 'USD' | 'INR' = 'CAD', use: Record<string, number> | null = rates) => valueHoldings(assets, { currency, rates: use, people: [], now: NOW });

describe('totals', () => {
  const household = [
    asset('A', { ticker: 'AAA', currency: 'USD', quantity: 13, currentPrice: 341.27, owner: 'Alex' }), asset('B', { ticker: 'AAA', currency: 'USD', quantity: 7.5, currentPrice: 341.27, owner: 'Sam' }),
    asset('C', { ticker: 'NSE:CCC', currency: 'INR', country: 'India', quantity: 913, currentPrice: 1764.35 }), asset('D', { currentPrice: 38500.01 }), card({ currentPrice: 3240.19 }), card({ currency: 'INR', currentPrice: 18250.5, owner: 'Sam' }),
  ];
  // Worked out in whole cents per currency, apart from the code under test.
  const native = { USD: 20.5 * 341.27, INR: 913 * 1764.35 - 18250.5, CAD: 38500.01 - 3240.19 };

  it.each(['CAD', 'USD', 'INR'] as const)('take debts off, and agree to the cent however the list is arranged, in %s', (currency) => {
    const expected = (Object.keys(native) as Array<keyof typeof native>).reduce((sum, from) => sum + (native[from] / rates[from]) * rates[currency], 0);
    const holdings = value(household, currency);
    const { net, assets, owed } = addUp(holdings);
    expect(net).toBeCloseTo(expected, 2);
    expect(assets - owed).toBeCloseTo(net, 2);
    expect(owed).toBeGreaterThan(0);
    for (const isCombined of [true, false]) expect(toRows(holdings, isCombined).reduce((sum, row) => sum + row.value, 0)).toBeCloseTo(net, 2);
    for (const by of ['class', 'country', 'currency', 'platform', 'person'] as Dimension[]) {
      const labels = [...new Set(holdings.map((holding) => labelOf(holding, by)))];
      expect(labels.reduce((sum, label) => sum + addUp(holdings.filter((holding) => labelOf(holding, by) === label)).net, 0)).toBeCloseTo(net, 2);
      expect(splitBy(holdings, by).reduce((sum, part) => sum + part.value, 0)).toBeCloseTo(assets, 2);
    }
  });

  it('are not a number when an exchange rate is missing, rather than a part of the truth', () => {
    const holdings = value(household, 'CAD', { USD: 1, CAD: 1.37 });
    expect(addUp(holdings).net).toBeNaN();
    expect(missingRates(holdings)).toEqual(['INR']);
  });

  it('leave a debt and a holding without a cost out of the gain', () => {
    const totals = addUp(value([asset('A'), asset('Unknown', { costBasis: 0 }), card()]));
    expect(totals).toMatchObject({ gain: 20, cost: 80, withCost: 1, withoutCost: 1 });
  });

  it('give no change for the day until nearly everything has its latest price', () => {
    const fresh = asset('A', { ticker: 'AAA', quantity: 10 });
    const old = (quantity: number) => asset('Old', { ticker: 'OLD', quantity, priceAsOf: NOW - 9 * DAY, priceCheckedAt: NOW - 9 * DAY });
    expect(addUp(value([fresh])).day).toBeCloseTo(10);
    expect(addUp(value([fresh, old(1)])).day).toBeCloseTo(10);
    expect(addUp(value([fresh, old(5)])).day).toBeNull();
    expect(addUp(value([asset('Savings')])).day).toBeNull();
  });
});

describe('rows', () => {
  it('combine one ticker held in several accounts, but not two exchanges, two currencies or two names', () => {
    const rows = toRows(value([
      asset('Fund', { ticker: 'XIC', quantity: 2 }), asset('Fund', { ticker: 'XIC', quantity: 3, owner: 'Sam' }), asset('Fund', { ticker: 'XIC', currency: 'USD' }),
      asset('Fund', { ticker: 'NSE:XIC', country: 'India', currency: 'INR' }), asset('Savings'), asset('Savings'),
    ]), true);
    expect(rows.map(({ items }) => items.length)).toEqual([2, 1, 1, 1, 1]);
    expect(rows[0]).toMatchObject({ quantity: 5, value: 500, gain: 340 });
  });

  it('put what is not known last, whichever way they are sorted', () => {
    const rows = toRows(value([asset('None', { costBasis: 0 }), asset('Small', { costBasis: 90 }), asset('Big', { costBasis: 10 })]), true);
    const names = (isDown: boolean) => sortRows(rows, { by: 'gain', isDown }).map(({ main }) => main.asset.name);
    expect(names(true)).toEqual(['Big', 'Small', 'None']);
    expect(names(false)).toEqual(['Small', 'Big', 'None']);
  });
});

describe('describeFreshness', () => {
  const describeAll = (assets: Asset[]) => describeFreshness(value(assets), [], [], NOW);
  it('says when all is well', () => expect(describeAll([asset('A', { ticker: 'AAA' }), asset('Savings')])).toMatchObject({ text: 'Prices today, balances from the last 30 days', isOld: false }));
  it('names the oldest price and balance, and those nobody dated', () => {
    const { text, oldBalances } = describeAll([asset('A', { ticker: 'AAA', priceAsOf: NOW - 9 * DAY, priceCheckedAt: NOW - 9 * DAY }), asset('Savings', { lastUpdated: NOW - 46 * DAY }), asset('Home', { lastUpdated: undefined })]);
    expect(text).toBe('1 price out of date, the oldest from Jun 8. 1 balance older than 30 days, the oldest 46, and 1 with no date');
    expect(oldBalances.map(({ asset: { name } }) => name)).toEqual(['Savings', 'Home']);
  });
  it('does not raise the alarm over a small value', () => expect(describeAll([asset('Savings', { currentPrice: 100_000 }), asset('Coins', { currentPrice: 20, lastUpdated: NOW - 400 * DAY })]).isOld).toBe(false));
});

describe('listNeeds', () => {
  const none = { due: [], nameOf: (owner: string) => owner, attention: [], oldBalances: [] };
  it('names each thing once', () => {
    const [savings, gold] = value([asset('Savings'), asset('Gold')]);
    const due = [{ key: 'w', owner: 'Sam', platform: { id: 'wealthsimple', name: 'Wealthsimple' }, method: 'file', headline: 'Last updated 46 days ago', holdings: [savings.asset] }] as unknown as SourceRow[];
    expect(listNeeds({ ...none, due, oldBalances: [savings, gold] }).map(({ title, detail }) => [title, detail])).toEqual([['Update Wealthsimple', 'Sam. Last updated 46 days ago'], ['Check 1 balance', 'Gold']]);
  });
  it('is empty when nothing is due', () => expect(listNeeds(none)).toEqual([]));
});

describe('filterHoldings', () => {
  const holdings = value([
    asset('Winner', { costBasis: 50, comments: 'Keep' }), asset('Small loss', { costBasis: 102 }), asset('Big loss', { costBasis: 200 }),
    asset('Rupees', { currency: 'INR', country: 'India', currentPrice: 9000, costBasis: 9000, owner: 'Sam' }), card(),
  ]);
  const names = (change: Partial<typeof NO_FILTER>) => filterHoldings(holdings, { ...NO_FILTER, ...change }).map(({ asset: { name } }) => name);
  it.each([
    [{ show: 'gains' as const }, ['Winner']], [{ show: 'losses' as const }, ['Small loss', 'Big loss']], [{ show: 'down5' as const }, ['Big loss']], [{ hasNotes: true }, ['Winner']],
    [{ text: 'loss big' }, ['Big loss']], [{ text: 'sam' }, ['Rupees']], [{ valueTo: '0' }, ['Card']], [{ valueFrom: '99', valueTo: '120' }, ['Winner', 'Small loss', 'Big loss']], [{ gainFrom: '1' }, ['Winner']],
    [{ only: { ...NO_FILTER.only, country: ['Canada'], person: ['Alex'], class: ['Credit card'] } }, ['Card']],
  ])('%j', (change, expected) => expect(names(change)).toEqual(expected));
  it('ranks the largest by converted value', () => {
    const many = value([...Array.from({ length: 10 }, (_, index) => asset(`Fund ${index}`, { currentPrice: 500 })), asset('Rupees', { currency: 'INR', currentPrice: 9000 })]);
    expect(filterHoldings(many, { ...NO_FILTER, show: 'top10' }).map(({ asset: { name } }) => name)).not.toContain('Rupees');
  });
  it('gives each filter a chip that removes only that one', () => {
    const chips = listChips({ ...NO_FILTER, show: 'gains', only: { ...NO_FILTER.only, person: ['Sam'] } });
    expect(chips.map(({ label }) => label)).toEqual(['Sam', 'Gains']);
    expect(chips[0].without).toMatchObject({ show: 'gains', only: { person: [] } });
  });
});
