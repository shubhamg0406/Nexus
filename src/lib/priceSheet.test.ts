import { describe, expect, it } from 'vitest';
import { buildSheetRow, getSheetQuoteMismatch, getSheetSymbol, listSheetSymbols, mergeSheetRates, parseSheetRow } from './priceSheet';

const NOW = Date.parse('2026-12-29T22:00:00Z');
const asset = (ticker: string, overrides = {}) => ({ ticker, country: 'Canada', assetClass: 'ETF', autoUpdate: true, ...overrides });
const quote = (currency: string) => ({ price: 1, previousClose: null, currency, asOf: NOW, checkedAt: NOW });
/** Sheets' serial number for a UTC time. */
const serial = (iso: string) => Date.parse(iso) / 86_400_000 + 25569;

describe('getSheetSymbol', () => {
  it.each([
    ['XIC.TO', 'TSE:XIC'], ['XIC:TO', 'TSE:XIC'], ['TSX:XIC', 'TSE:XIC'], ['TSE:ABC.UN', 'TSE:ABC.UN'], ['ABC-UN.TO', 'TSE:ABC.UN'],
    ['NYSE:ABC-B', 'NYSE:ABC.B'], ['AMEX:ABC', 'NYSEAMERICAN:ABC'], ['vti', 'VTI'], ['BSE:ABC', 'BOM:ABC'], ['NSE:AB-CD', 'NSE:AB-CD'],
  ])('%s becomes %s', (ticker, symbol) => expect(getSheetSymbol(asset(ticker))).toBe(symbol));

  it.each(['NEOE:ABC', 'LON:ABC', 'ASX:ABC', 'AMFI:900001', '=1+1', 'NSE:=HYPERLINK("x")', 'NYSE:A"&B1', ''])('leaves %s to the other sources', (ticker) => {
    expect(getSheetSymbol(asset(ticker))).toBeNull();
  });

  it('knows Indian symbols and funds', () => {
    expect(getSheetSymbol(asset('ABC', { country: 'India', assetClass: 'Stocks' }))).toBe('NSE:ABC');
    expect(getSheetSymbol(asset('MUTF_IN:SAMP_FUND_1', { country: 'India', assetClass: 'Mutual Funds' }))).toBe('MUTF_IN:SAMP_FUND_1');
    expect(getSheetSymbol(asset('INF000000001', { country: 'India', assetClass: 'Mutual Funds' }))).toBeNull();
  });

  it('ignores rows priced by hand or by a connected account', () => {
    expect(getSheetSymbol(asset('VTI', { autoUpdate: false }))).toBeNull();
    expect(getSheetSymbol(asset('VTI', { sourceManaged: true }))).toBeNull();
  });
});

it('lists each symbol once, whoever holds it and however it is written', () => {
  expect(listSheetSymbols([asset('XIC.TO'), asset('TSE:XIC'), asset('VTI'), asset('VTI')], ['CAD', 'INR', 'USD', 'CAD']))
    .toEqual(['CURRENCY:USDCAD', 'CURRENCY:USDINR', 'TSE:XIC', 'VTI']);
});

describe('sheet rows', () => {
  it('writes only the symbol and formulas', () => {
    expect(buildSheetRow('TSE:XIC', 2)).toEqual([
      'TSE:XIC', '=GOOGLEFINANCE(A2,"price")', '=GOOGLEFINANCE(A2,"closeyest")', '=GOOGLEFINANCE(A2,"currency")', '=GOOGLEFINANCE(A2,"tradetime")',
    ]);
  });

  it('asks for currency pairs and funds without the attributes they reject', () => {
    expect(buildSheetRow('CURRENCY:USDCAD', 3)[1]).toBe('=GOOGLEFINANCE(A3)');
    expect(buildSheetRow('MUTF_IN:SAMP_FUND_1', 4).slice(1)).toEqual(['=GOOGLEFINANCE(A4)', '=GOOGLEFINANCE(A4,"closeyest")', '', '=GOOGLEFINANCE(A4,"date")']);
  });

  it('reads a settled row with the time of the trade', () => {
    expect(parseSheetRow('VTI', ['VTI', 280.5, 279, 'USD', serial('2026-12-29T21:00:00Z')], NOW)).toEqual({
      price: 280.5, previousClose: 279, currency: 'USD', asOf: Date.parse('2026-12-29T21:00:00Z'), checkedAt: NOW,
    });
  });

  it.each([
    ['loading', ['VTI', 'Loading...', '', 'USD', '']], ['#N/A', ['VTI', '#N/A', '#N/A', '#N/A', '#N/A']], ['zero', ['VTI', 0, 1, 'USD', '']],
    ['no currency yet', ['VTI', 10, 9, '#N/A', '']], ['another row', ['VXUS', 10, 9, 'USD', '']], ['an empty row', undefined],
  ])('does not use a row that shows %s', (_name, cells) => expect(parseSheetRow('VTI', cells, NOW)).toBeNull());

  it('keeps a price without a usable time or previous close, and says so', () => {
    expect(parseSheetRow('VTI', ['VTI', 10, '#N/A', 'USD', '#N/A'], NOW)).toMatchObject({ price: 10, previousClose: null, asOf: null });
  });

  it('never dates a price in the future', () => {
    expect(parseSheetRow('VTI', ['VTI', 10, 9, 'USD', serial('2026-12-30T05:00:00Z')], NOW)?.asOf).toBe(NOW);
  });
});

describe('getSheetQuoteMismatch', () => {
  it('drops a quote in the wrong currency', () => {
    expect(getSheetQuoteMismatch(asset('TSE:XIC'), quote('CAD'))).toBeNull();
    expect(getSheetQuoteMismatch(asset('TSE:XIC'), quote('USD'))).toContain('not CAD');
    expect(getSheetQuoteMismatch(asset('NSE:ABC'), quote('USD'))).toContain('not INR');
  });

  it('accepts a bare symbol only as the U.S. listing', () => {
    expect(getSheetQuoteMismatch(asset('VTI'), quote('USD'))).toBeNull();
    expect(getSheetQuoteMismatch(asset('VTI'), quote('CAD'))).toContain('not USD');
  });
});

it('uses Google\'s exchange rates for a day and then the ordinary ones', () => {
  const rates = { USD: 1, CAD: 1.4, INR: 85 };
  const quotes = { 'CURRENCY:USDCAD': { ...quote('CAD'), price: 1.37 }, VTI: quote('USD') };
  expect(mergeSheetRates(rates, quotes, NOW)).toEqual({ USD: 1, CAD: 1.37, INR: 85 });
  expect(mergeSheetRates(rates, quotes, NOW + 25 * 3_600_000)).toBe(rates);
});
