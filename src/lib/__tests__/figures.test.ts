import { describe, expect, it } from 'vitest';
import type { Asset } from '../../store/db';
import { addUp, labelOf, missingRates, sortRows, splitBy, toRows, valueHoldings, yearlyReturn } from '../figures';
import type { Dimension } from '../figures';
import { describeAge, describePlaces, describePrices } from '../freshness';
import { hideAmounts } from '../hideAmounts';
import { listPoints } from '../history';
import { filterHoldings, listChips, listOptions, NO_FILTER, TAX_LOSS, toggleFilter } from '../holdingsFilter';
import type { HoldingsFilter } from '../holdingsFilter';
import { change, money } from '../money';
import { deadlineOf, listRoomReminders } from '../roomReminders';
import type { SourceRecord } from '../sources';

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
    for (const by of ['class', 'account', 'country', 'currency', 'platform', 'person'] as Dimension[]) {
      const labels = [...new Set(holdings.map((holding) => labelOf(holding, by)))];
      expect(labels.reduce((sum, label) => sum + addUp(holdings.filter((holding) => labelOf(holding, by) === label)).net, 0)).toBeCloseTo(net, 2);
      expect(splitBy(holdings, by).reduce((sum, part) => sum + part.value, 0)).toBeCloseTo(assets, 2);
    }
  });

  it('treat US dollars as US dollars, and not as Canadian ones', () => {
    const holdings = value([asset('Fund', { currency: 'USD', currentPrice: 100, costBasis: 50 }), asset('Savings', { currentPrice: 137 })]);
    expect(splitBy(holdings, 'currency')).toEqual([{ label: 'USD', value: 137, share: 0.5 }, { label: 'CAD', value: 137, share: 0.5 }]);
    expect(addUp(value([asset('Fund', { currency: 'USD', currentPrice: 100 })], 'USD')).net).toBe(100);
  });

  it('are not a number when an exchange rate is missing, rather than a part of the truth', () => {
    const holdings = value(household, 'CAD', { USD: 1, CAD: 1.37 });
    expect(addUp(holdings).net).toBeNaN();
    expect(missingRates(holdings)).toEqual(['INR']);
  });

  it('leave a debt and a holding without a cost out of the gain', () => {
    const totals = addUp(value([asset('A'), asset('Unknown', { assetClass: 'Gold', costBasis: 0 }), asset('Savings', { costBasis: 0 }), card()]));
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

describe('yearlyReturn', () => {
  const bought = (purchaseDate?: string, extra: Partial<Asset> = {}) => asset('A', { purchaseDate, costBasis: 50, ...extra });
  const twoYears = new Date(NOW - 2 * 365.25 * DAY).toISOString();
  it('needs one purchase date and a cost for everything in the group', () => {
    expect(yearlyReturn(value([bought(twoYears), bought(twoYears, { currentPrice: 300, costBasis: 50 })]), NOW)).toBeCloseTo(1);
    for (const group of [[bought(twoYears), bought('2025-01-01')], [bought(twoYears), bought()], [bought(twoYears), card()], [bought()], []]) expect(yearlyReturn(value(group), NOW)).toBeNull();
  });
});

describe('places', () => {
  it('has a name for a home and gold, and still says when a place is missing', () => {
    const names = [asset('Home', { assetClass: 'Real estate' }), asset('Coins', { assetClass: 'Gold' }), asset('Savings'), asset('Bar', { assetClass: 'Gold', holdingPlatform: 'Example Vault' })].map((one, index) => (index === 3 ? one : { ...one, holdingPlatform: '' }));
    expect(value(names).map(({ platform }) => platform)).toEqual(['Property and valuables', 'Property and valuables', 'No place named', 'Example Vault']);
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

describe('freshness', () => {
  const old = { priceAsOf: NOW - 9 * DAY, priceCheckedAt: NOW - 9 * DAY };
  it('names the date of the prices, and the oldest when some are out of date', () => {
    expect(describePrices(value([asset('A', { ticker: 'AAA' })]), NOW)).toEqual({ text: 'Prices are from today', old: 0 });
    expect(describePrices(value([asset('A', { ticker: 'AAA', ...old }), asset('B', { ticker: 'BBB', ...old })]), NOW)).toEqual({ text: '2 prices are out of date, the oldest from Jun 8', old: 2 });
    expect(describePrices(value([asset('Savings')]), NOW).text).toBe('');
  });
  it('does not raise the alarm over a small value', () => expect(describePrices(value([asset('Savings', { currentPrice: 100_000 }), asset('Coin', { ticker: 'AAA', currentPrice: 20, ...old }), asset('A', { ticker: 'AAB' })]), NOW).old).toBe(0));
  it.each([
    ['Savings', { lastUpdated: NOW - 91 * DAY }, true], ['Savings', { lastUpdated: NOW - 89 * DAY }, false], ['Gold', { assetClass: 'Gold', lastUpdated: NOW - 900 * DAY }, false],
    ['Home', { assetClass: 'Real estate', lastUpdated: NOW - 300 * DAY }, false], ['Home', { assetClass: 'Real estate', lastUpdated: NOW - 370 * DAY }, true],
  ] as Array<[string, Partial<Asset>, boolean]>)('says when a typed value is old: %s %j', (name, extra, isOld) => expect(value([asset(name, extra)])[0].isOld).toBe(isOld));
  it('dates a quantity by the update of its place, never by a price check', () => {
    const records: SourceRecord[] = [{ platformId: 'wealthsimple', platformName: 'Wealthsimple', owner: 'Alex', method: 'file', updatedAt: NOW - 40 * DAY }];
    const holdings = [asset('A', { ticker: 'AAA', holdingPlatform: 'Wealthsimple', lastUpdated: NOW }), asset('B', { ticker: 'BBB', holdingPlatform: 'Webull', lastUpdated: NOW })];
    const [known, unknown] = valueHoldings(holdings, { currency: 'CAD', rates, people: [], records, now: NOW });
    expect(known).toMatchObject({ updatedAt: NOW - 40 * DAY, isOld: true });
    expect(unknown).toMatchObject({ updatedAt: null, isOld: false });
    expect(describeAge(null)).toBe('date not known');
  });
  it('names three places, or two and how many more', () => {
    expect(describePlaces(['A'])).toBe('1 place needs an update: A');
    expect(describePlaces(['A', 'B', 'C'])).toBe('3 places need an update: A, B and C');
    expect(describePlaces(['A', 'B', 'C', 'D'])).toBe('4 places need an update: A, B and 2 more');
  });
});

describe('hidden amounts', () => {
  it('say nothing about size or sign, and never make an unknown amount look known', () => {
    hideAmounts(true);
    try {
      expect(new Set([money(5, 'CAD'), money(-9_000_000, 'CAD', 2), change(120, 'CAD')])).toEqual(new Set(['$ •••••']));
      expect(money(Number.NaN, 'CAD')).toBe('Not known');
    } finally { hideAmounts(false); }
    expect(money(5, 'CAD')).toBe('$5');
  });
});

describe('listPoints', () => {
  it('uses saved days at their own rates, for the chosen people, and today from the screen', () => {
    const at = new Date(2026, 5, 17, 12).getTime();
    const saved = { currency: 'USD' as const, net: 30, owed: 0, owners: [{ owner: 'Alex', net: 10, owed: 0 }, { owner: 'Sam', net: 20, owed: 0 }], rates: { CAD: 1.5, INR: 80 }, oldShare: 0 };
    const points = listPoints([{ ...saved, day: '2026-06-15' }, { ...saved, day: '2026-06-17' }], { currency: 'CAD', main: 'CAD', isCounted: (owner) => owner === 'Alex', today: 99, now: at });
    expect(points.map((point) => point.value)).toEqual([15, 99]);
  });
});

describe('contribution reminders', () => {
  it('know the last day of each period', () => {
    expect(deadlineOf({ programCode: 'CA_RRSP', periodKey: '2026' })).toEqual(new Date(2027, 2, 1));
    expect(deadlineOf({ programCode: 'IN_PPF', periodKey: '2026-27' })).toEqual(new Date(2027, 2, 31));
    expect(deadlineOf({ programCode: 'CA_TFSA', periodKey: '2026' })).toBeNull();
  });
  it('show only close to the deadline, while there is room', () => {
    const finance = (openingRoom: number) => ({ people: [{ id: 'p', displayName: 'Alex', sourceOwnerLabel: 'Alex' }], contributionEvents: [], roomRecords: [{ id: 'r', personId: 'p', programCode: 'CA_RRSP', periodKey: '2026', currency: 'CAD', openingRoom, adjustments: 0 }] }) as unknown as Parameters<typeof listRoomReminders>[0];
    expect(listRoomReminders(finance(5000), new Date(2027, 1, 1).getTime())).toMatchObject([{ name: 'Alex', program: 'RRSP', remaining: 5000 }]);
    for (const [room, day] of [[5000, new Date(2026, 11, 1)], [5000, new Date(2027, 2, 3)], [0, new Date(2027, 1, 1)]] as Array<[number, Date]>) expect(listRoomReminders(finance(room), day.getTime())).toEqual([]);
  });
});

describe('filterHoldings', () => {
  const holdings = value([
    asset('Winner', { costBasis: 50, comments: 'Keep' }), asset('Small loss', { costBasis: 102 }), asset('Big loss', { costBasis: 200 }),
    asset('Rupees', { currency: 'INR', country: 'India', currentPrice: 9000, costBasis: 9000, owner: 'Sam' }), asset('Unknown', { assetClass: 'Gold', costBasis: 0 }), card(),
  ]);
  const names = (filter: Partial<HoldingsFilter>) => filterHoldings(holdings, { ...NO_FILTER, ...filter }).map(({ asset: { name } }) => name);
  it.each([
    [{ only: { result: ['In profit'] } }, ['Winner']], [{ only: { result: ['At a loss'] } }, ['Small loss', 'Big loss']], [{ only: { result: [TAX_LOSS] } }, ['Big loss']], [{ only: { result: ['No purchase price'] } }, ['Unknown']],
    [{ text: 'keep' }, ['Winner']], [{ text: 'loss big' }, ['Big loss']], [{ text: 'sam' }, ['Rupees']],
    [{ only: { country: ['Canada'], class: ['Credit card'] } }, ['Card']], [{ only: { country: ['Canada', 'India'], result: ['No gain or loss'] } }, ['Rupees', 'Card']],
  ] as Array<[Partial<HoldingsFilter>, string[]]>)('%j', (filter, expected) => expect(names(filter)).toEqual(expected));
  it('gives each filter a chip that takes only that one away', () => {
    const filter = toggleFilter(toggleFilter(NO_FILTER, 'country', 'India'), 'result', 'In profit');
    expect(listChips(filter)).toEqual([{ key: 'country', label: 'India' }, { key: 'result', label: 'In profit' }]);
    expect(listChips(toggleFilter(filter, 'country', 'India'))).toEqual([{ key: 'result', label: 'In profit' }]);
    expect(listOptions(holdings, 'country')).toEqual(['Canada', 'India']);
  });
});
