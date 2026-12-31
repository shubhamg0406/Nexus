import { describe, expect, it } from 'vitest';
import type { Asset } from '../store/db';
import type { PortfolioDocument } from '../store/portfolioHelpers';
import { planByHand } from './holdingsUpdate';
import { getPlatform } from './platforms';
import { applyHoldingsUpdate, fitRestorePoints, listPeople, listSources, MAX_RESTORE_BYTES, MAX_SAVED_BYTES, savedSize, undoHoldingsUpdate } from './sources';
import type { SourceRecord } from './sources';

const DAY = 86_400_000;
const NOW = new Date(2026, 5, 15, 12).getTime();
const asset = (id: string, over: Partial<Asset> = {}): Asset => ({
  id, name: `Holding ${id}`, quantity: 10, costBasis: 100, currency: 'CAD', owner: 'Person A', country: 'Canada',
  assetClass: 'TFSA', autoUpdate: true, ticker: `TSE:${id}`, currentPrice: 12, holdingPlatform: 'Wealthsimple', ...over,
} as Asset);
const record = (over: Partial<SourceRecord> = {}): SourceRecord => ({ platformId: 'wealthsimple', platformName: 'Wealthsimple', owner: 'Person A', method: 'file', ...over });

describe('getPlatform', () => {
  it('knows a platform under the names people give it', () => {
    expect(getPlatform('Interactive Brokers Canada').id).toBe('ibkr');
    expect(getPlatform('HDFC Bank').id).toBe('hdfc');
    expect(getPlatform('Coin').id).toBe('zerodha');
    expect(getPlatform('Coinbase').id).toBe('coinbase');
    expect(getPlatform('').id).toBe('');
  });
});

describe('listSources', () => {
  it('lists one row per platform and person, and nothing for live rows', () => {
    const rows = listSources({ assets: [asset('A'), asset('B'), asset('C', { owner: 'Person B' }), asset('D', { sourceManaged: true, holdingPlatform: 'Upstox' })], records: [], now: NOW });
    expect(rows.map((row) => [row.platform.id, row.owner, row.state, row.headline])).toEqual([
      ['wealthsimple', 'Person A', 'new', '2 holdings'], ['wealthsimple', 'Person B', 'new', '1 holding'],
    ]);
  });
  it('asks only when the usual time has passed', () => {
    const state = (days: number) => listSources({ assets: [asset('A')], records: [record({ updatedAt: NOW - days * DAY })], now: NOW })[0];
    expect(state(34)).toMatchObject({ state: 'fine' });
    expect(state(35)).toMatchObject({ state: 'due', headline: 'Last updated 35 days ago' });
  });
  it('says when access ends before it does', () => {
    const headline = (days: number) => listSources({ assets: [asset('A', { holdingPlatform: 'Interactive Brokers' })], records: [record({ platformId: 'ibkr', platformName: 'Interactive Brokers', method: 'direct', updatedAt: NOW, accessEndsAt: NOW + days * DAY })], now: NOW })[0].headline;
    expect([headline(15), headline(9), headline(0), headline(-1)]).toEqual(['Today', 'Access ends in 9 days', 'Access ends today', 'Access has ended']);
  });
  it('honours a reminder', () => {
    const at = (now: number) => listSources({ assets: [asset('A')], records: [record({ remindAt: NOW + DAY })], now })[0].state;
    expect([at(NOW), at(NOW + DAY)]).toEqual(['fine', 'due']);
  });
  it('shows a person with two labels once', () => {
    const assets = [asset('A'), asset('B', { owner: 'a@example.com' })];
    const people = listPeople(assets, [{ sourceOwnerLabel: 'Person A', displayName: 'Person A', linkedMemberEmail: 'a@example.com' }] as never, [{ email: 'a@example.com' }]);
    expect(people).toHaveLength(1);
    expect(people[0].name).toBe('Person A');
    expect(listSources({ assets, records: [], people, now: NOW })).toHaveLength(1);
  });
});

describe('listPeople', () => {
  const members = [{ email: 'asha@example.com' }, { email: 'ravi@example.com' }];
  const owned = (...owners: string[]) => owners.map((owner, index) => asset(String(index), { owner }));
  const names = [{ email: 'asha@example.com', name: 'Asha Example' }, { email: 'ravi@example.com', name: 'ravi' }];

  it('shows a member once when the name they sign in with is the owner of holdings', () => {
    expect(listPeople(owned('Asha', 'Ravi', 'Asha Holdings Inc'), [], members, names)).toMatchObject([
      { name: 'Asha', memberEmail: 'asha@example.com', aliases: ['Asha', 'asha@example.com'] }, { name: 'Ravi', memberEmail: 'ravi@example.com' }, { name: 'Asha Holdings Inc', memberEmail: undefined },
    ]);
  });
  it('does not link a name that fits two labels or two members, or a member who is linked already', () => {
    const emails = (...given: Parameters<typeof listPeople>) => listPeople(...given).filter((person) => !person.name.includes('@')).map((person) => person.memberEmail);
    expect(emails(owned('Asha', 'Asha Example'), [], members, names)).toEqual([undefined, undefined]);
    expect(emails(owned('Asha'), [], members, [names[0], { email: 'ravi@example.com', name: 'Asha Other' }])).toEqual([undefined]);
    expect(emails(owned('Asha', 'A'), [{ sourceOwnerLabel: 'A', displayName: 'A', linkedMemberEmail: 'asha@example.com' }] as never, members, names)).toEqual([undefined, 'asha@example.com']);
  });
});

describe('applyHoldingsUpdate', () => {
  const portfolio = { assets: [asset('A'), asset('B')], sources: [record({ updatedAt: 1, remindAt: 2 })] } as unknown as PortfolioDocument;
  const changes = () => planByHand(portfolio.assets, { A: { quantity: 15 } }, NOW);

  it('saves the change, the day and the answer about new money', () => {
    const { portfolio: next } = applyHoldingsUpdate(portfolio, { changes: changes(), source: record(), newMoney: 'unsure' }, NOW);
    expect(next.assets.find((item) => item.id === 'A')!.quantity).toBe(15);
    expect(next.assets.find((item) => item.id === 'B')).toEqual(portfolio.assets[1]);
    expect(next.sources).toEqual([record({ updatedAt: NOW })]);
    expect(next.holdingsUpdates).toMatchObject([{ at: NOW, newMoney: 'unsure', net: { CAD: 60 } }]);
  });
  it('puts everything back', () => {
    const { portfolio: next, undo } = applyHoldingsUpdate(portfolio, { changes: changes(), source: record() }, NOW);
    const back = undoHoldingsUpdate(next, undo);
    expect(back.kept).toBe(0);
    expect(back.portfolio.assets.find((item) => item.id === 'A')!.quantity).toBe(10);
    expect(back.portfolio.sources).toEqual(portfolio.sources);
    expect(back.portfolio.holdingsUpdates).toEqual([]);
  });
});

describe('keeping Undo', () => {
  const portfolio = { assets: [asset('A'), asset('B')], sources: [record({ updatedAt: 1 })] } as unknown as PortfolioDocument;
  const setTo = (current: PortfolioDocument, quantity: number, at: number) => applyHoldingsUpdate(current, { changes: planByHand(current.assets, { A: { quantity } }, at), source: record() }, at).portfolio;

  it('brings a removed holding back after a reload', () => {
    const { portfolio: next } = applyHoldingsUpdate(portfolio, { changes: planByHand(portfolio.assets, { B: { remove: true } }, NOW), source: record() }, NOW);
    const reloaded = JSON.parse(JSON.stringify(next)) as PortfolioDocument;
    expect(reloaded.assets).toHaveLength(1);
    const back = undoHoldingsUpdate(reloaded, reloaded.restorePoints![0].undo).portfolio;
    expect(back.assets.find((item) => item.id === 'B')).toEqual(portfolio.assets[1]);
    expect(back.restorePoints).toEqual([]);
  });
  it('takes updates of the same holdings back newest first, all the way to the start', () => {
    const second = setTo(setTo(portfolio, 15, NOW), 20, NOW + 5);
    const [first, last] = second.restorePoints!;
    expect(() => undoHoldingsUpdate(second, first.undo)).toThrow('Undo that one first');
    const back = undoHoldingsUpdate(second, last.undo).portfolio;
    expect(back).toMatchObject({ assets: [{ quantity: 15 }, {}], sources: [{ updatedAt: NOW }] });
    expect(undoHoldingsUpdate(back, first.undo)).toMatchObject({ kept: 0, portfolio: { assets: portfolio.assets, sources: portfolio.sources } });
  });
  it('takes an older update of other holdings back on its own', () => {
    const { portfolio: second } = applyHoldingsUpdate(setTo(portfolio, 15, NOW), { changes: planByHand([asset('B')], { B: { quantity: 3 } }, NOW + 5), source: record({ platformId: 'webull' }) }, NOW + 5);
    expect(undoHoldingsUpdate(second, second.restorePoints![0].undo).portfolio.assets.map((item) => item.quantity)).toEqual([portfolio.assets[0].quantity, 3]);
  });
  it('sorts holdings by platform without calling them up to date', () => {
    const after = { ...asset('A'), holdingPlatform: 'Qtrade' };
    const change = { id: 'x', kind: 'details' as const, accountLabel: '', name: 'A', before: asset('A'), after, costEstimated: false, selected: true };
    const { portfolio: next } = applyHoldingsUpdate(portfolio, { changes: [change], source: record(), summary: 'Moved', isSorting: true }, NOW);
    expect([next.assets[0].holdingPlatform, next.sources]).toEqual(['Qtrade', portfolio.sources]);
    expect(undoHoldingsUpdate(next, next.restorePoints![0].undo).portfolio).toMatchObject({ assets: [{ holdingPlatform: 'Wealthsimple' }, {}], sources: portfolio.sources });
  });
  it('drops the oldest first, and all of it before a holding cannot be saved', () => {
    const point = (id: string, bytes: number) => ({ at: NOW, summary: 'x'.repeat(bytes), undo: { updateId: id } }) as never;
    const ids = (value: { restorePoints?: Array<{ undo: { updateId: string } }> }) => value.restorePoints!.map((item) => item.undo.updateId);
    expect(ids(fitRestorePoints({ restorePoints: [point('1', 100_000), point('2', 100_000), point('3', 100_000)] }))).toEqual(['2', '3']);
    const full = { notes: 'x'.repeat(MAX_SAVED_BYTES - 50_000), restorePoints: [point('1', 30_000), point('2', 30_000)] };
    expect(ids(fitRestorePoints(full))).toEqual(['2']);
    expect(savedSize(fitRestorePoints(full))).toBeLessThanOrEqual(MAX_SAVED_BYTES);
    expect(ids(fitRestorePoints({ ...full, notes: 'x'.repeat(MAX_SAVED_BYTES) }))).toEqual([]);
    expect(MAX_RESTORE_BYTES).toBe(250_000);
  });
});
