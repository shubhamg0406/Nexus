import { describe, expect, it } from 'vitest';
import { getLastSession, getMarket, getMarketDate, getSessionsBehind, isMarketOpen } from './marketCalendar';

const at = (iso: string) => Date.parse(iso);

describe('getMarket', () => {
  it.each([
    [{ ticker: 'VTI', assetClass: 'ETF', country: 'Canada' }, 'US'],
    [{ ticker: 'TSE:XIC', assetClass: 'ETF', country: 'Canada' }, 'CA'],
    [{ ticker: 'XIC.TO', assetClass: 'ETF', country: 'Canada' }, 'CA'],
    [{ ticker: 'NSE:ABC', assetClass: 'Stocks', country: 'India' }, 'IN'],
    [{ ticker: 'ABC', assetClass: 'Stocks', country: 'India' }, 'IN'],
    [{ ticker: 'AMFI:900001', assetClass: 'Mutual Funds', country: 'India' }, 'IN_FUND'],
    [{ ticker: '900001', assetClass: 'Other', country: 'India' }, 'IN_FUND'],
    [{ assetClass: 'Gold', country: 'India' }, 'GOLD'],
  ])('%o trades in %s', (asset, market) => expect(getMarket(asset)).toBe(market));
});

describe('getLastSession', () => {
  it.each([
    ['during trading, the day before', 'US', '2026-12-29T16:00:00Z', '2026-12-28'],
    ['after the close, the same day', 'US', '2026-12-29T21:00:00Z', '2026-12-29'],
    ['on a Sunday, Friday', 'US', '2026-12-13T18:00:00Z', '2026-12-11'],
    ['Monday before the open, Friday', 'CA', '2026-12-14T13:00:00Z', '2026-12-11'],
    ['Thanksgiving is closed in the U.S.', 'US', '2026-11-26T23:00:00Z', '2026-11-25'],
    ['but open in Canada', 'CA', '2026-11-26T23:00:00Z', '2026-11-26'],
    ['Christmas and the moved Boxing Day', 'CA', '2026-12-28T23:00:00Z', '2026-12-24'],
    ['Good Friday', 'US', '2026-04-03T23:00:00Z', '2026-04-02'],
    ['Independence Day moved to Friday', 'US', '2026-07-03T23:00:00Z', '2026-07-02'],
    ['Victoria Day', 'CA', '2026-05-18T23:00:00Z', '2026-05-15'],
    ['Easter Monday in London', 'GB', '2026-04-06T20:00:00Z', '2026-04-02'],
    ['Mumbai closes at 10:00 UTC', 'IN', '2026-12-29T10:00:00Z', '2026-12-29'],
    ['a fund NAV is due late in the evening', 'IN_FUND', '2026-12-29T10:00:00Z', '2026-12-28'],
  ] as const)('%s', (_name, market, now, expected) => {
    expect(getLastSession(market, at(now)).date).toBe(expected);
  });

  it('follows daylight saving time', () => {
    expect(getLastSession('US', at('2026-07-15T23:00:00Z')).close).toBe(at('2026-07-15T20:00:00Z'));
    expect(getLastSession('US', at('2026-12-15T23:00:00Z')).close).toBe(at('2026-12-15T21:00:00Z'));
  });

  it('keeps the Friday before a Saturday New Year open in the U.S.', () => {
    expect(getLastSession('US', at('2027-12-31T23:00:00Z')).date).toBe('2027-12-31');
  });
});

it('counts missed trading days, not calendar days', () => {
  expect(getSessionsBehind('US', at('2026-12-11T21:00:00Z'), at('2026-12-13T12:00:00Z'))).toBe(0);
  expect(getSessionsBehind('US', at('2026-12-11T21:00:00Z'), at('2026-12-15T22:00:00Z'))).toBe(2);
});

it('knows when a market is open', () => {
  expect(isMarketOpen('US', at('2026-12-29T15:00:00Z'))).toBe(true);
  expect(isMarketOpen('US', at('2026-12-29T14:00:00Z'))).toBe(false);
  expect(isMarketOpen('US', at('2026-12-25T15:00:00Z'))).toBe(false);
});

it('keeps the date of the market, not of the reader', () => {
  expect(getMarketDate('JP', at('2026-12-28T23:30:00Z'))).toBe('2026-12-29');
});
