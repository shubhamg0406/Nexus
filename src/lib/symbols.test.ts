import { expect, it } from 'vitest';
import type { Asset } from '../store/db';
import type { PortfolioDocument } from '../store/portfolioHelpers';
import { matchAmfiScheme } from './financeServer';
import { applyHoldingsUpdate, undoHoldingsUpdate } from './sources';
import { findOwnSymbols, listMissingSymbols, planSymbols, readSymbol } from './symbols';

const [RIVER, HILL] = ['INE000X01011', 'INE000Y01019'];
const asset = (id: string, isin: string, more: Partial<Asset> = {}): Asset => ({ id, name: id, quantity: 10, costBasis: 100, currency: 'INR', owner: 'Asha', country: 'India', assetClass: 'Equity', autoUpdate: false, currentPrice: 12, statementIds: [`isin:${isin}`], ...more });
const portfolio = (assets: Asset[]) => ({ assets, sources: [{ platformId: 'x', platformName: 'X', owner: 'Asha', method: 'file', updatedAt: 5 }] }) as unknown as PortfolioDocument;
const source = { platformId: 'symbols', platformName: 'Symbols', owner: 'Asha', method: 'hand' as const };

it('lists each stock without a symbol once, and no fund, bond or connected holding', () => {
  const missing = listMissingSymbols([
    asset('one', RIVER), asset('two', RIVER, { owner: 'Ravi' }), asset('has', HILL, { ticker: 'NSE:HILL' }), asset('fund', 'INF000X01BB9'), asset('bond', 'INE000X07018'),
    asset('live', HILL, { sourceManaged: true }), asset('typed', RIVER, { statementIds: undefined }),
  ]);
  expect(missing.map(({ isin, holdings }) => [isin, holdings.map(({ id }) => id)])).toEqual([[RIVER, ['one', 'two']]]);
});

it('takes a symbol from another holding, or from an Upstox holding on NSE, with the same ISIN', () => {
  const missing = listMissingSymbols([asset('one', RIVER), asset('two', HILL)]);
  const connected = [{ isin: HILL, ticker: 'HILL', remoteHoldingId: `NSE_EQ|${HILL}`, securityName: 'Hill' }];
  const own = findOwnSymbols(missing, [asset('other', RIVER, { ticker: 'NSE:RIVER' })], connected);
  expect([...own.values()].map(({ ticker }) => ticker)).toEqual(['NSE:RIVER', 'NSE:HILL']);
  expect(findOwnSymbols(missing, [], [{ ...connected[0], remoteHoldingId: `BSE_EQ|${HILL}` }, { ...connected[0], remoteHoldingId: undefined }]).size).toBe(0);
});

it.each([['infy', 'NSE:INFY'], ['NSE:M&M', 'NSE:M&M'], ['BAJAJ-AUTO', 'NSE:BAJAJ-AUTO'], ['500325', 'BOM:500325'], ['BSE:500325', 'BOM:500325'], ['50032', null], ['NASDAQ:INFY', null], ['two words', null], ['', null]])('reads %s as %s', (typed, ticker) => {
  expect(readSymbol(typed)).toBe(ticker);
});

it('saves the symbols, moves no date, and Undo takes them away unless one was corrected since', () => {
  const start = portfolio([asset('one', RIVER), asset('two', RIVER), asset('three', HILL)]);
  const changes = planSymbols(listMissingSymbols(start.assets), { [RIVER]: 'NSE:RIVER' });
  const { portfolio: next, undo } = applyHoldingsUpdate(start, { changes, source, isSorting: true, summary: '1 symbol added' });
  expect(next.assets.map(({ ticker, autoUpdate }) => [ticker, autoUpdate])).toEqual([['NSE:RIVER', true], ['NSE:RIVER', true], [undefined, false]]);
  expect(next.sources).toEqual(start.sources);
  expect(next.holdingsUpdates![0].net).toBeUndefined();
  for (const point of [undo, next.restorePoints![0].undo]) expect(undoHoldingsUpdate(next, point).portfolio.assets).toEqual(start.assets);
  const edited = { ...next, assets: next.assets.map((saved) => (saved.id === 'one' ? { ...saved, ticker: 'NSE:OTHER' } : saved)) };
  expect(undoHoldingsUpdate(edited, undo).portfolio.assets.map(({ ticker, autoUpdate }) => [ticker, autoUpdate])).toEqual([['NSE:OTHER', true], [undefined, false], [undefined, false]]);
});

it('matches a fund of the statement with the AMFI list by its exact ISIN, never by a similar one', () => {
  const date = '30-Nov-2026';
  const entry = (schemeCode: string, isinGrowth: string, isinDividend: string) => ({ schemeCode, isinGrowth, isinDividend, schemeName: 'Sample Flexi Fund', nav: 10, date });
  const entries = [entry('1', 'INF000X01BB9', ''), entry('2', 'INF000X01BC7', 'INF000X01BD5')];
  expect(matchAmfiScheme(entries, { ticker: 'AMFI:INF000X01BB9', name: 'Another name' }).scheme?.schemeCode).toBe('1');
  expect(matchAmfiScheme(entries, { ticker: 'AMFI:INF000X01BD5', name: '' }).scheme?.schemeCode).toBe('2');
  expect(matchAmfiScheme(entries, { ticker: 'AMFI:INF000X01BE3', name: 'Sample Flexi Fund' }).scheme).toBeUndefined();
});
