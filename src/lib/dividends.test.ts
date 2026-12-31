import { describe, expect, it, vi } from 'vitest';
import type { Asset } from '../store/db';
import { normalizePortfolio } from '../store/portfolioHelpers';
import type { PortfolioDocument } from '../store/portfolioHelpers';
import { activityStatement, flexOddities, flexPayments, flexReport, wealthsimpleActivity } from '../test/dividends/samples';
import type { ActivityKind } from '../test/dividends/samples';
import { readBackup, restoreBackup } from './backup';
import { buildExportPayload } from './dataPortability';
import { joinSame, planDividends } from './dividendPlan';
import type { DividendPlan } from './dividendPlan';
import { describeRoom, dividendRoom, DividendsFullError, findDayRates, idsOf, MAX_DIVIDEND_BYTES, missingDividends, netOf, readDividends, withRates } from './dividends';
import type { Dividend, DividendChange } from './dividends';
import { addUpYear, centsOf, compareYears } from './dividendTotals';
import { applyHoldingsUpdate, savedSize, undoHoldingsUpdate } from './sources';
import { readStatementFile } from './statements';

const NOW = Date.UTC(2026, 11, 30, 18);
const RATES = { CAD: 1.4, INR: 90 };
const person = { label: 'Alex', aliases: ['Alex'] };
const asset = (id: string, extra: Partial<Asset> = {}): Asset => ({ id, name: id, quantity: 10, costBasis: 100, currentPrice: 12, currency: 'USD', owner: 'Alex', country: 'Canada', assetClass: 'ETF', autoUpdate: true, holdingPlatform: 'Interactive Brokers', ...extra });
const portfolioOf = (extra: Partial<PortfolioDocument> = {}) => normalizePortfolio({ assets: [asset('Total Market', { ticker: 'VTI' })], primaryCurrency: 'CAD', ...extra });
const read = (text: string) => { const result = readStatementFile(text); if (result.status !== 'read') throw new Error('not read'); return result.statement; };
const plan = (text: string, portfolio = portfolioOf(), owner = person, platformId = 'ibkr'): DividendPlan => planDividends({ statement: read(text), saved: portfolio.dividends ?? [], assets: portfolio.assets, owner, platformId, isHere: () => true });
const source = (platformId = 'ibkr', owner = 'Alex') => ({ platformId, platformName: platformId, owner, method: 'file' as const });
const save = (portfolio: PortfolioDocument, dividends: DividendChange, from = source()) => applyHoldingsUpdate(portfolio, { changes: [], dividends, source: from, isSorting: true }, NOW);
const paid = (id: string, extra: Partial<Dividend> = {}): Dividend => ({ id: `ibkr:aaa:${id}`, name: 'Total Market', owner: 'Alex', day: '2026-03-10', currency: 'USD', amount: 10, rates: RATES, ...extra });
const year = (dividends: Dividend[], which = '2026', currency: 'CAD' | 'USD' | 'INR' = 'CAD') => addUpYear(dividends, which, currency, ({ name }) => name, (owner) => owner);
const sum = (values: number[]) => Math.round(values.reduce((total, value) => total + value, 0) * 100) / 100;

describe('reading Interactive Brokers', () => {
  it('reads each payment once, with its tax, and leaves interest out', () => {
    const { fresh, questions, periods } = plan(flexReport({ payments: flexPayments(2026) }));
    expect(questions).toEqual([]);
    expect(fresh).toHaveLength(5);
    expect(fresh[0]).toMatchObject({ holdingId: 'Total Market', name: 'Total Market', owner: 'Alex', day: '2026-03-27', currency: 'USD', amount: 281.4, tax: 42.21 });
    expect(fresh[4]).toMatchObject({ name: 'OLDCO', amount: 41, tax: 6.15 });
    expect(fresh[4]).not.toHaveProperty('holdingId');
    expect(periods).toEqual([{ platformId: 'ibkr', owner: 'Alex', account: expect.stringMatching(/^[0-9a-z]{3}$/), from: '2026-01-01', to: '2026-12-29' }]);
    expect(JSON.stringify({ fresh, periods })).not.toContain('U0000001');
  });

  it('counts equal payments of one day, a payment taken back, and names a currency it does not count', () => {
    const { fresh } = plan(flexReport({ payments: flexOddities }));
    expect(fresh.map(({ amount }) => amount)).toEqual([41, -41, 12.5, 12.5, 12.5]);
    expect(new Set(fresh.map(({ id }) => id)).size).toBe(5);
    expect(read(flexReport({ payments: flexOddities })).warnings.join()).toContain('EUCO on 2026-07-10 is in EUR');
  });

  it('says when a report has no place for dividends, which is not the same as none', () => {
    expect(read(flexReport({ hasSection: false }))).not.toHaveProperty('dividends');
    expect(read(flexReport()).dividends).toMatchObject({ payments: [], periods: [{ from: '2026-01-01' }] });
    expect(read(activityStatement())).not.toHaveProperty('dividends');
  });

  it('gives a payment the same id in the report and in the CSV statement', () => {
    const [report, csv] = [flexReport({ payments: flexPayments(2026) }), activityStatement({ payments: flexPayments(2026) })].map((text) => plan(text).fresh);
    expect(csv).toEqual(report);
  });
});

describe('reading Wealthsimple', () => {
  const sam = { label: 'Sam', aliases: ['Sam'] };
  const home = portfolioOf({ assets: [asset('Canada TFSA', { ticker: 'TSE:XIC', owner: 'Sam', currency: 'CAD', accountType: 'TFSA' }), asset('Canada', { ticker: 'TSE:XIC', owner: 'Sam', currency: 'CAD', accountType: 'RRSP' })] });
  it.each<ActivityKind>(['transaction_date', 'effective_date', 'effective_at'])('reads the same dividends when the first column is %s', (kind) => {
    const { fresh, known } = plan(wealthsimpleActivity({ kind }), home, sam, 'wealthsimple');
    expect(known).toBe(0);
    expect(fresh.map(({ day }) => day)).toEqual(['2025-03-31', '2025-06-30', '2025-09-29', '2025-07-15', '2026-03-31', '2026-06-30', '2026-09-29', '2026-07-15']);
    expect(fresh[0]).toMatchObject({ holdingId: 'Canada', amount: 301.6 });
    expect(fresh[7]).toMatchObject({ currency: 'USD', amount: 20, tax: 3 });
    expect(fresh.filter(({ reinvested }) => reinvested).map(({ day }) => day)).toEqual(['2026-09-29']);
    expect(plan(wealthsimpleActivity(), { ...home, dividends: fresh }, sam, 'wealthsimple')).toMatchObject({ fresh: [], questions: [], known: 8 });
  });

  it('never moves a date, and says that it can be a day early', () => {
    const statement = read(wealthsimpleActivity());
    expect(statement.dividends!.payments[0].day).toBe('2025-03-31');
    expect(statement.warnings.join()).toContain('one day early');
    expect(statement.dividends!.periods[0]).toMatchObject({ from: '2025-01-02', to: '2026-12-29' });
    expect(statement).toMatchObject({ accounts: [], hasNoHoldings: true });
  });

  it.each(['currency', 'net_cash_amount', 'transaction_date', 'symbol'])('refuses a file without %s', (withoutColumn) => {
    const file = wealthsimpleActivity({ withoutColumn });
    if (withoutColumn === 'net_cash_amount') expect(readStatementFile(file).status).toBe('choose_columns');
    else expect(() => read(file)).toThrow(withoutColumn);
  });
});

describe('the same payment twice', () => {
  const file = flexReport({ payments: [...flexPayments(2026), ...flexOddities] });
  it('adds nothing for the same file, or one with more days', () => {
    const first = save(portfolioOf(), { add: plan(flexReport({ payments: flexPayments(2026) })).fresh }).portfolio;
    const second = plan(file, first);
    expect(second.known).toBe(5);
    expect(second.fresh).toHaveLength(5);
    const third = save(first, { add: second.fresh }).portfolio;
    expect(plan(file, third)).toMatchObject({ fresh: [], questions: [] });
    // Another device may have saved it while the preview was open.
    expect(save(third, { add: second.fresh }).portfolio.dividends).toEqual(third.dividends);
  });

  it('asks once about a payment that is a day apart in two files, also at the turn of a month', () => {
    const payments = [{ day: '2026-03-31', symbol: 'VTI', isin: 'US0000000002', amount: 50, tax: 7.5 }];
    const first = save(portfolioOf(), { add: plan(flexReport({ payments })).fresh }).portfolio;
    const later = activityStatement({ payments, later: 1 });
    const second = plan(later, first);
    expect(second.fresh).toEqual([]);
    expect(second.questions).toHaveLength(1);
    const { replace } = joinSame(second.questions[0]);
    const { portfolio, undo } = save(first, { replace: [replace!] });
    expect(portfolio.dividends).toHaveLength(1);
    expect(portfolio.dividends![0]).toMatchObject({ day: '2026-03-31', amount: 50, tax: 7.5 });
    expect(plan(later, portfolio)).toMatchObject({ fresh: [], questions: [] });
    expect(undoHoldingsUpdate(portfolio, undo).portfolio.dividends).toEqual(first.dividends);
  });

  it('asks about one typed by hand, and then keeps what the file says', () => {
    const typed: Dividend = { id: 'hand:1', holdingId: 'Total Market', name: 'Total Market', owner: 'Alex', day: '2026-03-25', currency: 'USD', amount: 239.19, reinvested: true };
    const first = save(portfolioOf(), { add: [typed] }).portfolio;
    const { questions, fresh } = plan(flexReport({ payments: flexPayments(2026) }), first);
    expect(fresh).toHaveLength(4);
    const { add, remove } = joinSame(questions[0]);
    const { portfolio, undo } = save(first, { add: [add!], remove: [remove!] });
    expect(portfolio.dividends).toMatchObject([{ day: '2026-03-27', amount: 281.4, tax: 42.21, reinvested: true }]);
    expect(undoHoldingsUpdate(portfolio, undo).portfolio.dividends).toEqual([typed]);
  });

  it('keeps equal payments of two accounts and of two people apart', () => {
    const payments = [{ day: '2026-03-31', symbol: 'VTI', amount: 50 }];
    const first = save(portfolioOf(), { add: plan(flexReport({ payments })).fresh }).portfolio;
    expect(plan(flexReport({ payments, account: 'U0000002' }), first)).toMatchObject({ questions: [], fresh: [{ amount: 50 }] });
    expect(plan(flexReport({ payments: [{ ...payments[0], day: '2026-04-01' }] }), first, { label: 'Sam', aliases: ['Sam'] }).questions).toEqual([]);
  });

  it('adds a later correction of the tax by itself', () => {
    const payments = flexPayments(2026).slice(0, 1);
    const first = save(portfolioOf(), { add: plan(flexReport({ payments })).fresh }).portfolio;
    const corrected = flexReport({ payments }).replace('</CashTransactions>', ['42.21', '-28.14'].map((amount, index) => `<CashTransaction accountId="U0000001" currency="USD" symbol="VTI" isin="US0000000002" description="VTI" settleDate="20260327" amount="${amount}" type="Withholding Tax" transactionID="9${index}" levelOfDetail="DETAIL" />`).join('') + '</CashTransactions>');
    const { fresh } = plan(corrected, first);
    expect(fresh.map(({ amount, tax }) => [amount, tax])).toEqual([[0, -42.21], [0, 28.14]]);
    expect(year([...first.dividends!, ...fresh], '2026', 'USD').total).toBe(sum([281.4, -28.14]));
  });
});

describe('reinvested dividends and money added', () => {
  const bought = { id: 'u', at: Date.UTC(2026, 1, 1), platformId: 'ibkr', owner: 'Alex', summary: '', net: { USD: 500 } };
  const net = ({ holdingsUpdates = [] }: PortfolioDocument) => sum(holdingsUpdates.map((record) => record.net?.USD ?? 0));

  it('takes them off once, only where one is recorded, and undo puts it back', () => {
    const start = portfolioOf({ holdingsUpdates: [bought] });
    const { portfolio, undo } = save(start, { add: [paid('1', { reinvested: true, tax: 1.5 }), paid('2')] });
    expect(net(portfolio)).toBe(491.5);
    expect(year(portfolio.dividends!, '2026', 'USD')).toMatchObject({ total: 18.5, reinvested: 8.5 });
    expect(portfolio.assets).toEqual(start.assets);
    expect(net(undoHoldingsUpdate(portfolio, undo).portfolio)).toBe(500);
    expect(net(save(start, { add: [paid('2')] }).portfolio)).toBe(500);
  });

  it('leaves the ones from before the first update, whose units were there from the start', () => {
    expect(net(save(portfolioOf({ holdingsUpdates: [bought] }), { add: [paid('1', { reinvested: true, day: '2026-01-10' })] }).portfolio)).toBe(500);
    expect(net(save(portfolioOf(), { add: [paid('1', { reinvested: true })] }).portfolio)).toBe(0);
  });

  it('gives it back when the dividend is removed, or known from a file instead', () => {
    const first = save(portfolioOf({ holdingsUpdates: [bought] }), { add: [paid('1', { reinvested: true })] }).portfolio;
    expect(net(save(first, { remove: ['ibkr:aaa:1'] }).portfolio)).toBe(500);
    expect(net(save(first, { remove: ['ibkr:aaa:1'], add: [paid('2', { reinvested: true, amount: 12 })] }).portfolio)).toBe(488);
  });
});

describe('totals', () => {
  const mixed = [
    paid('1', { amount: 10.005, tax: 1.5 }), paid('2', { name: 'Sold long ago', day: '2026-05-20', amount: 33.33 }), paid('3', { name: 'Sold long ago', day: '2026-06-02', amount: -40 }),
    paid('4', { currency: 'CAD', amount: 7.77, owner: 'Sam', day: '2026-12-31', rates: undefined }), paid('5', { currency: 'INR', amount: 999.99, owner: 'Sam', day: '2026-07-01' }),
    paid('6', { day: '2026-08-01', rates: undefined }), paid('7', { amount: 0, tax: 0.33, day: '2026-05-21' }), paid('8', { day: '2025-12-31' }),
  ];
  it.each(['CAD', 'USD', 'INR'] as const)('adds up to the same total by month, by holding and by person, in %s', (currency) => {
    const { total, months, holdings, people, leftOut, count } = year(mixed, '2026', currency);
    const counted = mixed.filter(({ day }) => day.startsWith('2026')).flatMap((one) => centsOf(one, currency) ?? []);
    expect(total).toBe(counted.reduce((all, { net }) => all + net, 0) / 100);
    expect(sum(months)).toBe(total);
    expect(sum(holdings.map(({ value }) => value))).toBe(total);
    expect(sum(people.map(({ value }) => value))).toBe(total);
    expect(count + leftOut.length).toBe(7);
    expect(leftOut.map(({ id }) => id.slice(-1))).toEqual(currency === 'USD' ? ['4'] : currency === 'CAD' ? ['6'] : ['4', '6']);
    expect(months[5]).toBeLessThan(0);
    expect(holdings.find(({ label }) => label === 'Sold long ago')!.value).toBeLessThan(0);
  });

  it('uses the rate of the day, never another one', () => {
    expect(year([paid('1', { rates: { CAD: 1.3, INR: 80 } }), paid('2', { rates: { CAD: 1.5, INR: 90 } })]).total).toBe(28);
  });

  it('asks for the rates of days it does not know, once, with two dates only', async () => {
    const fetchRates = vi.fn(async (_from: string, _to: string) => new Map([['2026-03-06', RATES], ['2026-03-10', { CAD: 1.5, INR: 91 }]]));
    const fresh = [paid('1', { day: '2026-03-08', rates: undefined }), paid('2', { day: '2026-03-10', rates: undefined }), paid('3', { day: '2026-03-20', rates: undefined }), paid('4', { day: '2026-02-01', rates: undefined })];
    const saved = [paid('9', { day: '2026-02-01', rates: { CAD: 1.2, INR: 80 } })];
    const rates = withRates(fresh, await findDayRates(fresh, saved, fetchRates)).map((one) => one.rates);
    expect(rates).toEqual([RATES, { CAD: 1.5, INR: 91 }, undefined, { CAD: 1.2, INR: 80 }]);
    expect(fetchRates.mock.calls).toEqual([['2026-03-01', '2026-03-20']]);
    await findDayRates(saved, saved, fetchRates);
    expect(fetchRates).toHaveBeenCalledTimes(1);
  });
});

describe('comparing with last year', () => {
  const period = (from: string, to: string) => ({ platformId: 'ibkr', owner: 'Alex', account: 'aaa', from, to });
  const two = [paid('1', { day: '2025-03-10', amount: 10 }), paid('2', { day: '2025-12-20', amount: 99 }), paid('3', { amount: 12 })];
  it('takes the same days of both years, up to where the files end', () => {
    expect(compareYears(two, [period('2025-01-01', '2026-10-31')], '2026', 'USD')).toEqual({ value: 2, rate: 0.2, until: '2026-10-31' });
  });
  it.each([
    ['no files', two, []], ['a gap in last year', two, [period('2025-02-01', '2026-10-31')]], ['nothing for the start of this year', two, [period('2025-01-01', '2025-12-31')]],
    ['one typed by hand', [...two, { ...paid('4'), id: 'hand:4' }], [period('2025-01-01', '2026-10-31')]], ['another account without a file', [...two, { ...paid('4'), id: 'ibkr:bbb:4' }], [period('2025-01-01', '2026-10-31')]],
    ['a missing rate', [...two, paid('4', { currency: 'CAD', rates: undefined })], [period('2025-01-01', '2026-10-31')]], ['nothing last year', two.slice(2), [period('2025-01-01', '2026-10-31')]],
  ] as const)('says nothing with %s', (_why, dividends, periods) => {
    expect(compareYears([...dividends], [...periods], '2026', 'USD')).toBeNull();
  });
});

describe('room', () => {
  const many = (size: number) => Array.from({ length: size }, (_, index) => paid(`abcdefghijkl${index}`, { holdingId: '00000000-0000-0000-0000-000000000000', name: 'Example Company Inc', tax: 1, otherIds: [`ibkr:aaa:abcdefghijkm${index}`] }));
  it('warns before it is full, then refuses without dropping anything', () => {
    const each = savedSize(many(1));
    const fits = Math.floor(MAX_DIVIDEND_BYTES / each);
    expect(fits).toBeGreaterThan(700);
    const nearly = save(portfolioOf(), { add: many(fits - 20) }).portfolio;
    expect(describeRoom(dividendRoom(nearly), nearly.dividends!)).toMatch(/about \d+ more dividends fit/);
    expect(describeRoom(dividendRoom(portfolioOf()), many(3))).toBe('');
    expect(() => save(nearly, { add: many(fits + 40) })).toThrow(DividendsFullError);
    expect(nearly.dividends).toHaveLength(fits - 20);
  });

  it('counts the whole portfolio too', () => {
    const large = portfolioOf({ assets: Array.from({ length: 900 }, (_, index) => asset(`a${index}`, { comments: 'x'.repeat(850) })) });
    const room = dividendRoom(large);
    expect(room).toBeLessThan(40_000);
    expect(room).toBeGreaterThan(0);
    expect(describeRoom(room, many(3))).toContain('Space is running low');
    expect(() => save(large, { add: many(400) })).toThrow(DividendsFullError);
  });
});

describe('undo, backup and older data', () => {
  const change = () => { const { fresh, periods } = plan(flexReport({ payments: flexPayments(2026) })); return { add: fresh, periods }; };
  it('undoes the dividends and the days of one update, and nothing else', () => {
    const start = save(portfolioOf(), { add: [paid('old')], periods: [{ platformId: 'wealthsimple', owner: 'Alex', account: 'zzz', from: '2025-01-01', to: '2025-12-31' }] }, source('wealthsimple')).portfolio;
    const { portfolio } = save(start, change());
    expect(portfolio.dividendPeriods).toHaveLength(2);
    const back = undoHoldingsUpdate(portfolio, portfolio.restorePoints!.at(-1)!.undo).portfolio;
    expect(back.dividends).toEqual(start.dividends);
    expect(back.dividendPeriods).toEqual(start.dividendPeriods);
    expect(portfolio.restorePoints!.at(-1)!.summary).toBe('5 dividends added');
  });

  it('keeps no undo for a file with nothing new in it', () => {
    const first = save(portfolioOf(), change()).portfolio;
    expect(save(first, { periods: [{ ...first.dividendPeriods![0], to: '2026-12-30' }] }).portfolio.restorePoints).toHaveLength(1);
  });

  it.each(['merge', 'replace'] as const)('brings them back from a copy (%s), never twice, and undoes that', (mode) => {
    const full = save(portfolioOf(), change()).portfolio;
    const { data } = readBackup(JSON.parse(JSON.stringify(buildExportPayload({ ...full, dividends: full.dividends, dividendPeriods: full.dividendPeriods }))));
    const here = { ...portfolioOf(), dividends: [full.dividends![0], paid('own')] };
    const { portfolio, undo } = restoreBackup(here, { data, mode, expected: { added: 0, changed: 0, removed: 0 } }, NOW);
    expect(new Set(portfolio.dividends!.map(({ id }) => id))).toEqual(new Set([...full.dividends!, paid('own')].map(({ id }) => id)));
    expect(portfolio.dividendPeriods).toEqual(full.dividendPeriods);
    expect(undoHoldingsUpdate(portfolio, undo).portfolio.dividends).toHaveLength(2);
    expect(missingDividends(portfolio.dividends, full.dividends)).toEqual([]);
  });

  it('leaves out what is not a dividend, and leaves old portfolios and copies as they are', () => {
    expect(readDividends([paid('1'), { ...paid('2'), day: '2026-02-30' }, { ...paid('3'), amount: '5' }, null, { ...paid('4'), rates: { CAD: 0, INR: 1 } }]).map(({ id, rates }) => [id.slice(-1), rates])).toEqual([['1', RATES], ['4', undefined]]);
    const old = portfolioOf();
    expect(old).not.toHaveProperty('dividends');
    const { portfolio } = applyHoldingsUpdate(old, { changes: [], source: source() }, NOW);
    expect(portfolio).not.toHaveProperty('dividends');
    expect(portfolio).not.toHaveProperty('dividendPeriods');
    const { data } = readBackup(JSON.parse(JSON.stringify(buildExportPayload(old))));
    expect(restoreBackup(old, { data, mode: 'replace', expected: { added: 0, changed: 0, removed: 0 } }, NOW).portfolio).not.toHaveProperty('dividends');
  });

  it('gives every saved dividend ids of its own', () => {
    const ids = plan(flexReport({ payments: [...flexPayments(2025), ...flexPayments(2026), ...flexOddities] })).fresh.flatMap(idsOf);
    expect(new Set(ids).size).toBe(ids.length);
    expect(netOf(paid('1', { tax: 1.5 }))).toBe(8.5);
  });
});
