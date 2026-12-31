import { describe, expect, it } from 'vitest';
import type { Asset } from '../store/db';
import { normalizePortfolio } from '../store/portfolioHelpers';
import type { PortfolioDocument } from '../store/portfolioHelpers';
import { readBackup, countChanges, restoreBackup } from './backup';
import { addUpPeriod, upToNow } from './changePeriods';
import type { Period } from './changePeriods';
import { addMonth, readMonths, saveChange, SPLIT_CURRENCIES } from './changeParts';
import type { MonthParts } from './changeParts';
import { buildExportPayload } from './dataPortability';
import { planByHand } from './holdingsUpdate';
import { convertAmount, getCurrentTotal } from './portfolioMetrics';
import { applyHoldingsUpdate, savedSize, undoHoldingsUpdate } from './sources';
import type { HoldingsUpdateInput, HoldingsUpdateRecord } from './sources';

const DAY = 86_400_000;
const START = Date.UTC(2027, 0, 10, 17);
const RATES = { CAD: 1.4, INR: 84 };
const make = (extra: Partial<Asset> = {}): Asset => ({ id: 'a', name: 'Example Company', ticker: 'NASDAQ:EXCO', quantity: 100, costBasis: 5000, currentPrice: 100, currency: 'USD', owner: 'Alex', country: 'Canada', assetClass: 'Stocks', holdingPlatform: 'Example Broker', autoUpdate: true, ...extra });
const cash = (value: number, extra: Partial<Asset> = {}) => make({ id: 'cash', name: 'Savings', ticker: undefined, assetClass: 'Cash', quantity: 1, currentPrice: value, costBasis: value, currency: 'CAD', autoUpdate: false, ...extra });
const source = { platformId: 'ibkr', platformName: 'Interactive Brokers', owner: 'Alex', method: 'file' as const };

/** A household that saves a day whenever it is told to. */
class Home {
  portfolio: PortfolioDocument;
  first = { total: {} as Record<string, number[]>, rates: RATES };
  constructor(assets: Asset[], public now = START, public rates = RATES) { this.portfolio = normalizePortfolio({ assets }); }
  set(change: (assets: Asset[]) => Asset[]) { this.portfolio = { ...this.portfolio, assets: change(this.portfolio.assets) }; return this; }
  edit(id: string, extra: Partial<Asset>) { return this.set((assets) => assets.map((asset) => (asset.id === id ? { ...asset, ...extra } : asset))); }
  update(edits: Parameters<typeof planByHand>[1], more: Partial<HoldingsUpdateInput> = {}) {
    const { portfolio, undo } = applyHoldingsUpdate(this.portfolio, { changes: planByHand(this.portfolio.assets, edits, this.now), source, ...more }, this.now);
    this.portfolio = portfolio;
    return undo;
  }
  save(days = 1) {
    this.now += days * DAY;
    if (!this.portfolio.changeBase) this.first = { total: this.totals(), rates: this.rates };
    // As Firestore gives it back.
    this.portfolio = JSON.parse(JSON.stringify({ ...this.portfolio, ...saveChange(this.portfolio, this.portfolio.assets, this.rates, 'CAD', this.now) }));
    return this;
  }
  totals() {
    const totals: Record<string, number[]> = {};
    for (const asset of this.portfolio.assets.filter((each) => !each.hiddenFromDashboard)) totals[asset.owner] = SPLIT_CURRENCIES.map((to, index) => (totals[asset.owner]?.[index] ?? 0) + convertAmount(getCurrentTotal(asset), asset.currency, to, { USD: 1, ...this.rates }));
    return totals;
  }
  get months(): MonthParts[] { return this.portfolio.changeMonths ?? []; }
  /** All months together, in one currency. */
  sum(owner = 'Alex', currency = 1) {
    const parts: Record<string, number> = {};
    for (const one of this.months.flatMap(({ owners }) => owners).filter((each) => each.owner === owner)) {
      for (const [name, part] of Object.entries({ money: one.money, growth: one.growth, exchange: one.exchange, paid: one.paid ?? [0, 0, 0], ...one.unknown })) if (part![currency]) parts[name] = Math.round(((parts[name] ?? 0) + part![currency]) * 100) / 100;
    }
    return Object.fromEntries(Object.entries(parts).filter(([, value]) => value));
  }
}
const openHome = (assets: Asset[] = [make()]) => new Home(assets).save();

describe('what a change is made of', () => {
  it('starts with something to compare with, and nothing for the time before', () => {
    const home = openHome();
    expect(home.months).toEqual([]);
    expect(home.portfolio.changeBase).toMatchObject({ day: '2027-01-11', groups: [{ owner: 'Alex', currency: 'USD', kind: 'held', worth: 10_000, units: { a: 100 } }] });
    expect(JSON.stringify(home.portfolio.changeBase)).not.toMatch(/price/i);
  });

  it('follows the formula, with what price and rate did together in growth', () => {
    const home = openHome();
    home.rates = { CAD: 1.5, INR: 84 };
    home.update({ a: { quantity: 110 } }, { newMoney: 'yes' });
    home.edit('a', { currentPrice: 120 }).save();
    // In CAD: 10 × 120 × 1.5, 100 × 100 × (1.5 − 1.4), and 100 × (120 − 100) × 1.5.
    expect(home.sum('Alex', 0)).toEqual({ money: 1800, exchange: 1000, growth: 3000 });
    expect(home.sum('Alex', 1)).toEqual({ money: 1200, growth: 2000 });
  });

  it.each([['yes', 'money'], ['no', 'inside'], ['unsure', 'unanswered'], [undefined, 'unanswered']] as const)('takes “%s” as %s', (newMoney, part) => {
    const home = openHome();
    home.update({ a: { quantity: 90 } }, { newMoney });
    expect(home.save().sum()).toEqual({ [part]: -1000 });
    expect(home.portfolio.holdingsUpdates![0].moved).toBeUndefined();
  });

  it('never puts what nobody explained into growth', () => {
    expect(openHome().edit('a', { quantity: 130 }).save().sum()).toEqual({ edited: 3000 });
    expect(openHome().set((assets) => [...assets, make({ id: 'b' })]).save().sum()).toEqual({ edited: 10_000 });
    expect(openHome([make(), cash(500)]).edit('cash', { currentPrice: 700 }).save().sum('Alex', 0)).toEqual({ edited: 200 });
    expect(openHome([make({ sourceManaged: true })]).edit('a', { quantity: 120 }).save().sum()).toEqual({ linked: 2000 });
    expect(openHome([make({ hiddenFromDashboard: true })]).edit('a', { hiddenFromDashboard: false }).save().sum()).toEqual({ edited: 10_000 });
  });

  it('counts a deposit into a balance as money', () => {
    const home = openHome([cash(500)]);
    home.update({ cash: { value: 800 } }, { newMoney: 'yes' });
    expect(home.save().sum('Alex', 0)).toEqual({ money: 300 });
  });

  it('knows what a sold holding was worth from its update, and says so when nothing tells', () => {
    const home = openHome([make(), make({ id: 'b', currentPrice: 50 })]);
    home.edit('a', { currentPrice: 110 });
    home.update({ a: { remove: true } });
    expect(home.save().sum()).toEqual({ unanswered: -11_000, growth: 1000 });
    expect(openHome([make(), make({ id: 'b' })]).set((assets) => assets.slice(1)).save().sum()).toEqual({ left: -10_000 });
  });

  it('does not take a cost for a price, or a corrected currency for growth', () => {
    expect(openHome([make({ currentPrice: undefined })]).edit('a', { currentPrice: 100 }).save().sum()).toEqual({ noPrice: 5000 });
    expect(openHome().edit('a', { currency: 'CAD' }).save().sum().growth).toBeUndefined();
  });

  it('has nothing for a split, on the same day or later, also when an update brings the units', () => {
    const jump = { from: 100, to: 25, since: START, at: START + 1.5 * DAY, units: 100 };
    const later = openHome().edit('a', { currentPrice: 25, priceJump: jump }).save();
    expect(later.sum()).toEqual({ growth: -7500 });
    expect(later.edit('a', { quantity: 400 }).save().sum()).toEqual({});
    const file = openHome().edit('a', { currentPrice: 25, priceJump: jump });
    file.update({ a: { quantity: 400 } }, { newMoney: 'yes' });
    expect(file.save().sum()).toEqual({});
    // Later purchases are purchases again.
    expect(later.edit('a', { quantity: 1600 }).save().sum()).toEqual({ edited: 30_000 });
  });

  it('counts units bought with their own dividends as growth', () => {
    const home = openHome();
    home.update({}, {});
    home.save(40);
    home.update({ a: { quantity: 102 } }, { newMoney: 'yes', dividends: { add: [{ id: 'ibkr:x:1', holdingId: 'a', name: 'Example Company', owner: 'Alex', day: '2027-02-10', currency: 'USD', amount: 150, reinvested: true }] } });
    expect(home.save().sum()).toEqual({ money: 50, growth: 150 });
  });

  it('takes back what it counted when an update is undone, and nothing when it was not counted yet', () => {
    for (const isCounted of [true, false]) {
      const home = openHome([make(), cash(100)]);
      home.update({}, {});
      const undo = home.update({ a: { quantity: 150 }, cash: { value: 400 } }, { newMoney: 'yes' });
      if (isCounted) expect(home.save().sum('Alex', 0)).toEqual({ money: 7300 });
      home.portfolio = undoHoldingsUpdate(home.portfolio, undo).portfolio;
      expect(home.save().sum('Alex', 0)).toEqual({});
      expect(home.save().sum('Alex', 0)).toEqual({});
    }
  });

  it('gives dividends a part of their own only where a balance rose by them, also when that is undone', () => {
    const dividends = { add: [{ id: 'ibkr:x:1', holdingId: 'a', name: 'Example Company', owner: 'Alex', day: '2027-02-10', currency: 'CAD' as const, amount: 80, tax: 20 }] };
    for (const [value, newMoney, parts] of [[150, 'no', { paid: 50, }], [400, 'yes', { paid: 60, money: 240 }], [90, 'yes', { money: -10 }], [100, 'yes', {}]] as const) {
      const home = openHome([make(), cash(100)]);
      home.update({}, {});
      home.save(40);
      const undo = home.update({ cash: { value } }, { newMoney, dividends });
      expect(home.save().sum('Alex', 0)).toEqual(parts);
      home.portfolio = undoHoldingsUpdate(home.portfolio, undo).portfolio;
      expect(home.save().sum('Alex', 0)).toEqual({});
    }
  });

  it('moves between two people without anything new in the household', () => {
    const home = openHome().edit('a', { owner: 'Sam', currentPrice: 110 }).save();
    expect([home.sum('Alex'), home.sum('Sam')]).toEqual([{ edited: -11_000, growth: 1000 }, { edited: 11_000 }]);
  });
});

describe('months', () => {
  it('counts a gap in the month Nexus was opened again, from the day before the gap', () => {
    const home = openHome().edit('a', { currentPrice: 101 }).save().edit('a', { currentPrice: 103 }).save(50);
    expect(home.months.map(({ month, since, until, owners }) => [month, since, until, owners[0].growth[1]])).toEqual([['2027-01', '2027-01-11', '2027-01-12', 100], ['2027-03', '2027-01-12', '2027-03-03', 200]]);
  });

  it('saving the same day again adds only what came since', () => {
    const home = openHome().edit('a', { currentPrice: 101 }).save().edit('a', { currentPrice: 102 }).save(0).save(0);
    expect(home.months).toHaveLength(1);
    expect(home.sum()).toEqual({ growth: 200 });
  });

  it('keeps two years of months, then whole years, and loses nothing', () => {
    const home = openHome();
    for (let month = 0; month < 60; month += 1) home.edit('a', { currentPrice: 101 + month }).save(30);
    const names = home.months.map(({ month }) => month);
    expect(names.slice(0, 4)).toEqual(['2027', '2028', '2029', '2030-01']);
    expect(home.months.every(({ since }, index, all) => !index || all[index - 1].until === since)).toBe(true);
    expect(home.sum()).toEqual({ growth: 6000 });
  });

  it('starts a new entry after a break, so that a page can say from when it adds up', () => {
    const list = addMonth([{ month: '2027-01', since: '2027-01-01', until: '2027-01-05', owners: [] }], '2027-01-09', '2027-01-10', []);
    expect(list.map(({ since }) => since)).toEqual(['2027-01-01', '2027-01-09']);
  });
});

describe('copies', () => {
  const copyOf = ({ portfolio }: Home) => readBackup(JSON.parse(JSON.stringify(buildExportPayload({ ...portfolio, assetClasses: [], baseCurrency: 'CAD' })))).data;
  const restore = (home: Home, data: ReturnType<typeof copyOf>) => {
    const { portfolio, undo } = restoreBackup(home.portfolio, { data, mode: 'replace', expected: countChanges(home.portfolio.assets, data, 'replace') }, home.now);
    home.portfolio = portfolio;
    return undo;
  };
  it('bring both fields to an empty portfolio, go on from there, and leave with Undo', () => {
    const old = openHome().edit('a', { currentPrice: 101 }).save();
    const home = new Home([], old.now);
    const undo = restore(home, copyOf(old));
    expect([home.portfolio.changeMonths, home.portfolio.changeBase]).toEqual([old.portfolio.changeMonths, old.portfolio.changeBase]);
    const undone = undoHoldingsUpdate(home.portfolio, undo).portfolio;
    expect([undone.changeMonths, undone.changeBase]).toEqual([[], null]);
    home.edit('a', { currentPrice: 103 }).save();
    expect(home.sum()).toEqual({ growth: 300 });
  });
  it('never replace what was counted here, and what they change is not growth', () => {
    const home = openHome().edit('a', { currentPrice: 101 }).save();
    const data = copyOf(home);
    home.edit('a', { quantity: 50 }).save();
    const before = home.portfolio.changeBase;
    restore(home, data);
    expect([home.months.length, home.portfolio.changeBase]).toEqual([1, before]);
    expect(home.save().sum()).toEqual({ growth: 100 });
  });
  it('are read with care', () => {
    expect(readMonths([null, { month: 'x' }, { month: '2027-01', since: '2027-01-01', until: '2027-01-02', owners: [{ owner: 'Alex', money: [1, 2], growth: [0, 0, 0], exchange: [0, 0, 0], unknown: {} }] }])).toEqual([]);
    expect(saveChange({ changeBase: { day: 'x' } as never }, [make()], RATES, 'CAD', START).changeMonths).toBeUndefined();
  });
});

function random(seed: number) {
  let state = seed;
  return () => { state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296; return state / 4_294_967_296; };
}

it('always adds up to the change, for each person, to the cent and in each currency, in 300 invented households', () => {
  for (let seed = 1; seed <= 300; seed += 1) {
    const next = random(seed);
    const pick = <T,>(list: T[]) => list[Math.floor(next() * list.length)];
    let made = 0;
    const invent = (): Asset => {
      made += 1;
      const extra = { id: `h${made}`, ticker: `NASDAQ:EX${made}`, owner: pick(['Alex', 'Sam', 'Example Inc']), currency: pick<Asset['currency']>(['CAD', 'USD', 'INR']), quantity: Math.round(next() * 5000) / 10, currentPrice: next() * 900 + 0.01, costBasis: next() * 9000 };
      return pick([() => make(extra), () => make(extra), () => cash(next() * 9000, { ...extra, ticker: undefined, quantity: 1 }), () => cash(next() * 900, { ...extra, ticker: undefined, name: 'Card', assetClass: 'Credit Card', quantity: 1 }), () => make({ ...extra, currentPrice: undefined }), () => make({ ...extra, sourceManaged: true, connectedProvider: pick(['upstox', 'splitwise']) as never })])();
    };
    const home = new Home(Array.from({ length: 8 }, invent)).save();
    let undo: ReturnType<Home['update']> | null = null;
    for (let step = 0; step < 25; step += 1) {
      home.set((assets) => assets.map((asset) => (asset.currentPrice === undefined ? asset : { ...asset, currentPrice: asset.assetClass === 'Stocks' ? asset.currentPrice * (0.9 + next() * 0.21) : asset.currentPrice })));
      home.rates = { CAD: home.rates.CAD * (0.98 + next() * 0.04), INR: home.rates.INR * (0.98 + next() * 0.04) };
      const target = pick(home.portfolio.assets);
      const own = target && !target.sourceManaged;
      pick([
        () => { if (own) undo = home.update({ [target.id]: target.assetClass === 'Stocks' ? { quantity: Math.round(next() * 900) } : { value: next() * 5000 } }, { newMoney: pick(['yes', 'no', 'unsure', undefined]), ...(next() < 0.4 ? { dividends: { add: [{ id: `ibkr:x:${step}`, holdingId: target.id, name: target.name, owner: target.owner, day: new Date(home.now).toISOString().slice(0, 10), currency: target.currency, amount: next() * 400, ...(next() < 0.5 ? { reinvested: true } : {}) }] } } : {}) }); },
        () => { if (own) undo = home.update({ [target.id]: { remove: true } }); },
        () => { if (undo) { home.portfolio = undoHoldingsUpdate(home.portfolio, undo).portfolio; undo = null; } },
        () => { home.set((assets) => [...assets, invent()]); },
        () => { home.set((assets) => assets.filter(({ id }) => id !== target?.id)); undo = null; },
        () => { if (target) home.edit(target.id, pick<Partial<Asset>>([{ owner: 'Sam' }, { currency: 'INR' }, { hiddenFromDashboard: next() < 0.5 }, { currentPrice: undefined }, { currentPrice: 5 }, { quantity: 0 }, { assetClass: 'Credit Card' }])); undo = null; },
        () => undefined,
      ])();
      if (next() < 0.7) home.save(pick([0, 1, 1, 3, 45]));
    }
    // What is not saved yet is on the page already.
    const months = upToNow(home.portfolio, home.portfolio.assets, home.rates, 'CAD', home.now + DAY)!;
    const live = home.totals();
    home.save();
    const end = home.totals();
    for (const owner of [...Object.keys(live), ...Object.keys(home.first.total)]) {
      const { change, money, growth, exchange, paid, unknown } = addUpPeriod(months, 'all', 'CAD', (name) => name === owner);
      expect(Math.abs(change - ((live[owner]?.[0] ?? 0) - (home.first.total[owner]?.[0] ?? 0)))).toBeLessThan(0.03);
      expect([money, growth, exchange, paid, ...unknown.map(({ value }) => value)].reduce((sum, value) => sum + value, 0)).toBeCloseTo(change, 6);
    }
    for (const owner of ['Alex', 'Sam', 'Example Inc']) {
      SPLIT_CURRENCIES.forEach((_, index) => {
        const sum = Object.values(home.sum(owner, index)).reduce((total, value) => total + value, 0);
        // Each currency of a person is saved in cents, so the start and the end can each be a cent or two off.
        expect(Math.abs(sum - ((end[owner]?.[index] ?? 0) - (home.first.total[owner]?.[index] ?? 0))), `${seed} ${owner}`).toBeLessThan([0.03, 0.03, 2][index]);
      });
    }
  }
});

describe('periods', () => {
  const part = (amount: number): [number, number, number] => [amount, amount / 2, amount * 60];
  const month = (name: string, since: string, until: string, growth: number, owner = 'Alex'): MonthParts => ({ month: name, since, until, owners: [{ owner, money: part(0), growth: part(growth), exchange: part(0), unknown: {} }] });
  const months = [month('2025', '2024-11-30', '2025-12-31', 1), month('2026-01', '2025-12-31', '2026-01-31', 10), month('2026-02', '2026-01-31', '2026-02-20', 100), month('2026-04', '2026-02-20', '2026-04-30', 1000), month('2027-01', '2026-04-30', '2027-01-15', 10_000, 'Sam')];
  const look = (list: MonthParts[], period: Period, who = '') => { const { since, change, start } = addUpPeriod(list, period, 'CAD', (owner) => !who || owner === who); return [since, change, start]; };

  it('take the months they cover, and say when a gap from before is in them', () => {
    expect(look(months, 'month')).toEqual(['2026-04-30', 10_000, 'early']);
    expect(look(months, 'year')).toEqual(['2026-04-30', 10_000, 'early']);
    expect(look(months, 'twelve')).toEqual(['2026-01-31', 11_100, 'fits']);
    expect(look(months, 'all')).toEqual(['2024-11-30', 11_111, 'fits']);
    expect(look(months, 'all', 'Sam')).toEqual(['2024-11-30', 10_000, 'fits']);
  });

  it('never reach over a break in the days, and say when they start late', () => {
    expect(look([months[0], months[1], { ...months[3], since: '2026-03-10' }], 'all')).toEqual(['2026-03-10', 1000, 'fits']);
    expect(look([months[0], months[1], { ...months[3], since: '2026-03-10' }], 'year')).toEqual(['2026-03-10', 1000, 'late']);
    expect(look([month('2026-12', '2026-11-30', '2026-12-05', 5)], 'twelve')).toEqual(['2026-11-30', 5, 'late']);
  });

  it('are left out without a day to compare with or without rates', () => {
    const { portfolio } = openHome();
    expect(upToNow({}, portfolio.assets, RATES, 'CAD')).toBeNull();
    expect(upToNow(portfolio, portfolio.assets, null, 'CAD')).toBeNull();
    expect(upToNow(portfolio, portfolio.assets, { CAD: 1.4 }, 'CAD')).toBeNull();
  });
});

it('stays small: ten years for three people with 200 holdings', () => {
  const home = openHome(Array.from({ length: 200 }, (_, index) => make({ id: crypto.randomUUID(), owner: ['Example Name One', 'Example Name Two', 'Example Name Inc'][index % 3], currency: (['CAD', 'USD', 'INR'] as const)[index % 3 === 0 ? index % 2 : index % 3] })));
  for (let month = 0; month < 120; month += 1) {
    home.rates = { CAD: 1.4 + month / 1000, INR: 84 + month / 10 };
    home.set((assets) => assets.map((asset, index) => ({ ...asset, currentPrice: 100 + month, quantity: index % 9 ? asset.quantity : asset.quantity + 1 }))).save(30);
  }
  const { changeBase, changeMonths } = home.portfolio;
  expect(savedSize(changeBase)).toBeLessThan(12_000);
  expect(savedSize(changeMonths)).toBeLessThan(25_000);
  const updates: HoldingsUpdateRecord[] = home.portfolio.holdingsUpdates ?? [];
  expect(updates.some(({ moved }) => moved)).toBe(false);
});
