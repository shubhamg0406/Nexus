import { describe, expect, it, vi } from 'vitest';
import type { Asset } from '../store/db';
import type { PortfolioDocument } from '../store/portfolioHelpers';
import { restoreBackup } from './backup';
import { buildExportPayload } from './dataPortability';
import type { DailyTotal } from './dailyTotals';
import { addDays } from './dividends';
import type { Dividend } from './dividends';
import { applyHoldingsUpdate, AVERAGE_COST_ID, hasNewerUpdate, MAX_RESTORE_BYTES, MAX_SAVED_BYTES, savedSize, undoHoldingsUpdate } from './sources';
import type { HoldingsUpdateInput, RestorePoint } from './sources';
import { readIbkrActivity, readIbkrFlex } from './statements/ibkr';
import { readWealthsimpleActivity } from './statements/wealthsimpleActivity';
import { joinSameTrade, planTrades } from './tradePlan';
import { describeTrades, describeTradeRoom, findBankRates, MAX_TRADE_BYTES, missingTrades, readTrades, securityKey, tradeRoom, TradesFullError } from './trades';
import type { Trade, TradeChange } from './trades';
import { flexTrades, flexYear, tradesStatement, wealthsimpleTrades } from '../test/averageCost/samples';
import { workOut } from './averageCost';

const alex = { label: 'Alex', aliases: ['Alex'] };
const NOW = Date.parse('2026-12-30T15:00:00Z');
const plan = (statement: ReturnType<typeof readIbkrFlex>, saved: Trade[] = [], extra: Partial<Parameters<typeof planTrades>[0]> = {}) => planTrades({ statement, saved, periods: [], owner: alex, platformId: 'ibkr', ...extra });
const asset = (extra: Partial<Asset> = {}) => ({ id: 'a1', name: 'Example Company', ticker: 'EXCO', owner: 'Alex', assetClass: 'Stocks', accountType: 'Non-registered', holdingPlatform: 'Interactive Brokers', currency: 'USD', country: 'Canada', quantity: 110, costBasis: 9400, currentPrice: 71.2, autoUpdate: true, ...extra }) as Asset;
const portfolio = (extra: Partial<PortfolioDocument> = {}) => ({ name: 'Example', ownerUid: 'u', members: [], assets: [asset()], assetClasses: [], ...extra }) as unknown as PortfolioDocument;
const source = { platformId: AVERAGE_COST_ID, platformName: '', owner: 'Alex', method: 'hand' as const };
const save = (current: PortfolioDocument, trades: TradeChange, extra: Partial<HoldingsUpdateInput> = {}, now = NOW) => applyHoldingsUpdate(current, { changes: [], trades, source, isSorting: true, ...extra }, now);
const short = ({ kind, day, tradeDay, units, amount, fee, security, account }: Trade) => [kind, day, tradeDay, units, amount, fee, security, account];

describe('files', () => {
  it('reads the trades of an Interactive Brokers report once, with parts of one day together', () => {
    const { fresh, periods, unnamed } = plan(readIbkrFlex(flexYear[2024]()));
    expect(fresh.map(short)).toEqual([
      ['buy', '2024-03-06', '2024-03-04', 100, 8002, 1.4, 'EXCO USD', 'NON_REGISTERED'], ['buy', '2024-05-15', '2024-05-13', 200, 5020, 1, 'EXFUND CAD', 'NON_REGISTERED'], ['sell', '2024-09-17', '2024-09-16', 30, 3120, 1, 'EXCO USD', 'NON_REGISTERED'],
    ]);
    expect(periods).toEqual([{ platformId: 'ibkr', owner: 'Alex', account: periods[0].account, from: '2024-01-01', to: '2024-12-31', kind: 'NON_REGISTERED' }]);
    expect(unnamed).toEqual([]);
    expect(JSON.stringify([fresh, periods])).not.toContain('U0000009');
  });

  it('a sale agreed in December and settled in January belongs to the next year', () => {
    expect(plan(readIbkrFlex(flexYear[2025]())).fresh.find(({ security }) => security === 'EXFUND CAD')).toMatchObject({ kind: 'sell', day: '2026-01-02', tradeDay: '2025-12-31' });
  });

  it('names splits and moves, and says which sections are missing', () => {
    const { fresh } = plan(readIbkrFlex(flexYear[2026]()));
    expect(fresh.map(({ kind, day, units }) => [kind, day, units])).toEqual([['event', '2026-03-16', 100], ['move', '2026-06-01', -20]]);
    expect(fresh[0].note).toContain('SPLIT 2 FOR 1');
    const odd = readIbkrFlex(flexTrades({ from: '2026-01-01', to: '2026-12-29', hasOther: false, trades: [{ day: '2026-02-02', symbol: 'EUCO', units: 5, price: 10, currency: 'EUR' }, { day: '2026-02-03', symbol: 'EXCO C80', units: 1, price: 300, category: 'OPT' }] }));
    expect(odd.trades!.trades).toEqual([]);
    expect(odd.warnings.join(' ')).toMatch(/EUCO on 2026-02-02 is in EUR.*EXCO C80 on 2026-02-03 is not a share or fund.*“Corporate Actions” or “Transfers”/);
    expect(readIbkrFlex(flexTrades({ from: '2026-01-01', to: '2026-12-29', hasTrades: false })).trades).toBeUndefined();
  });

  it('the same year as a CSV statement adds nothing, in either order', () => {
    const [flex, csv] = [readIbkrFlex(flexYear[2025]()), readIbkrActivity(tradesStatement())];
    const first = plan(flex).fresh;
    expect(plan(csv, first)).toMatchObject({ fresh: [], questions: [], better: [], known: 3 });
    const typed = plan(csv).fresh;
    expect(typed.every(({ isTradeDay }) => isTradeDay)).toBe(true);
    // The report knows the settlement dates, so the saved ones get them, and the rate of the other day goes.
    const { better, fresh } = plan(flex, typed.map((trade) => ({ ...trade, rate: 1.4 })));
    expect(fresh).toEqual([]);
    expect(better.find(({ security }) => security === 'EXFUND CAD')).toMatchObject({ day: '2026-01-02', tradeDay: '2025-12-31' });
    expect(better.every(({ isTradeDay, rate }) => !isTradeDay && rate === undefined)).toBe(true);
  });

  it('reads Wealthsimple’s activity: registered accounts give only their purchases', () => {
    const statement = readWealthsimpleActivity(wealthsimpleTrades());
    const { fresh, unnamed } = plan(statement, [], { platformId: 'wealthsimple' });
    expect(fresh.map(({ kind, security, units, amount, account }) => [kind, security, units, amount, account])).toEqual([
      ['buy', 'EXGRO CAD', 100, 3000, 'NON_REGISTERED'], ['drip', 'EXGRO CAD', 0.6857, 21.6, 'NON_REGISTERED'], ['buy', 'EXCO USD', 10, 600, 'TFSA'], ['sell', 'EXGRO CAD', 50, 1800, 'NON_REGISTERED'], ['move', 'EXGRO CAD', 25, undefined, 'NON_REGISTERED'],
    ]);
    // The one with only crypto does not matter.
    expect(unnamed).toEqual([]);
    expect(statement.warnings.join(' ')).toContain('1 trade of crypto was left out');
    const without = readWealthsimpleActivity(wealthsimpleTrades({ withoutColumn: 'quantity' }));
    expect(without.trades).toBeUndefined();
    expect(without.warnings.join(' ')).toContain('no column "quantity"');
  });

  it('leaves out a line whose price does not fit its amount', () => {
    const { trades, warnings } = readWealthsimpleActivity(wealthsimpleTrades().replace('100,30,0,-3000', '100,22,0,-3000'));
    expect(trades!.trades.some(({ amount }) => amount === 3000)).toBe(false);
    expect(warnings.join(' ')).toContain('EXGRO on 2024-02-05 has a price that does not fit its amount');
  });

  it('asks about a typed one and about one that changed in the file, and keeps what was said about it', () => {
    const [bought] = plan(readIbkrFlex(flexYear[2024]())).fresh;
    const typed: Trade = { ...bought, id: 'hand:1', day: '2024-03-04', tradeDay: undefined, units: 100, amount: 8000, answer: { is: 'allowed' } };
    const { questions, fresh } = plan(readIbkrFlex(flexYear[2024]()), [typed]);
    expect([questions.length, fresh.length]).toEqual([1, 2]);
    expect(joinSameTrade(questions[0])).toMatchObject({ remove: 'hand:1', add: { units: 100, amount: 8002, answer: { is: 'allowed' } } });
    const partly = { ...bought, id: bought.id.replace(/\w+$/, 'old'), units: 60, amount: 4800 };
    const again = plan(readIbkrFlex(flexYear[2024]()), [partly]);
    expect(again.questions).toHaveLength(1);
    expect(joinSameTrade(again.questions[0]).add!.otherIds).toEqual([partly.id]);
  });

  it('keeps two ISINs under one symbol apart', () => {
    const [bought] = plan(readIbkrFlex(flexYear[2024]())).fresh;
    const { fresh } = plan(readIbkrFlex(flexYear[2025]().replace(/US0000000101/g, 'US0000000202')), [bought]);
    expect(fresh[0].security).toBe('EXCO#US0000000202 USD');
    expect(workOut({ trades: [bought, ...fresh], periods: [], pools: [], assets: [], personOf: (owner) => owner, today: '2026-12-30' }).suggestions).toMatchObject([{ person: 'Alex' }]);
  });

  it('writes one symbol in one way', () => {
    expect([securityKey({ symbol: 'TSE:XEQT', name: 'x', currency: 'CAD' }), securityKey({ symbol: 'XEQT.TO', name: 'x', currency: 'CAD' }), securityKey({ symbol: 'BRK B', name: 'x', currency: 'USD' }), securityKey({ symbol: 'BRK.B', name: 'x', currency: 'USD' }), securityKey({ name: 'My  Fund (A)', currency: 'CAD' })])
      .toEqual(['XEQT CAD', 'XEQT CAD', 'BRK.B USD', 'BRK.B USD', 'my fund a CAD']);
  });
});

describe('exchange rates', () => {
  const trade = (day: string, extra: Partial<Trade> = {}): Trade => ({ id: day, security: 'A USD', name: 'A', owner: 'Alex', kind: 'buy', day, units: 1, currency: 'USD', amount: 1, ...extra });
  it('asks once, takes the closest day before a weekend, and waits for a day that may still come', async () => {
    const fetchRates = vi.fn(async () => new Map([['2026-12-24', 1.37], ['2026-12-29', 1.36]]));
    const found = await findBankRates([trade('2026-12-26'), trade('2026-12-29'), trade('2026-12-30'), trade('2016-05-05'), trade('2026-12-29', { currency: 'CAD' })], fetchRates);
    expect(fetchRates).toHaveBeenCalledTimes(1);
    expect(fetchRates).toHaveBeenCalledWith('2026-12-16', '2027-01-06');
    expect(found.map(({ rate, rateDay }) => [rate, rateDay])).toEqual([[1.37, '2026-12-24'], [1.36, undefined], [undefined, undefined], [undefined, undefined], [undefined, undefined]]);
  });
});

describe('saving', () => {
  const { fresh: trades, periods } = plan(readIbkrFlex(flexYear[2024]()));
  const pool = { owner: 'Alex', security: 'EXCO USD', opening: { day: '2023-12-31', units: 1, cost: 10 } };

  it('adds, answers and undoes one after the other', () => {
    const first = save(portfolio(), { add: trades, periods });
    expect(first.portfolio.trades).toHaveLength(3);
    expect(first.portfolio.restorePoints![0].summary).toBe('2 purchases, 1 sale added');
    expect(first.portfolio.sources ?? []).toEqual([]);
    const answered = save(first.portfolio, { replace: [{ ...trades[2], isChecked: true }], pools: [pool] });
    expect(answered.portfolio.taxPools).toEqual([pool]);
    // The answer belongs to a trade of the first update.
    expect(hasNewerUpdate(answered.portfolio.restorePoints, first.undo)).toBe(true);
    const back = undoHoldingsUpdate(answered.portfolio, answered.undo).portfolio;
    expect([back.trades, back.taxPools]).toEqual([first.portfolio.trades, []]);
    const empty = undoHoldingsUpdate(back, first.undo).portfolio;
    expect([empty.trades, empty.tradePeriods]).toEqual([[], []]);
  });

  it('a second time adds nothing, and leaves no new undo', () => {
    const first = save(portfolio(), { add: trades, periods }).portfolio;
    const second = save(first, { add: trades, periods }).portfolio;
    expect(second.trades).toHaveLength(3);
    expect(second.restorePoints).toHaveLength(1);
  });

  it('removing one and taking it back', () => {
    const first = save(portfolio(), { add: trades }).portfolio;
    const gone = save(first, { remove: [trades[0].id] });
    expect(gone.portfolio.trades).toHaveLength(2);
    expect(undoHoldingsUpdate(gone.portfolio, gone.undo).portfolio.trades).toEqual(first.trades);
  });

  it('describes changes in plain words', () => {
    expect(describeTrades({ add: [trades[0]], remove: ['x'] })).toBe('1 purchase added');
    expect(describeTrades({ remove: ['x'] })).toBe('1 trade removed');
    expect(describeTrades({ pools: [pool] })).toBe('average cost for tax updated');
  });

  it('a copy brings trades back, and an old copy without them still works', () => {
    const full = save(portfolio(), { add: trades, periods, pools: [pool] }).portfolio;
    const data = JSON.parse(JSON.stringify(buildExportPayload({ assets: full.assets, assetClasses: [], baseCurrency: 'CAD', trades: full.trades, tradePeriods: full.tradePeriods, taxPools: full.taxPools })));
    const none = { added: 0, changed: 0, removed: 0 };
    for (const mode of ['merge', 'replace'] as const) {
      const { portfolio: back, undo } = restoreBackup(portfolio(), { data, mode, expected: none }, NOW);
      expect([back.trades, back.tradePeriods, back.taxPools]).toEqual([full.trades, full.tradePeriods, full.taxPools]);
      expect(undoHoldingsUpdate(back, undo).portfolio.trades).toEqual([]);
    }
    const old = JSON.parse(JSON.stringify(buildExportPayload({ assets: full.assets, assetClasses: [], baseCurrency: 'CAD' })));
    expect(restoreBackup(full, { data: old, mode: 'replace', expected: none }, NOW).portfolio.trades).toEqual(full.trades);
    expect(missingTrades(full, data.portfolios[0])).toMatchObject({ add: [], pools: [] });
  });

  it('leaves out what is not a trade', () => {
    const good = trades[0];
    expect(readTrades([null, 5, { ...good, day: '2024-13-01' }, { ...good, units: -1 }, { ...good, kind: 'gift' }, { ...good, amount: 'x' }, { ...good, answer: { is: 'part', amount: 5 }, account: 'BANK', extra: 1 }])).toEqual([{ ...good, account: undefined }].map(({ account: _none, ...rest }) => rest));
  });
});

describe('space', () => {
  /** What a household with 200 holdings, four years of history and full undo data has. */
  function fullDocument() {
    const assets = Array.from({ length: 200 }, (_, index) => asset({ id: `asset-${index}-${'x'.repeat(20)}`, name: `Example Holding Number ${index}`, ticker: `TSE:EX${index}`, purchaseDate: '2023-03-14', comments: 'Bought in three parts.', statementIds: ['isin:US0000000101', `symbol:EX${index}:CA`], lastUpdated: NOW, priceAsOf: NOW, priceCheckedAt: NOW, previousClose: 70 }));
    const dailyTotals = Array.from({ length: 700 }, (_, index): DailyTotal => ({ day: addDays('2024-01-01', index), currency: 'CAD', net: 1234567.89, owed: 1234.5, owners: ['Alex', 'Sam', 'Maple Studio Inc'].map((owner) => ({ owner, net: 411522.63, owed: 411.5 })), rates: { CAD: 1.37, INR: 84.1 }, oldShare: 0 }));
    const dividends = Array.from({ length: 1000 }, (_, index): Dividend => ({ id: `ibkr:a1b:${String(index).padStart(14, '0')}`, holdingId: `asset-${index % 200}-${'x'.repeat(20)}`, name: `Example Holding ${index % 200}`, owner: 'Alex', day: addDays('2023-01-01', index), currency: 'USD', amount: 123.45, tax: 18.52, rates: { CAD: 1.37, INR: 84.1 } }));
    return portfolio({ assets, dailyTotals, dividends });
  }
  const many = (count: number, extra: Partial<Trade> = {}) => Array.from({ length: count }, (_, index): Trade => ({
    id: `ibkr:a1b:${String(index).padStart(14, '0')}`, security: `EX${index % 80} USD`, name: `EXAMPLE HOLDING ${index % 80}`, isin: 'US0000000101', owner: 'Alex', account: index % 3 ? 'NON_REGISTERED' : 'TFSA', kind: index % 4 ? 'buy' : 'sell', day: addDays('2017-02-01', index * 3), tradeDay: addDays('2017-01-30', index * 3),
    units: 12.3456, currency: 'USD', amount: 1234.56, fee: 1, rate: 1.3721, ...extra,
  }));
  const point = (daysAgo: number, bytes: number, id = `p${daysAgo}`): RestorePoint => ({ at: NOW - daysAgo * 86_400_000, summary: 'x'.repeat(bytes), undo: { holdings: { appliedAt: 0, steps: [] }, updateId: id, previousSource: null, source: { ...source, platformId: 'other' } } });

  it('about how many trades fit beside everything else', () => {
    const trades = many(700);
    const full = fullDocument();
    const each = savedSize(trades) / trades.length;
    console.info(`One trade ${Math.round(each)} bytes, ${Math.floor(MAX_TRADE_BYTES / each)} in ${MAX_TRADE_BYTES}. Document: holdings ${savedSize(full.assets)}, days ${savedSize(full.dailyTotals)}, dividends ${savedSize(full.dividends)}, all ${savedSize(full)}; with ${MAX_TRADE_BYTES} of trades and ${MAX_RESTORE_BYTES} of undo ${savedSize(full) + MAX_TRADE_BYTES + MAX_RESTORE_BYTES} of ${MAX_SAVED_BYTES}.`);
    expect(tradeRoom(full, NOW)).toBe(MAX_TRADE_BYTES);
    expect(save(full, { add: trades }).portfolio.trades).toHaveLength(700);
    expect(describeTradeRoom(tradeRoom(full, NOW), [], trades)).toMatch(/Space is running low: about \d+ more/);
  });

  it('refuses above the limit, and changes nothing', () => {
    expect(() => save(portfolio(), { add: many(1000) })).toThrow(TradesFullError);
  });

  it('gives up old undo data for trades, and never that of the last 7 days', () => {
    const size = 82_500;
    const old = portfolio({ restorePoints: [point(20, size), point(12, size), point(9, size)] });
    expect(save(old, { add: many(300) }).portfolio.restorePoints!.map(({ undo }) => undo.updateId)).not.toContain('p20');
    const young = portfolio({ restorePoints: [point(6, size), point(4, size), point(2, size)] });
    expect(() => save(young, { add: many(300) })).toThrow('would remove the Undo of an update from the last 7 days');
    // Something else may still take that room, as before.
    expect(applyHoldingsUpdate(young, { changes: [{ id: 'a1', kind: 'added', accountLabel: '', name: 'n', before: null, after: asset({ id: 'new', comments: 'y'.repeat(30_000) }), costEstimated: false, selected: true }], source }, NOW).portfolio.assets).toHaveLength(2);
  });
});
