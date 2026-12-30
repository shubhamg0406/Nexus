import { describe, expect, it } from 'vitest';
import type { Asset } from '../store/db';
import { formatPriceDate, getPriceStatus, needsPriceRefresh, summarizePrices } from './priceStatus';

const at = (iso: string) => Date.parse(iso);
const FRIDAY_CLOSE = at('2026-12-11T21:00:00Z');
const SUNDAY = at('2026-12-13T18:00:00Z');

function row(overrides: Partial<Asset> = {}): Asset {
  return {
    id: 'a', name: 'Sample', ticker: 'VTI', quantity: 1, costBasis: 1, currency: 'USD', owner: 'Alex', country: 'Canada', assetClass: 'ETF',
    autoUpdate: true, currentPrice: 10, priceFetchStatus: 'success', priceAsOf: FRIDAY_CLOSE, priceCheckedAt: FRIDAY_CLOSE + 1000, ...overrides,
  };
}
const state = (asset: Asset, now = SUNDAY) => getPriceStatus(asset, now).state;

describe('getPriceStatus', () => {
  it('accepts the last close all weekend, even when a later lookup failed', () => {
    expect(state(row())).toBe('current');
    expect(state(row({ priceFetchStatus: 'failed', priceIssue: 'temporary' }))).toBe('current');
  });

  it('calls Friday\'s price older once Monday has closed', () => {
    expect(state(row(), at('2026-12-14T22:00:00Z'))).toBe('older');
  });

  it('does not take a price from before the close as the closing price', () => {
    const midday = at('2026-12-14T17:00:00Z');
    const asset = row({ priceAsOf: midday, priceCheckedAt: midday });
    expect(state(asset, at('2026-12-14T20:00:00Z'))).toBe('current');
    expect(state(asset, at('2026-12-14T22:00:00Z'))).toBe('older');
  });

  it('allows one missing day when the source was asked after the close, for holidays Nexus does not know', () => {
    const thursday = at('2026-12-10T10:00:00Z');
    const asset = row({ ticker: 'NSE:ABC', country: 'India', priceAsOf: thursday });
    expect(state({ ...asset, priceCheckedAt: SUNDAY })).toBe('current');
    expect(state({ ...asset, priceCheckedAt: thursday })).toBe('older');
  });

  it('treats an unknown date as older, not as fresh', () => {
    expect(state(row({ priceAsOf: undefined, lastUpdated: SUNDAY }))).toBe('older');
  });

  it.each([
    ['no ticker', { ticker: '' }, 'Add ticker'],
    ['an unknown ticker', { priceIssue: 'not_found' }, 'Check ticker'],
    ['a BSE code without a source', { ticker: 'BOM:599999', priceIssue: 'not_found' }, 'Enter price'],
    ['a BSE name that is unknown', { ticker: 'BOM:SAMPLE', priceIssue: 'not_found' }, 'Check ticker'],
    ['an unsupported exchange', { priceIssue: 'unsupported' }, 'Change ticker'],
    ['an unconfirmed fund', { priceIssue: 'confirm_fund' }, 'Choose fund'],
    ['a price that failed for weeks', { priceAsOf: at('2026-11-20T21:00:00Z'), priceFetchStatus: 'failed', priceIssue: 'temporary' }, 'Check ticker'],
  ] as const)('asks for a person when there is %s', (_name, overrides, fix) => {
    expect(getPriceStatus(row(overrides), SUNDAY)).toMatchObject({ state: 'attention', problem: { fix } });
  });

  it('only calls a long absence older until a lookup has been tried', () => {
    expect(state(row({ priceAsOf: at('2026-11-20T21:00:00Z'), priceCheckedAt: at('2026-11-20T21:00:00Z') }))).toBe('older');
  });

  it('leaves manual and connected rows out', () => {
    expect(state(row({ autoUpdate: false }))).toBe('manual');
    expect(state(row({ autoUpdate: false, sourceManaged: true }))).toBe('synced');
  });
});

it('refreshes old prices on open, and current ones only while the market trades', () => {
  expect(needsPriceRefresh(row(), SUNDAY)).toBe(false);
  expect(needsPriceRefresh(row(), at('2026-12-14T15:00:00Z'))).toBe(true);
  expect(needsPriceRefresh(row({ priceCheckedAt: at('2026-12-14T14:55:00Z') }), at('2026-12-14T15:00:00Z'))).toBe(false);
  expect(needsPriceRefresh(row({ ticker: '' }), SUNDAY)).toBe(false);
  expect(needsPriceRefresh(row({ autoUpdate: false }), SUNDAY)).toBe(false);
});

it('every row is counted exactly once', () => {
  const summary = summarizePrices([
    row(), row({ priceAsOf: undefined }), row({ ticker: '' }), row({ autoUpdate: false }), row({ sourceManaged: true }),
  ], SUNDAY);
  expect([summary.current, summary.older, summary.attention, summary.manual].map((rows) => rows.length)).toEqual([1, 1, 1, 1]);
  expect(summary.checkedAt).toBe(FRIDAY_CLOSE + 1000);
});

it('names the day of the price in its own market', () => {
  expect(formatPriceDate(row({ ticker: 'TYO:1234', priceAsOf: at('2026-12-10T23:30:00Z') }), SUNDAY)).toBe('Dec 11');
  expect(formatPriceDate(row({ priceAsOf: undefined }), SUNDAY)).toBeNull();
});
