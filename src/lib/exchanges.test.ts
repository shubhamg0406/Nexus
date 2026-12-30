import { describe, expect, it } from 'vitest';
import { getExpectedQuoteCurrencies, getProviderSymbol, getQuoteMismatch, parseListing } from './exchanges';

const symbolFor = (ticker: string, provider: 'yahoo' | 'alphavantage' | 'finnhub') => {
  const listing = parseListing(ticker);
  return listing ? getProviderSymbol(listing, provider) : undefined;
};

describe('exchanges', () => {
  it.each([
    ['NASDAQ:ABCD', 'ABCD'],
    ['NYSEARCA:ABCD', 'ABCD'],
    ['NYSE:V', 'V'],
    ['TSE:ABCD', 'ABCD.TO'],
    ['TSX:ABCD.UN', 'ABCD-UN.TO'],
    ['ABCD:TO', 'ABCD.TO'],
    ['CVE:ABCD', 'ABCD.V'],
    ['NEOE:ABCD', 'ABCD.NE'],
    ['neoe:abcd', 'ABCD.NE'],
    ['ABCD.NE', 'ABCD.NE'],
    ['CNSX:ABCD', 'ABCD.CN'],
    ['BOM:500001', '500001.BO'],
    ['BSE:ABCD', 'ABCD.BO'],
    ['NSE:ABCD', 'ABCD.NS'],
    ['LON:ABCD', 'ABCD.L'],
  ])('maps %s to its own Yahoo listing', (ticker, expected) => {
    expect(symbolFor(ticker, 'yahoo')).toBe(expected);
  });

  it.each(['ASX:ABCD', 'HKG:0001', 'CURRENCY:USDCAD', 'constructor:ABCD', 'NEOE:', ':ABCD'])('has no symbol for %s at any provider', (ticker) => {
    for (const provider of ['yahoo', 'alphavantage', 'finnhub'] as const) {
      expect(symbolFor(ticker, provider)).toBeNull();
    }
  });

  it.each(['NEOE:ABCD', 'CNSX:ABCD', 'LON:ABCD'])('does not offer %s to providers that cannot price it', (ticker) => {
    expect(symbolFor(ticker, 'alphavantage')).toBeNull();
    expect(symbolFor(ticker, 'finnhub')).toBeNull();
  });

  it('knows which currencies each market quotes in', () => {
    expect(getExpectedQuoteCurrencies('NEOE:ABCD')).toEqual(['CAD']);
    expect(getExpectedQuoteCurrencies('TSE:ABCD.U')).toEqual(['USD']);
    expect(getExpectedQuoteCurrencies('ABCD', 'India')).toEqual(['INR']);
    expect(getExpectedQuoteCurrencies('GC=F', 'India')).toBeNull();
    expect(getExpectedQuoteCurrencies('ABCD', 'Canada')).toBeNull();
    expect(getExpectedQuoteCurrencies('MUTF_IN:ABCD_1')).toEqual(['INR']);
  });

  it('explains a mismatched quote', () => {
    expect(getQuoteMismatch('NEOE:ABCD', 'CAD')).toBeNull();
    expect(getQuoteMismatch('NEOE:ABCD', 'USD')).toContain('in USD, not CAD');
    expect(getQuoteMismatch('NEOE:ABCD', undefined)).toContain('unknown currency');
    expect(getQuoteMismatch('ABCD', 'USD', 'Canada')).toBeNull();
  });
});
