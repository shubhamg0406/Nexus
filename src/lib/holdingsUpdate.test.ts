import { describe, expect, it } from 'vitest';
import type { Asset } from '../store/db';
import { applyUpdate, describePlan, mayBeNewMoney, netBought, planByHand, planUpdate, StaleUpdateError, undoUpdate } from './holdingsUpdate';
import type { Statement, StatementAccount, StatementHolding } from './statements/types';

const NOW = Date.UTC(2026, 11, 30);
const owner = { label: 'Sam', aliases: ['sam@example.com'] };

function asset(id: string, fields: Partial<Asset> = {}): Asset {
  return { id, name: id, ticker: `TSE:${id}`, quantity: 10, costBasis: 1000, currency: 'CAD', owner: 'Sam', country: 'Canada', assetClass: 'TFSA', autoUpdate: true, holdingPlatform: 'Wealthsimple', ...fields };
}
function held(symbol: string, quantity: number, fields: Partial<StatementHolding> = {}): StatementHolding {
  return { kind: 'security', name: `${symbol} Inc`, symbol, exchange: 'TSE', quantity, currency: 'CAD', ...fields };
}
function account(holdings: StatementHolding[], fields: Partial<StatementAccount> = {}): StatementAccount {
  return { key: 'A1', label: 'TFSA', kind: 'TFSA', coverage: 'full', holdings, ...fields };
}
const statement = (...accounts: StatementAccount[]): Statement => ({ platform: 'Wealthsimple', platformAliases: ['wealthsimple'], asOf: NOW, accounts, warnings: [] });
const plan = (assets: Asset[], report: Statement, more: Partial<Parameters<typeof planUpdate>[0]> = {}) => planUpdate({ assets, statement: report, owner, now: NOW, ...more });
const cash = (quantity: number): StatementHolding => ({ kind: 'cash', name: 'Cash', quantity, currency: 'CAD' });

describe('planUpdate', () => {
  it('says what changed in plain words', () => {
    const assets = [asset('AAA'), asset('BBB'), asset('CCC'), asset('DDD'), asset('EEE'), asset('money', { name: 'Cash', ticker: undefined, quantity: 1, costBasis: 310, currentPrice: 310, autoUpdate: false })];
    const result = plan(assets, statement(account([held('AAA', 12), held('BBB', 9), held('CCC', 11), held('DDD', 10), held('NEW', 5), cash(1185)])));
    expect(describePlan(result.changes)).toBe('3 quantities changed, 1 new, 1 no longer there, cash updated');
    expect(result.unchanged).toBe(1);
    expect(result.questions).toEqual([]);
  });

  it('keeps the name, ticker, date, notes and class the user chose', () => {
    const mine = asset('AAA', { name: 'My favourite', comments: 'Keep', purchaseDate: '2020-01-02', assetClass: 'TFSA growth' });
    const { changes } = plan([mine], statement(account([held('AAA', 12, { cost: 1300 })])));
    expect(changes[0].after).toMatchObject({ name: 'My favourite', ticker: 'TSE:AAA', comments: 'Keep', purchaseDate: '2020-01-02', assetClass: 'TFSA growth', quantity: 12, costBasis: 1300 });
  });

  it('matches one listing written in different ways', () => {
    for (const ticker of ['AAA:TO', 'AAA.TO', 'TSE:AAA', 'NEOE:AAA', 'AAA']) {
      const result = plan([asset('AAA', { ticker })], statement(account([held('AAA', 10)])));
      expect([ticker, result.unchanged, result.changes.length]).toEqual([ticker, 1, 0]);
    }
  });

  it('does not take a U.S. listing for the Canadian one', () => {
    const { changes } = plan([asset('AAA')], statement(account([held('AAA', 10, { exchange: 'NYSE', currency: 'USD' })])));
    expect(changes.map((change) => change.kind)).toEqual(['added', 'missing']);
  });

  it('never touches another person, platform, account or connected holding', () => {
    const others = [
      asset('p', { ticker: 'TSE:AAA', owner: 'Alex' }), asset('q', { ticker: 'TSE:AAA', holdingPlatform: 'Questrade' }),
      asset('r', { ticker: 'TSE:AAA', assetClass: 'RRSP' }), asset('s', { ticker: 'TSE:AAA', sourceManaged: true }),
    ];
    const result = plan(others, statement(account([held('AAA', 99)])), { useAccounts: { A1: true } });
    expect(result.changes.map((change) => change.kind)).toEqual(['added']);
    expect(result.notes).toContain('RRSP is not in this file, so nothing in it changes.');
  });

  it('finds holdings saved under any label of the same person', () => {
    expect(plan([asset('AAA', { owner: 'SAM@example.com' })], statement(account([held('AAA', 10)]))).unchanged).toBe(1);
  });

  it('keeps the same security in two accounts apart', () => {
    const assets = [asset('t', { ticker: 'TSE:AAA' }), asset('r', { ticker: 'TSE:AAA', assetClass: 'RRSP' })];
    const { changes } = plan(assets, statement(account([held('AAA', 11)]), account([held('AAA', 12)], { key: 'A2', label: 'RRSP', kind: 'RRSP' })));
    expect(changes.map((change) => [change.before?.id, change.after?.quantity])).toEqual([['t', 11], ['r', 12]]);
  });

  it('asks when a holding does not say which account it is in', () => {
    const assets = [asset('x', { ticker: 'TSE:AAA', assetClass: 'TFSA/RRSP/FHSA' })];
    const report = statement(account([held('AAA', 11)]), account([held('AAA', 12)], { key: 'A2', label: 'RRSP', kind: 'RRSP' }));
    expect(plan(assets, report).questions).toHaveLength(2);
    expect(plan(assets, report).changes).toEqual([]);
    expect(plan(assets, statement(account([held('AAA', 11)]))).changes[0]).toMatchObject({ kind: 'quantity', before: { id: 'x' } });
  });

  it('asks which account of two alike, then follows the answer', () => {
    const report = statement(account([held('AAA', 11)]), account([held('AAA', 5)], { key: 'A2', label: 'TFSA 2' }));
    const first = plan([asset('AAA')], report);
    expect(first.changes).toEqual([]);
    const [one, two] = first.questions;
    const next = plan([asset('AAA')], report, { answers: { [one.id]: 'new', [two.id]: 'AAA' } });
    expect(next.questions).toEqual([]);
    expect(next.changes.map((change) => [change.kind, change.after?.quantity]).sort()).toEqual([['added', 11], ['quantity', 5]]);
  });

  it('asks before adding what may already be there, and remembers the answer', () => {
    const mine = asset('f', { name: 'Example Global Equity Growth Direct', ticker: undefined, autoUpdate: false });
    const row = held('', 10, { name: 'Example Global Equity Fund - Direct Plan - Growth', symbol: undefined, exchange: undefined, isin: 'INF000X01AA1' });
    const [question] = plan([mine], statement(account([row]))).questions;
    expect(question.candidates.map((candidate) => candidate.id)).toEqual(['f']);
    const answered = plan([mine], statement(account([row])), { answers: { [question.id]: 'f' } });
    expect(answered.changes.map((change) => change.kind)).toEqual(['matched']);
    expect(describePlan(answered.changes)).toBe('Nothing has changed');
    const saved = applyUpdate([mine], answered.changes).assets;
    expect(plan(saved, statement(account([{ ...row, quantity: 12 }])))).toMatchObject({ questions: [], changes: [{ kind: 'quantity' }] });
  });

  it('does not offer to remove a holding it is asking about', () => {
    const mine = asset('f', { name: 'Example Global Equity', ticker: undefined });
    const row = held('', 10, { name: 'Example Global Equity Units A', symbol: undefined });
    expect(plan([mine], statement(account([row]))).changes).toEqual([]);
  });

  it('does not mix up direct and regular plans', () => {
    const mine = asset('f', { name: 'Example Midcap Fund Direct Growth', ticker: undefined });
    const row = held('', 10, { name: 'Example Midcap Fund Regular Growth', symbol: undefined });
    expect(plan([mine], statement(account([row]))).questions).toEqual([]);
  });

  it('asks which account it is when neither the file nor Nexus can tell', () => {
    const assets = [asset('AAA'), asset('r', { ticker: 'TSE:AAA', assetClass: 'RRSP' })];
    const report = statement(account([held('AAA', 11)], { kind: null }));
    expect(plan(assets, report)).toMatchObject({ changes: [], unknownAccounts: [{ key: 'A1', options: ['TFSA', 'RRSP'] }] });
    expect(plan(assets, report, { accountKinds: { A1: 'RRSP' } }).changes.map((change) => change.before?.id)).toEqual(['r']);
  });

  describe('holdings that are not in the file', () => {
    const three = [asset('AAA'), asset('BBB'), asset('CCC')];
    it('changes nothing for an empty account', () => {
      const result = plan(three, statement(account([])));
      expect(result.changes).toEqual([]);
      expect(result.notes[0]).toBe('TFSA is empty in this file, so nothing in it changes.');
    });
    it('offers no removal when some rows could not be read', () => {
      expect(plan(three, statement(account([held('AAA', 10)], { coverage: 'partial' }))).changes).toEqual([]);
    });
    it('never decides a removal itself, even for a single sale', () => {
      expect(plan(three, statement(account([held('AAA', 10), held('BBB', 10)]))).changes).toMatchObject([{ kind: 'missing', selected: null, before: { id: 'CCC' } }]);
    });
    it('warns when most of the account is gone', () => {
      const mostly = plan(three, statement(account([held('AAA', 10)])));
      expect(mostly.changes.map((change) => change.selected)).toEqual([null, null]);
      expect(mostly.notes[0]).toContain('Check it is the right file');
    });
  });

  describe('an account that a live connection also covers', () => {
    const live = asset('live', { ticker: 'NSE:AAA', currency: 'INR', country: 'India', assetClass: 'Equity', sourceManaged: true, connectedProvider: 'upstox', holdingPlatform: 'Upstox' });
    const report = statement(account([held('AAA', 10, { exchange: 'NSE', currency: 'INR' })], { label: 'Demat', kind: null }));
    it('asks before it adds the same holdings twice', () => {
      expect(plan([live], report)).toMatchObject({ changes: [], doubleAccounts: [{ key: 'A1', connectedTo: 'Upstox', count: 1 }] });
      expect(plan([live], report, { useAccounts: { A1: false } })).toMatchObject({ changes: [], doubleAccounts: [], notes: ['Demat stays with Upstox, so nothing in it changes.'] });
      expect(plan([live], report, { useAccounts: { A1: true } }).changes.map((change) => change.kind)).toEqual(['added']);
    });
    it('does not mind one stock in common', () => {
      const other = statement(account(['AAA', 'BBB', 'CCC'].map((symbol) => held(symbol, 1, { exchange: 'NSE', currency: 'INR' })), { kind: null }));
      expect(plan([live], other).doubleAccounts).toEqual([]);
    });
    it('does not mind another person\'s connection', () => {
      expect(plan([{ ...live, owner: 'Alex' }], report).doubleAccounts).toEqual([]);
    });
  });

  describe('cost and price', () => {
    const cost = (row: StatementHolding, fields: Partial<Asset> = {}) => plan([asset('AAA', fields)], statement(account([row]))).changes[0];
    it('uses the cost the platform gives', () => expect(cost(held('AAA', 12, { cost: 1250 }))).toMatchObject({ after: { costBasis: 1250 }, costEstimated: false }));
    it('adds new units at the current price', () => expect(cost(held('AAA', 12, { price: 150 }))).toMatchObject({ after: { costBasis: 1300 }, costEstimated: true }));
    it('keeps the average cost after a sale', () => expect(cost(held('AAA', 4, { price: 150 }))).toMatchObject({ after: { costBasis: 400 }, costEstimated: true }));
    it('leaves the price of a priced holding to its own source', () => expect(cost(held('AAA', 12, { price: 150 }), { currentPrice: 149 }).after?.currentPrice).toBe(149));
    it('updates the price of a holding nothing else prices, unless a newer one is saved', () => {
      expect(cost(held('AAA', 10, { price: 150 }), { autoUpdate: false, currentPrice: 90 })).toMatchObject({ kind: 'price', after: { currentPrice: 150, priceAsOf: NOW } });
      expect(cost(held('AAA', 10, { price: 150 }), { autoUpdate: false, currentPrice: 90, priceAsOf: NOW + 1 })).toBeUndefined();
    });
    it('does not multiply a holding entered as one amount', () => {
      const result = plan([asset('AAA', { autoUpdate: false, quantity: 1, currentPrice: 1000 })], statement(account([held('AAA', 145)])));
      expect(result.questions).toMatchObject([{ reason: 'single_amount' }]);
      expect(result.changes).toEqual([]);
    });
  });

  it('puts the difference on the largest of several purchases', () => {
    const assets = [asset('one', { ticker: 'TSE:AAA', quantity: 4, costBasis: 300 }), asset('two', { ticker: 'TSE:AAA', quantity: 6, costBasis: 700 })];
    const { changes } = plan(assets, statement(account([held('AAA', 12, { cost: 1250 })])));
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ before: { id: 'two' }, after: { quantity: 8, costBasis: 950 } });
  });

  it('adds up purchases the platform lists separately', () => {
    expect(plan([asset('AAA')], statement(account([held('AAA', 4), held('AAA', 6)]))).unchanged).toBe(1);
  });

  it('files a new holding beside the account it belongs to', () => {
    const { changes } = plan([asset('AAA', { assetClass: 'My TFSA', holdingPlatform: 'WealthSimple' })], statement(account([held('AAA', 10), held('BBB', 5, { price: 20 }), held('ZZZ', 1, { exchange: undefined })])));
    expect(changes[0].after).toMatchObject({ ticker: 'TSE:BBB', owner: 'Sam', assetClass: 'My TFSA', holdingPlatform: 'WealthSimple', costBasis: 100, autoUpdate: true });
    // Without an exchange the letters could be another security, so nothing may look them up.
    expect(changes[1].after).toMatchObject({ autoUpdate: false });
    expect(changes[1].after).not.toHaveProperty('ticker');
  });

  it('is settled after one update', () => {
    const report = statement(account([held('AAA', 12), held('BBB', 5), cash(50), { ...cash(70), currency: 'USD' }]));
    const { assets } = applyUpdate([asset('AAA')], plan([asset('AAA')], report).changes);
    expect(plan(assets, report)).toMatchObject({ changes: [], questions: [], unchanged: 4 });
  });
});

describe('applyUpdate and undoUpdate', () => {
  const start = [asset('AAA', { comments: 'Keep' }), asset('BBB'), asset('CCC')];
  const { changes } = plan(start, statement(account([held('AAA', 12), held('BBB', 10), held('NEW', 5)])));

  it('applies and takes back everything', () => {
    const { assets, undo } = applyUpdate(start, changes);
    expect(assets.map((item) => [item.id === 'AAA' || item.id === 'BBB' ? item.id : 'new', item.quantity])).toEqual([['AAA', 12], ['BBB', 10], ['new', 5]]);
    const back = undoUpdate(assets, undo);
    expect(back.kept).toBe(0);
    expect(JSON.parse(JSON.stringify(back.assets.sort((a, b) => a.id.localeCompare(b.id))))).toEqual(start);
  });

  it('keeps notes and prices saved while the preview was open', () => {
    const meanwhile = start.map((item) => (item.id === 'AAA' ? { ...item, comments: 'Edited', currentPrice: 7 } : item));
    const { assets, undo } = applyUpdate(meanwhile, changes);
    expect(assets[0]).toMatchObject({ comments: 'Edited', currentPrice: 7, quantity: 12 });
    expect(undoUpdate(assets, undo).assets[0]).toMatchObject({ comments: 'Edited', quantity: 10 });
  });

  it('refuses when a quantity changed since the preview', () => {
    const meanwhile = start.map((item) => (item.id === 'AAA' ? { ...item, quantity: 11 } : item));
    expect(() => applyUpdate(meanwhile, changes)).toThrow(StaleUpdateError);
  });

  it('does not undo over a later edit', () => {
    const { assets, undo } = applyUpdate(start, changes);
    const edited = assets.map((item) => (item.id === 'AAA' ? { ...item, quantity: 20 } : item));
    const back = undoUpdate(edited, undo);
    expect(back.kept).toBe(1);
    expect(back.assets.find((item) => item.id === 'AAA')?.quantity).toBe(20);
  });
});

describe('new money', () => {
  const start = [asset('AAA', { currentPrice: 20 }), asset('BBB', { currentPrice: 50 })];
  it('is asked about only when something went up', () => {
    expect(mayBeNewMoney(plan(start, statement(account([held('AAA', 12), held('BBB', 10)]))).changes)).toBe(true);
    expect(mayBeNewMoney(plan(start, statement(account([held('AAA', 8), held('BBB', 10)]))).changes)).toBe(false);
  });
  it('counts what was bought less what was sold, not price moves', () => {
    const { changes } = plan(start, statement(account([held('AAA', 15), held('BBB', 9), held('NEW', 2, { price: 30 }), { ...cash(100), currency: 'USD' }])));
    expect(netBought(changes)).toEqual({ CAD: 5 * 20 - 50 + 60, USD: 100 });
    expect(netBought(planByHand([asset('house', { quantity: 1, currentPrice: 500 })], { house: { value: 600 } }))).toEqual({});
  });
});

describe('planByHand', () => {
  const pension = asset('pension', { ticker: undefined, autoUpdate: false, quantity: 1, costBasis: 500, currentPrice: 800 });
  it('takes a new value or quantity and skips what stayed the same', () => {
    const changes = planByHand([pension, asset('AAA', { currentPrice: 20 }), asset('BBB', { currentPrice: 5 })], { pension: { value: 900 }, AAA: { quantity: 12 }, BBB: { quantity: 10, value: 50 } }, NOW);
    expect(changes).toMatchObject([
      { kind: 'price', after: { quantity: 1, currentPrice: 900, costBasis: 500, priceAsOf: NOW } },
      { kind: 'quantity', after: { quantity: 12, costBasis: 1040, currentPrice: 20 } },
    ]);
  });
  it('keeps cash and its cost the same, and can be undone', () => {
    const money = asset('money', { name: 'Savings', ticker: undefined, autoUpdate: false, quantity: 1, costBasis: 100, currentPrice: 100 });
    const { assets, undo } = applyUpdate([money, pension], planByHand([money, pension], { money: { value: 250 }, pension: { remove: true } }));
    expect(assets).toMatchObject([{ id: 'money', currentPrice: 250, costBasis: 250 }]);
    expect(undoUpdate(assets, undo).assets.map((item) => [item.id, item.currentPrice])).toEqual([['money', 100], ['pension', 800]]);
  });
});
