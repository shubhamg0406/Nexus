import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Asset } from '../store/db';
import { normalizePortfolio } from '../store/portfolioHelpers';
import { mergeRefreshedPrices, settleEditedPrice } from '../store/priceRefresh';
import { readBackup, restoreBackup } from './backup';
import { buildExportPayload } from './dataPortability';
import { valueHoldings } from './figures';
import { getScene } from './mockScenes';
import { findNumbers, isJump, markNumber, markOf, missingMarks, notePrice, sortNumbers } from './numberChecks';
import type { NumberCheck } from './numberChecks';
import type { RestorePoint, SourceRecord } from './sources';

const DAY = 86_400_000;
const NOW = Date.parse('2026-06-17T21:00:00Z');
const RATES = { USD: 1, CAD: 1.37, INR: 84 };
const make = (extra: Partial<Asset> = {}): Asset => ({
  id: 'a', name: 'Example Company', ticker: 'NASDAQ:EXCO', quantity: 100, costBasis: 9000, currentPrice: 100, previousClose: 99, currency: 'USD', owner: 'Alex', country: 'Canada', assetClass: 'Stocks',
  holdingPlatform: 'Example Broker', autoUpdate: true, priceAsOf: NOW - 3_600_000, priceCheckedAt: NOW - 60_000, lastUpdated: NOW - 60_000, ...extra,
});
const check = (assets: Asset[], points: RestorePoint[] = [], records: SourceRecord[] = []) => findNumbers(valueHoldings(assets, { currency: 'CAD', rates: RATES, people: [], records, now: NOW }), { rates: RATES, points });
const kinds = (assets: Asset[], points?: RestorePoint[], records?: SourceRecord[]) => check(assets, points, records).map(({ kind }) => kind);
const read = ({ text }: NumberCheck) => text.map((part) => (typeof part === 'string' ? part : 'units' in part ? part.units : `${part.currency} ${part.amount}`)).join('');

describe('a holding worth nothing', () => {
  it('is named with what settles it', () => {
    expect(check([make({ currentPrice: 0 })])).toMatchObject([{ kind: 'worth-zero', fix: { do: 'repair' } }]);
    expect(check([make({ currentPrice: undefined, costBasis: 0, priceIssue: 'not_found' })])).toMatchObject([{ kind: 'worth-zero', fix: { label: 'Check ticker' } }]);
    expect(check([make({ quantity: 0 })])).toMatchObject([{ kind: 'worth-zero', fix: { do: 'open' } }]);
    expect(check([make({ autoUpdate: false, ticker: undefined, currentPrice: 0 })])).toMatchObject([{ fix: { do: 'edit' } }]);
  });
  it('is fine for an empty bank account, a paid card, and one that was just added', () => {
    expect(kinds([make({ assetClass: 'Cash', autoUpdate: false, ticker: undefined, quantity: 1, currentPrice: 0, costBasis: 0 }), make({ id: 'b', assetClass: 'Credit Card', autoUpdate: false, ticker: undefined, quantity: 1, currentPrice: 0, costBasis: 0 })])).toEqual([]);
    expect(kinds([make({ currentPrice: undefined, costBasis: 0, priceAsOf: undefined, priceCheckedAt: undefined })])).toEqual([]);
  });
});

describe('the same holding twice', () => {
  it('names one of them, once', () => {
    const found = check([make({ statementIds: ['isin:X'] }), make({ id: 'b', statementIds: undefined, costBasis: 9040 })]);
    expect(found).toMatchObject([{ kind: 'twice', holding: { asset: { id: 'b' } }, fix: { do: 'open' } }]);
  });
  it('leaves two purchases, two accounts, two people and equal deposits alone', () => {
    const others: Array<Partial<Asset>> = [{ costBasis: 9900 }, { quantity: 60 }, { owner: 'Sam' }, { holdingPlatform: 'Other Bank' }, { purchaseDate: '2024-02-01' }];
    for (const other of others) expect(kinds([make({ purchaseDate: '2023-02-01' }), make({ id: 'b', ...other })])).toEqual([]);
    expect(kinds([make({ accountType: 'TFSA' }), make({ id: 'b', accountType: 'RRSP' })])).toEqual([]);
    const deposit = { ticker: undefined, autoUpdate: false, name: '5-year GIC', assetClass: 'Fixed income', quantity: 1, costBasis: 5000, currentPrice: 5000 };
    expect(kinds([make(deposit), make({ ...deposit, id: 'b' })])).toEqual([]);
  });
});

describe('prices', () => {
  const after = (asset: Asset, price: number, days: number): Asset => ({ ...asset, currentPrice: price, priceAsOf: NOW - 3_600_000, ...notePrice({ ...asset, priceAsOf: NOW - days * DAY }, price, NOW - 3_600_000) });

  it('sees a split until the units are changed or confirmed', () => {
    const split = after(make({ currentPrice: 400 }), 101, 2);
    expect(read(check([split])[0])).toContain('4-for-1 split looks like, and Nexus still has 100 units.');
    expect(kinds([{ ...split, quantity: 400 }])).toEqual([]);
    const record = { platformId: 'ibkr', platformName: 'Interactive Brokers', owner: 'Alex', method: 'file' as const, updatedAt: NOW - DAY };
    expect(kinds([{ ...split, holdingPlatform: 'Interactive Brokers' }], [], [record])).toEqual([]);
    expect(read(check([after(make({ currentPrice: 2 }), 20.4, 1)])[0])).toContain('1-for-10');
  });
  it('forgets it when the price comes back', () => {
    const wrong = after(make(), 50, 1);
    expect(kinds([wrong])).toEqual(['jump']);
    expect(kinds([{ ...wrong, currentPrice: 99 }])).toEqual([]);
  });
  it('takes ordinary falls, long gaps and crypto as they are', () => {
    for (const price of [60, 70, 130, 160]) expect(isJump(100, price)).toBe(false);
    expect(kinds([after(make({ currentPrice: 200 }), 100, 60)])).toEqual([]);
    expect(kinds([after(make({ currentPrice: 200, assetClass: 'Crypto' }), 100, 1)])).toEqual([]);
  });
  it('sees rupees that became dollars, and says it only once', () => {
    const found = check([after(make({ currentPrice: 8400 , costBasis: 700000 }), 101, 1)]);
    expect(found).toMatchObject([{ kind: 'currency', fix: { do: 'repair' } }]);
    expect(read(found[0])).toContain('exchange rate of the rupee');
  });
  it('sees one number in two currencies', () => {
    expect(check([make({ ticker: 'TSE:EXCO', currency: 'CAD', id: 'right' }), make({ ticker: 'TSE:EXCO', currency: 'USD', owner: 'Sam' })])).toMatchObject([{ kind: 'currency', holding: { asset: { id: 'a' } } }]);
    expect(kinds([make({ currentPrice: 137, currency: 'CAD', id: 'b', owner: 'Sam' }), make()])).toEqual([]);
  });
  it('sees a price that stood still for a month, but not one that has to', () => {
    const still = { priceSince: NOW - 40 * DAY, currentPrice: 87.3 };
    expect(kinds([make(still)])).toEqual(['still']);
    expect(kinds([make({ ...still, priceSince: NOW - 12 * DAY })])).toEqual([]);
    expect(kinds([make({ ...still, name: 'Example Money Market Fund' }), make({ ...still, id: 'b', ticker: 'NASDAQ:OTHER', currentPrice: 10 })])).toEqual([]);
  });
  it('keeps the first day of a price that does not move, and drops it when it does', () => {
    const first = make({ priceAsOf: NOW - 5 * DAY });
    const second = { ...first, priceAsOf: NOW - DAY, ...notePrice(first, 100, NOW - DAY) };
    expect(second.priceSince).toBe(NOW - 5 * DAY);
    expect(notePrice(second, 100, NOW).priceSince).toBe(NOW - 5 * DAY);
    expect(notePrice(second, 101, NOW).priceSince).toBeUndefined();
    expect(notePrice(make({ priceAsOf: undefined }), 50, NOW)).toEqual({ priceSince: undefined, priceJump: undefined });
  });
  it('is saved with a price, and leaves with a typed price or another ticker', () => {
    const shown = make({ priceSince: NOW - 40 * DAY, priceJump: { from: 400, to: 100, since: 1, at: 2, units: 100 } });
    expect(mergeRefreshedPrices([make()], [shown])[0]).toMatchObject({ priceSince: shown.priceSince, priceJump: shown.priceJump });
    for (const edit of [{ currentPrice: 12 }, { ticker: 'NASDAQ:OTHER' }]) {
      const saved = settleEditedPrice({ ...shown, ...edit }, shown, shown);
      expect([saved.priceSince, saved.priceJump]).toEqual([undefined, undefined]);
    }
    expect(settleEditedPrice({ ...shown, quantity: 400 }, shown, shown).priceJump).toEqual(shown.priceJump);
  });
});

describe('cost', () => {
  it('names the likely slip', () => {
    expect(read(check([make({ quantity: 150, costBasis: 90 })])[0])).toContain('cost of one unit');
    expect(read(check([make({ costBasis: 900_000 })])[0])).toContain('twice');
    expect(kinds([make({ costBasis: 100 * 100 * 70 })])).toEqual(['cost']);
    expect(kinds([make({ quantity: 5, costBasis: 0.5 })])).toEqual(['cost']);
  });
  it('believes large gains and losses, a home for $1, and leaves a missing cost to Home', () => {
    expect(kinds([make({ quantity: 20, costBasis: 20 * 100 / 200 })])).toEqual([]);
    expect(kinds([make({ costBasis: 100 * 100 * 25 })])).toEqual([]);
    expect(kinds([make({ costBasis: 0 })])).toEqual([]);
    expect(kinds([make({ ticker: undefined, autoUpdate: false, assetClass: 'Real estate', quantity: 1, costBasis: 1, currentPrice: 700_000 })])).toEqual([]);
  });
});

describe('units and the last statement', () => {
  const source = { platformId: 'ibkr', platformName: 'Interactive Brokers', owner: 'Alex', method: 'file' as const };
  const point = (units: number, method: 'file' | 'hand' = 'file'): RestorePoint => ({ at: NOW - DAY, summary: '', undo: { updateId: 'u', previousSource: null, source: { ...source, method }, holdings: { appliedAt: NOW - DAY, steps: [{ before: make({ quantity: 1 }), after: make({ quantity: units }) }] } } });
  it('finds a slipped digit, and nothing in an ordinary purchase or sale', () => {
    expect(read(check([make({ costBasis: 9000 })], [point(10)])[0])).toContain('Interactive Brokers said 10 on');
    for (const units of [100, 25, 130, 900]) expect(kinds([make()], [point(units)])).toEqual([]);
    expect(kinds([make()], [point(10, 'hand')])).toEqual([]);
  });
  it('knows that a split changes them', () => {
    expect(kinds([make({ priceJump: { from: 1000, to: 100, since: 1, at: 2, units: 10 } })], [point(10)])).toEqual([]);
  });
});

describe('“This is right”', () => {
  it('holds until that number changes', () => {
    const [found] = check([make({ quantity: 150, costBasis: 90 })]);
    const saved = markNumber([], markOf(found, 1), true);
    const open = (extra: Partial<Asset>) => sortNumbers(check([make({ quantity: 150, costBasis: 90, ...extra })]), saved).open.length;
    expect(open({})).toBe(0);
    expect(open({ currentPrice: 104 })).toBe(0);
    expect(open({ costBasis: 80 })).toBe(1);
    expect(sortNumbers([found], saved).right).toEqual([found]);
    expect(markNumber(saved, markOf(found), false)).toEqual([]);
  });
  it('is in a backup, and what was said here stays', () => {
    const [found] = check([make({ quantity: 150, costBasis: 90 })]);
    const mark = markOf(found, 1);
    const { data } = readBackup(JSON.parse(JSON.stringify(buildExportPayload({ assets: [make({ quantity: 150, costBasis: 90 })], assetClasses: [], baseCurrency: 'CAD', rightNumbers: [mark] }))));
    const counts = { added: 1, changed: 0, removed: 0 };
    expect(restoreBackup(normalizePortfolio({}), { data, mode: 'merge', expected: counts }).portfolio.rightNumbers).toEqual([mark]);
    expect(missingMarks([{ ...mark, numbers: 'other' }], [mark, { holdingId: 3 }, null])).toEqual([]);
  });
});

/** Always the same numbers, so that a failure can be repeated. */
function random(seed: number) {
  let state = seed;
  return () => { state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296; return state / 4_294_967_296; };
}

/** Forty invented holdings with ordinary oddities, whose prices moved for sixty days. */
function portfolio(seed: number): Asset[] {
  const next = random(seed);
  const pick = <T,>(list: T[]) => list[Math.floor(next() * list.length)];
  const assets = Array.from({ length: 40 }, (_, index): Asset => {
    const currency = pick<Asset['currency']>(['CAD', 'USD', 'INR']);
    const kind = pick(['Stocks', 'Stocks', 'ETF', 'Mutual funds', 'Crypto', 'Fixed income', 'Cash', 'Gold', 'Real estate', 'Credit Card']);
    const isPriced = ['Stocks', 'ETF', 'Mutual funds', 'Crypto'].includes(kind);
    const price = isPriced ? Math.exp(next() * 8 - 1) : 100 + next() * 90_000;
    // From a loss of 95% to a hundredfold.
    const grown = Math.exp(next() ** 3 * 4.6 - (next() < 0.15 ? next() * 3 : next() * 0.5));
    const quantity = isPriced ? pick([1, 5, 10, 25, 50, 100, 100, 250, Math.round(next() * 3000) + 1, next() * 40 + 0.1]) : kind === 'Gold' ? 50 : 1;
    const isSteady = kind === 'Mutual funds' && next() < 0.1;
    return make({
      id: `h${index}`, name: isSteady ? 'Example Liquid Fund' : `Example ${kind} ${index}`, assetClass: kind, currency, country: currency === 'INR' ? 'India' : 'Canada', ticker: isPriced ? `${currency === 'INR' ? 'NSE' : currency === 'CAD' ? 'TSE' : 'NASDAQ'}:EX${Math.floor(next() * 30)}${currency[0]}` : undefined,
      owner: pick(['Alex', 'Sam', 'Example Inc']), accountType: pick([undefined, 'TFSA', 'RRSP', 'Non-registered']), holdingPlatform: pick(['Interactive Brokers', 'Wealthsimple', 'Zerodha', 'Example Bank']),
      autoUpdate: isPriced, quantity, currentPrice: price, costBasis: next() < 0.08 ? 0 : quantity * price / grown, lastUpdated: NOW - 20 * DAY, priceAsOf: NOW - 60 * DAY,
      ...(['Cash', 'Credit Card'].includes(kind) && next() < 0.2 ? { currentPrice: 0, costBasis: 0 } : {}),
    });
  });
  return assets.map((asset) => {
    if (!asset.autoUpdate) return asset;
    let now = asset;
    for (let ago = 59; ago >= 0; ago -= 1) {
      const isWeekend = [0, 6].includes(new Date(NOW - ago * DAY).getUTCDay());
      const isBad = next() < 0.004;
      // Sometimes nobody opens Nexus for days.
      if (next() < 0.3) continue;
      const price = isWeekend || now.name === 'Example Liquid Fund' ? now.currentPrice! : now.currentPrice! * (isBad ? 0.62 + next() * 0.1 : 1 + (next() - 0.5) * (asset.assetClass === 'Crypto' ? 0.16 : 0.07));
      const at = isWeekend ? now.priceAsOf! : NOW - ago * DAY - 3_600_000;
      now = { ...now, ...notePrice(now, price, at), currentPrice: price, previousClose: now.currentPrice, priceAsOf: at, priceCheckedAt: NOW - ago * DAY };
    }
    return now;
  });
}

describe('ordinary portfolios', () => {
  it('have nothing to check, in 1,000 invented ones of 40 holdings', () => {
    const wrong = Array.from({ length: 1000 }, (_, seed) => check(portfolio(seed + 1)).map((found) => `${seed + 1}: ${found.title}. ${read(found)}`)).flat();
    expect(wrong).toEqual([]);
  });
});

describe('the invented households', () => {
  afterEach(() => vi.unstubAllGlobals());
  const numbersOf = (scene: string) => {
    vi.stubGlobal('window', { location: { href: `http://localhost/?scene=${scene}` } });
    const { assets, sources, restorePoints } = getScene()!;
    return findNumbers(valueHoldings(assets, { currency: 'CAD', rates: RATES, people: [], records: sources }), { rates: RATES, points: restorePoints });
  };
  it.each(['new', 'home', 'old', 'long', 'loss', 'big', '40', '200'])('has none in “%s”', (scene) => expect(numbersOf(scene).map(read)).toEqual([]));
  it('has one of each in “numbers”', () => expect(numbersOf('numbers').map(({ kind }) => kind).sort()).toEqual(['cost', 'currency', 'jump', 'still', 'twice', 'units', 'worth-zero']));
});
