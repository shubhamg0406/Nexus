import { describe, expect, it } from 'vitest';
import type { Asset } from '../../store/db';
import type { PortfolioDocument } from '../../store/portfolioHelpers';
import { restoreBackup, countChanges, readBackup } from '../backup';
import { buildExportPayload } from '../dataPortability';
import { toRows, valueHoldings } from '../figures';
import { planByHand, planUpdate, settleEditedCost } from '../holdingsUpdate';
import { INDIAN_STATEMENT, INDIAN_STATEMENT_ID } from '../platforms';
import { planSeen } from '../screenshotPlan';
import { getPlatform } from '../platforms';
import { applyHoldingsUpdate, fitRestorePoints, hasNewerUpdate, listSources, MAX_RESTORE_BYTES, savedSize, undoHoldingsUpdate } from '../sources';
import type { HoldingsUndo, Person, SourceRecord } from '../sources';
import { planSheet } from '../spreadsheet/planSheet';
import type { Lot } from '../spreadsheet/readHoldings';
import { planIndianStatement } from './plan';
import type { CasStatement } from './types';

const DAY = 86_400_000;
const AS_OF = Date.UTC(2026, 10, 30, 10);
const NOW = AS_OF + 12 * DAY;
const FUND = 'INF000X01BB9';
const people: Person[] = ['Asha', 'Ravi'].map((label) => ({ label, name: label, aliases: [label], hasHoldings: true }));
const asset = (id: string, extra: Partial<Asset> = {}): Asset => ({
  id, name: 'Sample Fund', ticker: 'AMFI:120503', statementIds: [`isin:${FUND}`], quantity: 100, costBasis: 7000, currentPrice: 80, currency: 'INR', owner: 'Asha', country: 'India',
  assetClass: 'Mutual Funds', holdingPlatform: 'Groww', autoUpdate: true, ...extra,
});
const portfolio = (assets: Asset[], sources: SourceRecord[] = []) => ({ assets, sources, assetClasses: [], members: [], memberEmails: [] }) as unknown as PortfolioDocument;
const statement = (lines: Array<[holder: string, units: number, cost?: number]>, asOf = AS_OF): CasStatement => ({
  issuer: 'CDSL', asOf, holders: [{ key: 'Asha', name: 'ASHA SAMPLE' }, { key: 'Ravi', name: 'RAVI SAMPLE' }], stated: null, problems: [], notes: [],
  accounts: lines.map(([holderKey, units, cost], index) => ({
    key: `a${index}`, holderKey, type: 'folios', label: 'Mutual fund folios', stated: null,
    holdings: [{ isin: FUND, name: 'Sample Fund', kind: 'fund', units, price: 90, value: units * 90, ...(cost ? { cost } : {}) }],
  })) as CasStatement['accounts'],
});
const cas = (assets: Asset[], given: CasStatement, more: Partial<Parameters<typeof planIndianStatement>[0]> = {}) =>
  planIndianStatement({ assets, statement: given, people, holders: { Asha: 'Asha', Ravi: 'Ravi' }, now: NOW, ...more });
const source = (owner: string, asOf = AS_OF, platformId = INDIAN_STATEMENT_ID): SourceRecord => ({ platformId, platformName: platformId === INDIAN_STATEMENT_ID ? INDIAN_STATEMENT : platformId, owner, method: 'file', asOf });
/** Saves a statement the way the screen does. */
const load = (current: PortfolioDocument, given: CasStatement, at = NOW, more = {}) => {
  const plan = cas(current.assets, given, { now: at, ...more });
  const [first, ...otherSources] = plan.updated.map((owner) => source(owner, given.asOf));
  return applyHoldingsUpdate(current, { changes: plan.changes.filter(({ selected }) => selected), source: first, ...(otherSources.length ? { otherSources } : {}) }, at);
};
const marked = asset('m', { costBasis: 8800, quantity: 120, costIsEstimate: true });
const hasMark = (item: Asset | null | undefined) => Boolean(item && 'costIsEstimate' in item);

describe('a cost that is an estimate', () => {
  it('is saved with its mark when units change and nobody gives a cost, and Undo takes both back', () => {
    const start = portfolio([asset('a')]);
    const { portfolio: next, undo } = load(start, statement([['Asha', 120]]));
    expect(next.assets[0]).toMatchObject({ quantity: 120, costBasis: 8800, costIsEstimate: true });
    for (const taken of [undo, next.restorePoints![0].undo]) {
      const [back] = undoHoldingsUpdate(next, taken).portfolio.assets;
      expect(back).toEqual(asset('a'));
      expect(Object.keys(back)).toEqual(expect.not.arrayContaining(['costIsEstimate', 'unitsAsOf']));
    }
  });

  it('is not needed when the statement confirms the cost, or the user ticks it', () => {
    const [sure] = cas([asset('a')], statement([['Asha', 120, 8800]])).changes;
    expect([sure.after!.costBasis, hasMark(sure.after)]).toEqual([8800, false]);
    const { costs } = cas([asset('a')], statement([['Asha', 120, 9100]]));
    const [ticked] = cas([asset('a')], statement([['Asha', 120, 9100]]), { useCosts: { [costs[0].id]: true } }).changes;
    expect([ticked.after!.costBasis, hasMark(ticked.after)]).toEqual([9100, false]);
  });

  describe('1. loses its mark to a real cost', () => {
    const file = (quantity: number, cost?: number, assets = [marked]) => planUpdate({
      assets, owner: people[0], now: NOW, isHere: () => true,
      statement: { platform: 'Groww', platformAliases: ['groww'], asOf: NOW, warnings: [], accounts: [{ key: 'A', label: 'Account', kind: null, coverage: 'full', holdings: [{ kind: 'security', name: 'Sample Fund', isin: FUND, quantity, currency: 'INR', cost }] }] },
    }).changes[0];
    it.each([['more units', 150], ['the same units', 120]])('from a broker file or connection, with %s', (_name, quantity) => {
      const { portfolio: next } = applyHoldingsUpdate(portfolio([marked]), { changes: [file(quantity, 9999)], source: source('Asha', NOW, 'groww') }, NOW);
      expect(next.assets[0]).toMatchObject({ quantity, costBasis: 9999 });
      expect(hasMark(next.assets[0])).toBe(false);
      const [back] = undoHoldingsUpdate(next, next.restorePoints![0].undo).portfolio.assets;
      expect(back).toEqual(marked);
    });
    it('from a later Indian statement, without a tick, because the estimate is not the user’s own cost', () => {
      for (const [units, cost] of [[120, 9500], [120, 8800], [130, 9900]]) {
        const { changes, costs } = cas([marked], statement([['Asha', units, cost]]));
        expect([changes[0].after!.costBasis, hasMark(changes[0].after), costs]).toEqual([cost, false, []]);
      }
    });
    it('from the spreadsheet, also when it gives the same amount', () => {
      const lot: Lot = { tab: 'India', row: 2, owner: 'Asha', name: 'Sample Fund', platform: 'Groww', ticker: 'AMFI:120503', country: 'India', currency: 'INR', accountType: null, assetClass: 'Mutual Funds', quantity: 120, cost: 8800, price: 80, shown: { amount: 9600, currency: 'INR' }, purchaseDate: '', priceAsOf: null, notes: '', isCash: false, leftOut: '' };
      const sheet = (over: Partial<Lot>) => planSheet({ lots: [{ ...lot, ...over }], assets: [marked], people, rates: { USD: 1, CAD: 1.4, INR: 84 }, now: NOW }).holdings.flatMap(({ changes }) => changes)[0]?.after;
      expect([hasMark(sheet({})), hasMark(sheet({ cost: 9000 }))]).toEqual([false, false]);
      expect(sheet({ cost: null, quantity: 130 })).toMatchObject({ quantity: 130, costIsEstimate: true });
    });
    it('typed by hand, but not when only the name or the units are edited', () => {
      expect(hasMark(settleEditedCost({ ...marked, costBasis: 9000 }, marked))).toBe(false);
      expect(settleEditedCost({ ...marked, name: 'New name', quantity: 121 }, marked).costIsEstimate).toBe(true);
    });
    it('and a file without a cost leaves it', () => expect(file(150).after!.costIsEstimate).toBe(true));
  });

  it('2. keeps its mark when only the price changes', () => {
    const own = { ...marked, autoUpdate: false, ticker: undefined };
    const [change] = planByHand([own], { m: { value: 12000 } }, NOW);
    expect(change).toMatchObject({ kind: 'price', after: { currentPrice: 100, costIsEstimate: true } });
  });

  it('3. keeps its mark when it is estimated again', () => {
    const { portfolio: next } = load(portfolio([marked]), statement([['Asha', 130]]));
    expect(next.assets[0]).toMatchObject({ quantity: 130, costBasis: 9700, costIsEstimate: true });
    expect(planByHand([marked], { m: { quantity: 60 } }, NOW)[0].after).toMatchObject({ costBasis: 4400, costIsEstimate: true });
  });

  it('4. makes a combined cost an estimate too', () => {
    const plain = asset('p');
    const value = (assets: Asset[]) => toRows(valueHoldings(assets, { currency: 'INR', rates: { USD: 1, CAD: 1.4, INR: 84 }, people, now: NOW }), true);
    expect(value([plain, marked]).map(({ cost, isEstimate }) => [cost, isEstimate])).toEqual([[15800, true]]);
    expect(value([plain, { ...plain, id: 'q' }])[0].isEstimate).toBe(false);
    const row = { id: 'x', name: 'Sample Fund', ticker: '', quantity: 5, price: 80, currency: 'INR' as const, assetClass: '', isWanted: true, sameAs: 'm', isPurchase: true };
    expect(planSeen({ rows: [row] as never, holdings: [marked], person: people[0], platform: getPlatform('Groww'), now: NOW })[0].after).toMatchObject({ quantity: 125, costBasis: 9200, costIsEstimate: true });
  });

  it('5. is a missing field for everything else, and old copies come back as before', () => {
    const { portfolio: next } = applyHoldingsUpdate(portfolio([asset('a')]), { changes: planByHand([asset('a')], { a: { quantity: 110 } }, NOW), source: source('Asha', NOW, 'groww') }, NOW);
    const saved = [next.assets[0], next.restorePoints![0].undo.holdings.steps[0].after!, settleEditedCost(asset('a'), asset('a'))];
    expect(saved.map(hasMark)).toEqual([false, false, false]);
    const { data } = readBackup(JSON.parse(JSON.stringify(buildExportPayload({ assets: [asset('m')], assetClasses: [], baseCurrency: 'INR', primaryCurrency: 'INR', secondaryCurrency: 'USD' }))));
    const start = portfolio([marked]);
    const restored = restoreBackup(start, { data, mode: 'replace', expected: countChanges(start.assets, data, 'replace') }, NOW);
    expect([restored.portfolio.assets[0].costBasis, hasMark(restored.portfolio.assets[0])]).toEqual([7000, false]);
    expect(undoHoldingsUpdate(restored.portfolio, restored.undo).portfolio.assets[0]).toMatchObject({ costBasis: 8800, costIsEstimate: true });
  });
});

describe('the date of each person in one statement', () => {
  const both = () => portfolio([asset('a'), asset('r', { owner: 'Ravi' })], [{ ...source('Ravi', AS_OF - 30 * DAY), updatedAt: NOW - 30 * DAY }]);
  const dates = ({ sources }: PortfolioDocument) => Object.fromEntries(sources!.map(({ owner, asOf, updatedAt }) => [owner, [asOf, updatedAt]]));
  const two = statement([['Asha', 120], ['Ravi', 110]]);

  it('1. moves for those who were matched and saved, and not for somebody left out', () => {
    expect(dates(load(both(), two).portfolio)).toEqual({ Asha: [AS_OF, NOW], Ravi: [AS_OF, NOW] });
    const without = load(both(), two, NOW, { holders: { Asha: 'Asha', Ravi: 'leave-out' } });
    expect(dates(without.portfolio)).toEqual({ Asha: [AS_OF, NOW], Ravi: [AS_OF - 30 * DAY, NOW - 30 * DAY] });
    const live = asset('u', { sourceManaged: true, connectedProvider: 'upstox', owner: 'Ravi' });
    const given = { ...two, accounts: two.accounts.map((account) => (account.holderKey === 'Ravi' ? { ...account, type: 'demat' as const, broker: 'Upstox' } : account)) };
    expect(cas([asset('a'), live], given).updated).toEqual(['Asha']);
  });

  it('2. is the day of the statement, for the person and for each holding, wherever it is filed', () => {
    const old = AS_OF - 60 * DAY;
    const { portfolio: next } = load(both(), statement([['Asha', 120], ['Ravi', 100]], old));
    const shown = (assets: Asset[], sources = next.sources!) => valueHoldings(assets, { currency: 'INR', rates: null, people, records: sources, now: NOW }).map(({ updatedAt, isOld }) => [updatedAt, isOld]);
    expect(shown(next.assets)).toEqual([[old, true], [old, true]]);
    expect(shown(load(both(), two).portfolio.assets, load(both(), two).portfolio.sources!)).toEqual([[AS_OF, false], [AS_OF, false]]);
    // One without its own price has a date of its own, which must not look like today either.
    const own = load(portfolio([asset('a', { autoUpdate: false, ticker: undefined, lastUpdated: 1 })]), statement([['Asha', 120]], old)).portfolio;
    expect(shown(own.assets, own.sources!)).toEqual([[old, true]]);
    const row = listSources({ assets: next.assets, records: next.sources!, people, now: NOW }).find(({ platform, owner }) => platform.id === INDIAN_STATEMENT_ID && owner === 'Asha')!;
    expect([row.state, row.headline]).toEqual(['due', 'Last updated 72 days ago']);
  });

  it('gives way to a newer update of the place itself, and never moves the day of unchanged units back', () => {
    const { portfolio: next } = load(both(), two);
    const later = [...next.sources!, { ...source('Asha', NOW + 5 * DAY, 'groww'), updatedAt: NOW + 5 * DAY }];
    expect(valueHoldings(next.assets, { currency: 'INR', rates: null, people, records: later, now: NOW + 6 * DAY })[0].updatedAt).toBe(NOW + 5 * DAY);
    expect(cas(next.assets, statement([['Asha', 120], ['Ravi', 110]], AS_OF - 30 * DAY)).changes).toEqual([]);
  });

  it('3. goes back with Undo for everyone, but never over a newer update', () => {
    const start = both();
    const { portfolio: next, undo } = load(start, two);
    expect(undoHoldingsUpdate(next, undo).portfolio.sources).toEqual(start.sources);
    const newer = load(next, statement([['Ravi', 115]], AS_OF + 5 * DAY), NOW + DAY, { holders: { Ravi: 'Ravi', Asha: 'leave-out' } }).portfolio;
    expect(hasNewerUpdate(newer.restorePoints, undo)).toBe(true);
    expect(() => undoHoldingsUpdate(newer, undo)).toThrow('Undo that one first');
    // Without the newer undo data, the date itself still tells.
    const back = undoHoldingsUpdate({ ...newer, restorePoints: [newer.restorePoints![0]] }, undo).portfolio;
    expect(dates(back)).toEqual({ Ravi: [AS_OF + 5 * DAY, NOW + DAY] });
  });

  it('4. counts towards the size limit of Undo', () => {
    const point = load(both(), two).portfolio.restorePoints![0];
    const { otherSources, ...rest } = point.undo;
    expect(savedSize(point) - savedSize({ ...point, undo: rest })).toBe(savedSize({ otherSources }));
    const large: HoldingsUndo = { ...point.undo, updateId: 'large', otherSources: [{ previousSource: null, source: source('x'.repeat(MAX_RESTORE_BYTES)) }] };
    expect(fitRestorePoints({ restorePoints: [{ ...point, undo: large }, point] }).restorePoints).toEqual([point]);
    expect(() => applyHoldingsUpdate(both(), { changes: cas(both().assets, two).changes, source: source('Asha'), otherSources: large.otherSources!.map((other) => other.source) }, NOW)).toThrow('too large to keep an Undo');
  });

  it('5. is left out for one person, and old Undo data works as before', () => {
    const { portfolio: next } = load(portfolio([asset('a')]), statement([['Asha', 120]]));
    const { undo } = next.restorePoints![0];
    expect('otherSources' in undo).toBe(false);
    expect(undoHoldingsUpdate(next, undo).portfolio).toMatchObject({ assets: [asset('a')], sources: [] });
  });
});
