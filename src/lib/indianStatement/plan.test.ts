import { describe, expect, it } from 'vitest';
import type { Asset } from '../../store/db';
import { applyUpdate } from '../holdingsUpdate';
import type { Person } from '../sources';
import { findNewerUpdate, LEAVE_OUT, planIndianStatement, suggestPerson } from './plan';
import type { CasAccount, CasHolding, CasStatement } from './types';

const NOW = Date.UTC(2026, 11, 5);
const AS_OF = Date.UTC(2026, 10, 30, 10);
const FUND = 'INF000X01BB9';
const STOCK = 'INE000A01012';
const person = (label: string): Person => ({ label, name: label, aliases: [label], hasHoldings: true });
const people = [person('Asha'), person('Ravi')];

const fund = (extra: Partial<CasHolding> = {}): CasHolding => ({ isin: FUND, name: 'Sample Flexi Fund - Direct Plan - Growth', kind: 'fund', units: 100, price: 80, value: 8000, ...extra });
const stock = (extra: Partial<CasHolding> = {}): CasHolding => ({ isin: STOCK, name: 'RIVER WORKS LIMITED', kind: 'stock', units: 50, price: 1420, value: 71000, ...extra });
const folios = (...holdings: CasHolding[]): Partial<CasAccount> => ({ type: 'folios', label: 'Mutual fund folios', holdings });
const demat = (broker: string, ...holdings: CasHolding[]): Partial<CasAccount> => ({ type: 'demat', broker, label: `${broker}, ending 2233`, holdings });
const statement = (accounts: Array<Partial<CasAccount>>, extra: Partial<CasStatement> = {}): CasStatement => ({
  issuer: 'CDSL', asOf: AS_OF, holders: [{ key: 'p1', name: 'ASHA SAMPLE' }], stated: null, problems: [], notes: [],
  accounts: accounts.map((account, index) => ({ key: `a${index}`, holderKey: 'p1', stated: null, ...account }) as CasAccount), ...extra,
});
let count = 0;
const row = (extra: Partial<Asset>): Asset => ({
  id: `r${count += 1}`, name: 'Sample Flexi Fund - Direct Plan - Growth', currency: 'INR', country: 'India', owner: 'Asha', assetClass: 'Mutual Funds', quantity: 100, costBasis: 7000,
  currentPrice: 79, autoUpdate: true, ticker: 'AMFI:120503', ...extra,
} as Asset);
const run = (accounts: Array<Partial<CasAccount>>, assets: Asset[], extra: Partial<Parameters<typeof planIndianStatement>[0]> = {}) =>
  planIndianStatement({ assets, statement: statement(accounts), people, holders: { p1: 'Asha' }, now: NOW, ...extra });
const brief = ({ changes }: ReturnType<typeof run>) => changes.filter(({ kind }) => kind !== 'matched').map(({ kind, before, after }) => [kind, before?.id ?? null, after?.quantity, after?.costBasis]);

describe('matching across platforms', () => {
  it.each(['Groww', 'Zerodha', 'ET Money', ''])('finds a fund saved under "%s" and does not add it again', (holdingPlatform) => {
    const plan = run([folios(fund())], [row({ holdingPlatform })]);
    expect(brief(plan)).toEqual([]);
    expect(plan.questions).toEqual([]);
    expect(plan.unchanged).toBe(1);
    expect(plan.changes.map(({ kind, after }) => [kind, after?.statementIds])).toEqual([['matched', [`isin:${FUND}`]]]);
  });

  it('changes the units and leaves the place, name, ticker and type alone', () => {
    const saved = row({ holdingPlatform: 'Groww', statementIds: [`isin:${FUND}`], name: 'My fund' });
    const plan = run([folios(fund({ units: 120, cost: 9000 }))], [saved], { useCosts: { [`Asha|${FUND}|${saved.id}`]: true } });
    expect(plan.changes).toHaveLength(1);
    expect(plan.changes[0].after).toMatchObject({ quantity: 120, costBasis: 9000, holdingPlatform: 'Groww', name: 'My fund', ticker: 'AMFI:120503' });
  });

  it('adds up folios of one fund, and purchases of one holding', () => {
    const lots = [row({ quantity: 60, costBasis: 4000 }), row({ quantity: 40, costBasis: 3000 })];
    expect(run([folios(fund({ units: 70 }), fund({ units: 30 }))], lots).unchanged).toBe(1);
  });

  it('asks once about a similar name, and remembers the answer', () => {
    const saved = row({ name: 'Sample Flexi Fund Direct', holdingPlatform: 'Groww' });
    const plan = run([folios(fund({ units: 120 }))], [saved]);
    expect(plan.changes).toEqual([]);
    expect(plan.questions).toEqual([expect.objectContaining({ reason: 'same', suggested: saved.id, options: [{ value: saved.id, label: 'Sample Flexi Fund Direct, 100, Groww' }, { value: 'new', label: 'No, it is new' }] })]);
    const [{ id }] = plan.questions;
    const answered = run([folios(fund({ units: 120 }))], [saved], { answers: { [id]: saved.id } });
    expect(answered.changes[0]).toMatchObject({ kind: 'quantity', after: { quantity: 120, statementIds: [`isin:${FUND}`] } });
    expect(brief(run([folios(fund({ units: 120 }))], [saved], { answers: { [id]: 'new' } }))).toEqual([['added', null, 120, 0], ['missing', saved.id, undefined, undefined]]);
  });

  it.each([['TCS', 'TATA CONSULTANCY SERVICES LIMITED'], ['SBIN', 'STATE BANK OF INDIA'], ['HDFCBANK', 'HDFC BANK LIMITED']])('asks whether %s is %s instead of counting it twice', (symbol, name) => {
    const saved = row({ name: symbol, ticker: `NSE:${symbol}`, assetClass: 'Equity', quantity: 40, currentPrice: 1500 });
    expect(run([demat('Zerodha', stock({ name }))], [saved]).questions[0]?.suggested).toBe(saved.id);
    expect(run([demat('Zerodha', stock({ name, price: 90 }))], [saved]).questions).toEqual([]);
  });

  it('does not suggest another kind of fund because both are direct, growth and "cap"', () => {
    const saved = row({ name: 'Flexi Cap Fund, Direct Growth', quantity: 21500 });
    expect(run([folios(fund({ name: 'Sample Small Cap Fund - Direct Plan - Growth' }))], [saved]).questions).toEqual([]);
  });

  it('is certain when the statement prints the symbol', () => {
    const saved = row({ name: 'Rivers', ticker: 'NSE:RIVERWKS', assetClass: 'Equity', quantity: 40, holdingPlatform: 'Zerodha' });
    expect(brief(run([demat('Zerodha Broking', stock({ symbol: 'RIVERWKS' }))], [saved]))[0].slice(0, 3)).toEqual(['quantity', saved.id, 50]);
  });

  it('never takes a holding of someone else, in another currency, or with another ISIN', () => {
    const others = [row({ owner: 'Ravi' }), row({ currency: 'USD' }), row({ statementIds: ['isin:INF000X01CC5'] })];
    expect(brief(run([folios(fund())], others))).toEqual([['added', null, 100, 0], ['missing', others[2].id, undefined, undefined]]);
  });
});

describe('one ISIN in two places', () => {
  const groww = () => row({ holdingPlatform: 'Groww', quantity: 100, costBasis: 7000 });
  const zerodha = () => row({ holdingPlatform: 'Zerodha', quantity: 50, costBasis: 3500 });

  it('is unchanged when everything together agrees', () => {
    expect(run([folios(fund({ units: 150 }))], [groww(), zerodha()])).toMatchObject({ unchanged: 1, questions: [] });
  });

  it('shows both and lets the user choose for one combined line', () => {
    const [one, two] = [groww(), zerodha()];
    const plan = run([folios(fund({ units: 170 }))], [one, two]);
    expect(plan.changes).toEqual([]);
    expect(plan.questions[0].options.map(({ label }) => label)).toEqual(['Groww, 100', 'Zerodha, 50', 'All of them together, 150', 'Another one, add it', 'Leave it as it is']);
    const answer = (value: string) => run([folios(fund({ units: 170 }))], [one, two], { answers: { [plan.questions[0].id]: value } });
    expect(brief(answer('all')).map(([kind, id, units]) => [kind, id, units])).toEqual([['quantity', one.id, 120]]);
    expect(brief(answer('at:groww')).map(([kind, id, units]) => [kind, id, units])).toEqual([['quantity', one.id, 170], ['missing', two.id, undefined]]);
    expect(brief(answer('new')).map(([kind, id, units]) => [kind, id, units])).toEqual([['added', null, 170], ['missing', one.id, undefined], ['missing', two.id, undefined]]);
    expect(answer('skip').changes).toEqual([]);
  });

  it('pairs a broker with its own account and takes the other line for the other place', () => {
    const [one, two] = [groww(), zerodha()];
    const plan = run([demat('Zerodha Broking', fund({ units: 60 })), folios(fund({ units: 110 }))], [one, two]);
    expect(plan.questions).toEqual([]);
    expect(brief(plan).map(([, id, units]) => [id, units])).toEqual([[two.id, 60], [one.id, 110]]);
  });

  it('asks when the only saved one is at another broker and the units differ', () => {
    const saved = zerodha();
    expect(run([demat('Groww', fund({ units: 60 }))], [saved]).questions[0].reason).toBe('place');
    expect(run([demat('Groww', fund({ units: 50 }))], [saved]).unchanged).toBe(1);
  });
});

describe('cost', () => {
  it('keeps the saved cost, shows the other one, and takes it only when picked', () => {
    const saved = row({});
    const plan = run([folios(fund({ cost: 7400 }))], [saved]);
    expect(brief(plan)).toEqual([]);
    expect(plan.costs).toEqual([expect.objectContaining({ saved: 7000, stated: 7400, isAfterChange: false })]);
    expect(brief(run([folios(fund({ cost: 7400 }))], [saved], { useCosts: { [plan.costs[0].id]: true } }))).toEqual([['details', saved.id, 100, 7400]]);
  });
  it('fills in an unknown cost', () => expect(brief(run([folios(fund({ cost: 7400 }))], [row({ costBasis: 0 })]))[0].slice(2)).toEqual([100, 7400]));
  it('leaves an unknown cost unknown when units change', () => expect(brief(run([folios(fund({ units: 120 }))], [row({ costBasis: 0 })]))[0].slice(2)).toEqual([120, 0]));
  it('never makes up the cost of something new', () => {
    const [change] = run([demat('Zerodha', stock())], []).changes;
    expect(change).toMatchObject({ detail: 'Cost not known', after: { costBasis: 0, currentPrice: 1420, priceAsOf: AS_OF, holdingPlatform: 'Zerodha', autoUpdate: false } });
    expect(change.after?.ticker).toBeUndefined();
  });
});

describe('what stays', () => {
  it('lists what is missing without choosing to remove it', () => {
    const gone = row({ statementIds: ['isin:INF000X01CC5'], name: 'Other fund' });
    const plan = run([folios(fund())], [row({}), gone, row({ name: 'Flat', ticker: undefined, assetClass: 'Real Estate' })]);
    expect(plan.changes.filter(({ kind }) => kind === 'missing')).toEqual([expect.objectContaining({ before: gone, after: null, selected: null })]);
  });
  it('does not offer to remove anything after an incomplete reading', () => {
    const plan = run([], [], { statement: statement([folios(fund())], { problems: ['One line could not be read.'] }), assets: [row({}), row({ statementIds: ['isin:INF000X01CC5'] })] });
    expect(plan.changes.some(({ kind }) => kind === 'missing')).toBe(false);
    expect(plan.notes[0]).toContain('It stays');
  });
  it('does not miss shares, or funds at Zerodha, in a statement about folios', () => {
    const assets = [row({ ticker: 'NSE:RIVERWKS', name: 'River', assetClass: 'Equity' }), row({ statementIds: ['isin:INF000X01CC5'], holdingPlatform: 'Zerodha' })];
    expect(brief(run([], assets, { statement: statement([folios(fund())], { issuer: 'CAMS' }) }))).toEqual([['added', null, 100, 0]]);
  });
  it('leaves Upstox to its connection', () => {
    const live = row({ sourceManaged: true, connectedProvider: 'upstox', holdingPlatform: 'Upstox Cloud' });
    const plan = run([demat('Rksv Securities India', stock())], [live]);
    expect(plan.changes).toEqual([]);
    expect(plan.notes[0]).toContain('1 holding stays with the Upstox connection');
    expect(run([demat('Rksv Securities India', stock())], []).changes[0].after?.holdingPlatform).toBe('Upstox');
  });
  it('leaves out a person who is not in the household', () => {
    expect(run([folios(fund())], [], { holders: { p1: LEAVE_OUT } }).changes).toEqual([]);
  });
});

it('finds nothing to change the second time', () => {
  const accounts = [demat('Zerodha', stock()), demat('Invented Securities', stock({ units: 20 })), folios(fund({ cost: 7400 }))];
  const { assets } = applyUpdate([], run(accounts, []).changes, NOW);
  expect(assets).toHaveLength(3);
  expect(run(accounts, assets)).toMatchObject({ changes: [], questions: [], costs: [] });
});

it('suggests a person only for an obvious name', () => {
  expect(suggestPerson('ASHA SAMPLE', people)).toBe('Asha');
  expect(suggestPerson('ASHA SAMPLE and RAVI SAMPLE', people)).toBeUndefined();
  expect(suggestPerson('MEERA SAMPLE', people)).toBeUndefined();
  expect(suggestPerson('ASHA SAMPLE', [person('Asha'), person('Sample')])).toBeUndefined();
});

it('knows when something newer is saved', () => {
  const given = statement([demat('Zerodha', stock())]);
  const record = (platformId: string, owner: string, updatedAt: number) => ({ platformId, platformName: platformId, owner, method: 'file' as const, updatedAt });
  expect(findNewerUpdate(given, [record('zerodha', 'Asha', NOW)], [people[0]])?.platformId).toBe('zerodha');
  expect(findNewerUpdate(given, [record('zerodha', 'Ravi', NOW), record('ibkr', 'Asha', NOW), record('zerodha', 'Asha', AS_OF - 1)], [people[0]])).toBeUndefined();
});
