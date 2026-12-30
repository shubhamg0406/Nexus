import { describe, expect, it } from 'vitest';
import type { Asset } from '../../store/db';
import type { PortfolioDocument } from '../../store/portfolioHelpers';
import { makeXlsx } from '../../test/xlsxFile';
import type { TestTab } from '../../test/xlsxFile';
import { applyHoldingsUpdate, RESTORE_DAYS, listRestorePoints, SPREADSHEET_ID, undoHoldingsUpdate } from '../sources';
import { listChanges, planSheet } from './planSheet';
import type { MatchAnswers } from './planSheet';
import { findHoldingsTabs, readHoldings, splitType } from './readHoldings';
import type { SheetAnswers } from './readHoldings';
import { openWorkbook } from './xlsx';

const HEADINGS = ['Purchase Date', 'Owner', 'Holding Name', 'Platform', 'Google Finance Name', 'Type', 'Qty', 'Purchase Price', 'Purchase Value', 'Conversion Ratio', 'Current Price', 'Current Value', 'Last Update at', 'Status', 'Post date', 'Notes'];
type Cell = TestTab['rows'][number][number];
type Fields = Partial<Record<'date' | 'owner' | 'name' | 'platform' | 'ticker' | 'type' | 'qty' | 'buy' | 'cost' | 'ratio' | 'price' | 'value' | 'updated' | 'status' | 'post' | 'notes', Cell>>;
const row = (fields: Fields = {}): Cell[] => {
  const all: Fields = { date: '14/02/2023', owner: 'Asha', name: 'Sample Index ETF', platform: 'Wealthsimple', ticker: 'TSE:SMPL', type: 'TFSA', qty: 10, buy: '$20.00', cost: '$200.00', ratio: null, price: 25, value: 250, updated: '20/12/2026', status: 'Active', post: null, notes: null, ...fields };
  return [all.date, all.owner, all.name, all.platform, all.ticker, all.type, all.qty, all.buy, all.cost, all.ratio, all.price, all.value, all.updated, all.status, all.post, all.notes].map((value) => value ?? null);
};
const canada = (...rows: Cell[][]): TestTab => ({ name: 'Canada Holdings', rows: [HEADINGS, ...rows] });

async function read(tabs: TestTab[], answers?: SheetAnswers) {
  const workbook = await openWorkbook(makeXlsx(tabs));
  const found = await findHoldingsTabs(workbook);
  return readHoldings(await Promise.all(found.map((tab) => workbook.read(tab.info))), answers);
}

const PEOPLE = ['Asha', 'Ravi', 'Sample Holdings Inc'].map((name) => ({ label: name, name, aliases: [name] }));
const RATES = { USD: 1, CAD: 1.4, INR: 85 };
const asset = (overrides: Partial<Asset> = {}): Asset => ({
  id: 'a', name: 'Sample Index ETF', ticker: 'TSE:SMPL', quantity: 10, costBasis: 200, currency: 'CAD', owner: 'Asha', country: 'Canada', assetClass: 'TFSA', autoUpdate: true, currentPrice: 26, purchaseDate: '2023-02-14', holdingPlatform: 'Wealthsimple', ...overrides,
});
const plan = async (rows: Cell[][], assets: Asset[], answers?: MatchAnswers, connected?: Asset[]) => planSheet({ lots: (await read([canada(...rows)])).lots, assets, people: PEOPLE, rates: RATES, answers, connected });
const portfolio = (assets: Asset[]) => ({ assets, assetClasses: [], members: [], memberEmails: [] }) as unknown as PortfolioDocument;
const SOURCE = { platformId: SPREADSHEET_ID, platformName: 'My spreadsheet', owner: '', method: 'file' as const };
const save = (assets: Asset[], result: Awaited<ReturnType<typeof plan>>, removed: string[] = []) => applyHoldingsUpdate(portfolio(assets), { changes: listChanges(result, new Set(removed)), source: SOURCE, summary: 'Test' });

describe('reading the file', () => {
  it('lists only the tabs with holdings, and never opens tax, pay or transaction tabs', async () => {
    const workbook = await openWorkbook(makeXlsx([
      // Opening either of these would fail.
      { name: 'Tax 2024', rows: [], raw: 'broken' }, { name: 'Pay_Slips', hidden: true, rows: [], raw: 'broken' }, { name: 'Transactions', rows: [], raw: 'broken' },
      { name: 'Notes', rows: [['Something', 'else']] }, { name: 'Moves', rows: [['Action', ...HEADINGS], ['Buy', ...row()]] },
      canada(row()), { ...canada(row()), name: 'Old holdings', hidden: true },
    ]));
    expect((await findHoldingsTabs(workbook)).map((tab) => [tab.title, tab.isSuggested])).toEqual([['Canada Holdings', true], ['Old holdings', false]]);
  });

  it('says what is wrong with other files', async () => {
    await expect(openWorkbook(new TextEncoder().encode('Name,Qty\nA,1').buffer as ArrayBuffer)).rejects.toThrow('not an Excel file');
    await expect(openWorkbook(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0]).buffer)).rejects.toThrow('could not be read');
    await expect(openWorkbook(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]).buffer)).rejects.toThrow('password');
  });

  it('keeps the position of cells after a blank one, and text such as A&B', async () => {
    const { lots } = await read([canada(row({ date: null, name: 'A&B <Fund>', notes: 'keep' }))]);
    expect(lots[0]).toMatchObject({ name: 'A&B <Fund>', notes: 'keep', purchaseDate: '', quantity: 10, cost: 200, price: 25, row: 2 });
  });
});

describe('dates', () => {
  const days = async (...dates: Cell[]) => (await read([canada(...dates.map((date) => row({ date })))])).lots.map((lot) => lot.purchaseDate);

  it('reads 05/09 as 5 September', async () => {
    expect(await days('05/09/2022', '5/9/2022', '05-Sep-2022')).toEqual(['2022-09-05', '2022-09-05', '2022-09-05']);
  });

  it('reads date cells as the day they show', async () => {
    expect(await days(new Date('2022-09-05T00:00:00Z'), new Date('2022-09-25T00:00:00Z'))).toEqual(['2022-09-05', '2022-09-25']);
  });

  it('swaps back dates that the spreadsheet took month first', async () => {
    const swapped = { value: 44_690, format: 'monthFirst' as const }; // 9 May 2022, typed as 05/09/2022
    expect(await days('25/09/2022', swapped)).toEqual(['2022-09-25', '2022-09-05']);
    expect((await read([canada(row({ date: '25/09/2022' }), row({ date: swapped }))])).notes[0]).toContain('month first');
    // Nothing says these were typed day first.
    expect(await days(swapped)).toEqual(['2022-05-09']);
  });

  it('leaves out a date it cannot settle', async () => {
    expect(await days('09/25/2022', '05/09/2022')).toEqual(['2022-09-25', '']);
  });
});

describe('rows', () => {
  it('splits account types from asset classes', () => {
    expect(splitType('TFSA')).toEqual({ accountType: 'TFSA', assetClass: '', isUsed: false });
    expect(splitType('Gold')).toEqual({ accountType: null, assetClass: 'Gold', isUsed: false });
    expect(splitType('Gold (used)')).toEqual({ accountType: null, assetClass: 'Gold', isUsed: true });
    expect(splitType('RRSP - Stocks')).toEqual({ accountType: 'RRSP', assetClass: 'Stocks', isUsed: false });
  });

  it('leaves out sold rows and rows that are not counted, and says why', async () => {
    const { lots } = await read([canada(row({ type: 'Gold (used)' }), row({ status: 'Sold', qty: 0 }), row({ notes: "Don't count this" }), row({ notes: 'Not included in totals' }), row({ notes: 'Lost count of splits' }), row({ notes: 'Do not sell' }))]);
    expect(lots.map((lot) => Boolean(lot.leftOut))).toEqual([true, true, true, true, false, false]);
  });

  it('reads blanks, rupees and things without a ticker', async () => {
    const india = HEADINGS.filter((name) => name !== 'Conversion Ratio' && name !== 'Post date');
    const { lots, problems } = await read([
      canada(row({ name: 'Cottage', platform: null, ticker: null, type: 'Real Estate', qty: null, buy: null, cost: '$310,000.00', price: null, value: '$365,000.00' }), row({ qty: null, buy: 20, cost: 200 }), row({ name: 'Unknown', qty: null, buy: null, cost: null, price: null, value: null }), row({ price: '#N/A', value: '#N/A' })),
      { name: 'India Holdings', rows: [india, ['01-Apr-2015', 'Asha', 'Provident fund', 'EPFO', null, 'EPF', null, null, '₹8,40,000.00', null, '₹14,72,350.50', '31-Mar-2026', 'Active', null], ['01-Apr-2015', 'Asha', 'Sample Bank', 'Zerodha', 'NSE:SMPLB', 'Stocks', 3, 'Rs. 500', 'Rs. 1,500', null, null, null, null, null]] },
    ]);
    expect(lots[0]).toMatchObject({ name: 'Cottage', quantity: 1, cost: 310_000, price: 365_000, currency: 'CAD' });
    expect(lots[1]).toMatchObject({ quantity: 10 });
    expect(lots[2]).toMatchObject({ quantity: 10, price: null });
    expect(lots[3]).toMatchObject({ name: 'Provident fund', quantity: 1, cost: 840_000, price: 1_472_350.5, currency: 'INR', country: 'India' });
    expect(lots[4]).toMatchObject({ cost: 1500, price: null });
    expect(problems).toEqual([{ tab: 'Canada Holdings', row: 4, name: 'Unknown', reason: 'has no quantity or value' }]);
  });

  it('asks for the currency of U.S. listings once, and only when the sheet does not say', async () => {
    const us = row({ ticker: 'NYSE:SMP' });
    expect((await read([canada(us, us)])).questions).toMatchObject([{ kind: 'currency', count: 2 }]);
    const answered = await read([canada(us, row())], { usCurrency: { 'Canada Holdings': 'USD' } });
    expect(answered.questions).toEqual([]);
    expect(answered.lots.map((lot) => lot.currency)).toEqual(['USD', 'CAD']);
    const shown = await read([canada(row({ ticker: 'NYSE:SMP', value: { value: 250, format: 'usd' } }))]);
    expect([shown.questions.length, shown.lots[0].currency]).toEqual([0, 'USD']);
  });

  it('takes the value of a receipt from the row itself, whatever the ratio means', async () => {
    const { lots, questions } = await read([canada(row({ ticker: 'NASDAQ:SMP', ratio: 0.05, price: 500, value: 300 }))]);
    expect(questions).toEqual([]);
    expect(lots[0]).toMatchObject({ hasRatio: true, price: 30, currency: 'CAD' });
  });

  it('asks which column has the owner, and accepts that there is none', async () => {
    const tab: TestTab = { name: 'Mine', rows: [['Whose', 'Holding Name', 'Platform', 'Qty', 'Current Value'], ['Asha', 'Fund one', 'Qtrade', 2, 30], ['Ravi', 'Fund two', 'Qtrade', 3, 40]] };
    const asked = await read([tab]);
    expect(asked.questions).toMatchObject([{ kind: 'column', field: 'owner', choices: [{ column: 0, label: 'Whose' }] }]);
    expect((await read([tab], { columns: { Mine: { owner: 0 } } })).lots.map((lot) => lot.owner)).toEqual(['Asha', 'Ravi']);
    expect((await read([tab], { columns: { Mine: { owner: -1 } } })).lots.map((lot) => lot.owner)).toEqual(['', '']);
  });
});

describe('matching with Nexus', () => {
  it('adds each purchase once, and changes nothing the second time', async () => {
    const rows = [
      row(), row({ date: '01/03/2024', qty: 5, cost: 110, value: 125 }), row({ type: 'RRSP' }), row({ owner: 'Ravi' }), row({ name: 'Wealthsimple', ticker: 'TSE:NAMELESS' }),
      row({ ticker: 'NASDAQ:SMP', name: 'Sample Share' }), row({ ticker: 'NASDAQ:SMP', name: 'Sample Share', ratio: 0.05 }), row({ ticker: 'SMPL', date: '02/02/2020' }),
      row({ name: 'Cottage', platform: null, ticker: null, type: 'Real Estate', qty: null, buy: null }), row({ name: 'Cash', ticker: null, type: 'Cash', qty: 5000, buy: 1, cost: 5000, price: 1, value: 5000 }),
    ];
    const first = await plan(rows, []);
    expect(first.holdings).toHaveLength(8);
    expect(first.holdings.find((holding) => holding.symbol === 'NAMELESS')?.name).toBe('NAMELESS');
    const saved = save([], first).portfolio.assets;
    expect(saved).toHaveLength(10);
    const again = await plan(rows, saved);
    expect(again.holdings.map((holding) => holding.status)).toEqual(Array(8).fill('same'));
    expect([listChanges(again, new Set()).length, again.onlyInNexus.length, again.questions.length]).toEqual([0, 0, 0]);
  });

  it('updates what changed and keeps what was added in Nexus', async () => {
    const mine = asset({ comments: 'My note', name: 'My own name', ticker: 'SMPL.TO' });
    const result = await plan([row({ qty: 12, cost: 250, value: 300, notes: 'Sheet note' })], [mine]);
    expect(result.holdings[0]).toMatchObject({ status: 'changed', quantity: { sheet: 12, nexus: 10 } });
    expect(save([mine], result).portfolio.assets).toEqual([{ ...mine, quantity: 12, costBasis: 250, lastUpdated: expect.any(Number) }]);
  });

  it('fills in a purchase date and note that Nexus lacks', async () => {
    const mine = asset({ purchaseDate: undefined });
    expect((await plan([row({ notes: 'Gift' })], [mine])).holdings[0]).toMatchObject({ status: 'changed', detail: 'purchase date, note' });
  });

  it('turns one saved row into the purchases of the sheet without counting it twice', async () => {
    const mine = asset({ quantity: 15, costBasis: 310, purchaseDate: undefined });
    const after = save([mine], await plan([row(), row({ date: '01/03/2024', qty: 5, cost: 110, value: 125 })], [mine])).portfolio.assets;
    expect(after.map((item) => [item.quantity, item.costBasis, item.purchaseDate])).toEqual([[10, 200, '2023-02-14'], [5, 110, '2024-03-01']]);
  });

  it('leaves purchases apart when the sheet joins them', async () => {
    const mine = [asset({ quantity: 4, costBasis: 80, purchaseDate: '2021-01-01' }), asset({ id: 'b', quantity: 6, costBasis: 120, purchaseDate: '2021-02-01' })];
    expect((await plan([row()], mine)).holdings[0].status).toBe('same');
    const more = save(mine, await plan([row({ qty: 13, cost: 260 })], mine)).portfolio.assets;
    expect(more.map((item) => item.quantity)).toEqual([4, 9]);
    expect(more.reduce((sum, item) => sum + item.costBasis, 0)).toBe(260);
  });

  it('removes nothing unless it is ticked', async () => {
    const other = asset({ id: 'other', ticker: 'TSE:OTHR', name: 'Other' });
    const result = await plan([row()], [asset(), other]);
    expect(result.onlyInNexus.map((item) => item.change.id)).toEqual(['missing:other']);
    expect(save([asset(), other], result).portfolio.assets).toHaveLength(2);
    expect(save([asset(), other], result, ['missing:other']).portfolio.assets.map((item) => item.id)).toEqual(['a']);
  });

  it('says so when a holding that the sheet leaves out is still counted in Nexus', async () => {
    const gold = row({ name: 'Coins', ticker: null, type: 'Gold (used)', platform: null });
    const mine = asset({ name: 'Coins', ticker: undefined, assetClass: 'Gold', holdingPlatform: undefined });
    expect((await plan([gold], [mine])).onlyInNexus[0].note).toContain('Gold (used)');
    expect((await plan([gold], [{ ...mine, hiddenFromDashboard: true }])).onlyInNexus).toEqual([]);
    expect((await plan([gold], [mine])).totals).toEqual([{ person: 'Asha', currency: 'CAD', sheet: 0, nexus: 260 }]);
  });

  it('asks once for each pair of accounts, and remembers the answer', async () => {
    const rows = [row({ platform: 'Broker One' }), row({ platform: 'Broker One', ticker: 'TSE:TWO', name: 'Two' })];
    const mine = [asset({ holdingPlatform: 'Broker Uno' }), asset({ id: 'b', ticker: 'TSE:TWO', name: 'Two', holdingPlatform: 'Broker Uno' })];
    const asked = await plan(rows, mine);
    expect(asked.questions).toMatchObject([{ kind: 'place', sheet: 'Broker One, TFSA', nexus: 'Broker Uno, TFSA', count: 2 }]);
    const { id } = asked.questions[0];
    const same = await plan(rows, mine, { places: { [id]: 'same' } });
    expect(same.holdings.map((holding) => holding.status)).toEqual(['same', 'same']);
    const saved = save(mine, same).portfolio.assets;
    expect(saved.map((item) => item.holdingPlatform)).toEqual(['Broker Uno', 'Broker Uno']);
    expect(await plan(rows, saved)).toMatchObject({ questions: [], onlyInNexus: [] });
    expect((await plan(rows, mine, { places: { [id]: 'different' } })).holdings.map((holding) => holding.status)).toEqual(['added', 'added']);
  });

  it('asks who an unknown owner is', async () => {
    expect((await plan([row({ owner: 'A. Sample' })], [asset()])).questions[0]).toMatchObject({ kind: 'owner', owner: 'A. Sample' });
    expect((await plan([row({ owner: 'A. Sample' })], [asset()], { owners: { 'A. Sample': 'Asha' } })).holdings[0].status).toBe('same');
  });

  it('leaves out what a live connection already brings in', async () => {
    const live = asset({ id: 'live', holdingPlatform: 'Upstox', sourceManaged: true, connectedProvider: 'upstox' });
    const result = await plan([row({ platform: 'Upstox', ticker: 'NSE:SMPL', type: 'Stocks' })], [], {}, [live]);
    expect([result.holdings.length, result.leftOut[0].reason]).toEqual([0, 'Upstox already brings it in']);
  });

  it('keeps a price typed in Nexus after the sheet was updated', async () => {
    const cottage = row({ name: 'Cottage', platform: null, ticker: null, type: 'Real Estate', qty: null, buy: null, price: null, value: 365_000 });
    const mine = asset({ name: 'Cottage', ticker: undefined, holdingPlatform: undefined, assetClass: 'Real Estate', quantity: 1, autoUpdate: false, currentPrice: 380_000, priceAsOf: Date.parse('2026-12-24') });
    expect((await plan([cottage], [mine])).holdings[0].status).toBe('same');
    expect((await plan([cottage], [{ ...mine, priceAsOf: Date.parse('2026-01-01') }])).holdings[0]).toMatchObject({ status: 'changed', value: { sheet: 365_000, nexus: 380_000 } });
  });
});

describe('taking an import back', () => {
  it('restores everything from the saved record, 30 days later too', async () => {
    const before = [asset({ comments: undefined, purchaseDate: undefined }), asset({ id: 'gone', ticker: 'TSE:GONE', name: 'Gone' })];
    const { portfolio: after } = save(before, await plan([row({ qty: 12, notes: 'New note' }), row({ ticker: 'TSE:NEW', name: 'New' })], before), ['missing:gone']);
    expect(after.assets).toHaveLength(2);
    expect(after.holdingsUpdates![0].net).toBeUndefined();
    // As Firestore gives it back.
    const stored = JSON.parse(JSON.stringify(after)) as PortfolioDocument;
    const undone = undoHoldingsUpdate(stored, stored.restorePoints![0].undo);
    expect(undone.kept).toBe(0);
    expect(undone.portfolio.assets.map(({ lastUpdated: _at, ...item }) => JSON.parse(JSON.stringify(item)))).toEqual(before.map((item) => JSON.parse(JSON.stringify(item))));
    expect(undone.portfolio.restorePoints).toEqual([]);
    const { at } = stored.restorePoints![0];
    expect(listRestorePoints(stored.restorePoints, at + RESTORE_DAYS * 86_400_000)).toHaveLength(1);
    expect(listRestorePoints(stored.restorePoints, at + (RESTORE_DAYS + 1) * 86_400_000)).toHaveLength(0);
  });

  it('refuses an import that would not fit', async () => {
    const huge = asset({ id: 'huge', ticker: 'TSE:HUGE', name: 'Huge', comments: 'x'.repeat(900_000) });
    const result = await plan([row({ qty: 12 })], [asset(), huge]);
    expect(() => save([asset(), huge], result)).toThrow('Nothing was changed');
  });
});
