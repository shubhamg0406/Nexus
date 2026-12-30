import { describe, expect, it } from 'vitest';
import type { Asset } from '../store/db';
import type { PortfolioDocument } from '../store/portfolioHelpers';
import { planByHand } from './holdingsUpdate';
import { getPlatform } from './platforms';
import { applyHoldingsUpdate, listPeople, listSources, undoHoldingsUpdate } from './sources';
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
    const state = (days: number) => listSources({ assets: [], records: [record({ updatedAt: NOW - days * DAY })], now: NOW })[0];
    expect(state(29)).toMatchObject({ state: 'fine' });
    expect(state(30)).toMatchObject({ state: 'due', headline: 'Last updated 30 days ago' });
  });
  it('says when access ends before it does', () => {
    const headline = (days: number) => listSources({ assets: [], records: [record({ platformId: 'ibkr', platformName: 'Interactive Brokers', method: 'direct', updatedAt: NOW, accessEndsAt: NOW + days * DAY })], now: NOW })[0].headline;
    expect([headline(15), headline(9), headline(0), headline(-1)]).toEqual(['Today', 'Access ends in 9 days', 'Access ends today', 'Access has ended']);
  });
  it('honours a reminder', () => {
    const at = (now: number) => listSources({ assets: [], records: [record({ remindAt: NOW + DAY })], now })[0].state;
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
