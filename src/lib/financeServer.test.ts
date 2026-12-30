import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchAutoMatchedPrice, matchAmfiScheme, parseAmfiNavText } from './financeServer';

describe('financeServer refresh policy', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.MASSIVE_API_KEY;
    delete process.env.ALPHA_VANTAGE_API_KEY;
    delete process.env.UPSTOX_CLIENT_ID;
    delete process.env.UPSTOX_CLIENT_SECRET;
    delete process.env.UPSTOX_ACCESS_TOKEN;
  });

  it('caches U.S. close prices for the rest of the day', async () => {
    process.env.MASSIVE_API_KEY = 'massive-test-key';
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        results: [
          { c: 209.5 },
          { c: 212.75 },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const first = await fetchAutoMatchedPrice({
      ticker: 'NASDAQ:AAPL',
      assetClass: 'Stocks',
      country: 'United States',
      name: 'Apple',
    });
    const second = await fetchAutoMatchedPrice({
      ticker: 'NASDAQ:AAPL',
      assetClass: 'Stocks',
      country: 'United States',
      name: 'Apple',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(first.provider).toBe('massive');
    expect(second.provider).toBe('massive');
    expect(second.price).toBe(212.75);
  });

  it('caches Canada close prices for the rest of the day', async () => {
    process.env.ALPHA_VANTAGE_API_KEY = 'alpha-test-key';
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        'Time Series (Daily)': {
          '2026-04-02': { '4. close': '34.40' },
          '2026-04-01': { '4. close': '34.05' },
        },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const first = await fetchAutoMatchedPrice({
      ticker: 'TSE:XEQT',
      assetClass: 'Stocks',
      country: 'Canada',
      name: 'XEQT',
    });
    const second = await fetchAutoMatchedPrice({
      ticker: 'TSE:XEQT',
      assetClass: 'Stocks',
      country: 'Canada',
      name: 'XEQT',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(first.provider).toBe('alphavantage');
    expect(second.provider).toBe('alphavantage');
    expect(second.price).toBe(34.4);
  });

  it('does not daily-cache Upstox-backed India stock prices', async () => {
    process.env.UPSTOX_CLIENT_ID = 'upstox-client';
    process.env.UPSTOX_CLIENT_SECRET = 'upstox-secret';
    process.env.UPSTOX_ACCESS_TOKEN = 'upstox-token';

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          data: [
            {
              exchange: 'NSE',
              segment: 'NSE_EQ',
              instrument_type: 'EQ',
              instrument_key: 'NSE_EQ|INE002A01018',
              trading_symbol: 'RELIANCE',
            },
          ],
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            'NSE_EQ|INE002A01018': {
              last_price: 2450.1,
              ohlc: {
                close: 2430.5,
              },
            },
          },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          data: [
            {
              exchange: 'NSE',
              segment: 'NSE_EQ',
              instrument_type: 'EQ',
              instrument_key: 'NSE_EQ|INE002A01018',
              trading_symbol: 'RELIANCE',
            },
          ],
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            'NSE_EQ|INE002A01018': {
              last_price: 2451.2,
              ohlc: {
                close: 2430.5,
              },
            },
          },
        }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const first = await fetchAutoMatchedPrice({
      ticker: 'NSE:RELIANCE',
      assetClass: 'Stocks',
      country: 'India',
      name: 'Reliance Industries',
    });
    const second = await fetchAutoMatchedPrice({
      ticker: 'NSE:RELIANCE',
      assetClass: 'Stocks',
      country: 'India',
      name: 'Reliance Industries',
    });

    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(first.provider).toBe('upstox');
    expect(second.provider).toBe('upstox');
    expect(second.price).toBe(2451.2);
  });

  it('routes OP-style India mutual fund tickers to AMFI instead of Yahoo', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      text: async () => [
        '122639;INF879O01027;-;Parag Parikh Flexi Cap Fund - Direct Plan - Growth;86.3439;01-Apr-2026',
      ].join('\n'),
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await fetchAutoMatchedPrice({
      ticker: 'OP0000YWL1.BO',
      assetClass: 'Funds',
      country: 'India',
      name: 'Parag Parikh Flexi Cap Fund - Direct Plan Growth',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('portal.amfiindia.com');
    expect(result.provider).toBe('amfi');
    expect(result.price).toBe(86.3439);
  });

  it('reads the current AMFI file layout with separate plan and option columns', async () => {
    const entries = parseAmfiNavText([
      'Scheme Code;ISIN Div Payout/ ISIN Growth;ISIN Div Reinvestment;Scheme Name;Plan;Option;Net Asset Value;Date',
      ' ',
      "Open Ended Schemes(Children's Fund)",
      "135762;INF846K01WO1;-;Axis Children's Fund;Direct Plan;Growth Option;31.3614;29-Dec-2026",
      '100001;INF000000001;-;Suspended Fund;Direct Plan;Growth Option;N.A.;29-Dec-2026',
    ].join('\r\n'));

    expect(entries).toEqual([{
      schemeCode: '135762',
      isinGrowth: 'INF846K01WO1',
      isinDividend: '-',
      schemeName: "Axis Children's Fund - Direct Plan - Growth Option",
      nav: 31.3614,
      date: '29-Dec-2026',
    }]);
  });

  it('does not price a fund from a scheme that only shares a few words', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    const result = await fetchAutoMatchedPrice({
      ticker: 'UNKNOWN', assetClass: 'Mutual Funds', country: 'India', name: 'Parag Parikh Conservative Hybrid Arbitrage',
    });
    expect(result.price).toBeNull();
  });

  describe('without provider keys', () => {
    const chart = (price: number, currency: string, previous = price - 1) => ({
      ok: true,
      status: 200,
      json: async () => ({ chart: { result: [{ meta: { regularMarketPrice: price, chartPreviousClose: previous, currency } }] } }),
    });
    const notFound = { ok: false, status: 404, json: async () => ({ chart: { result: null } }) };

    it.each([
      ['NYSE:KO', 'United States', 'Stocks', 'KO', 'USD'],
      ['BRK.B', 'United States', 'Stocks', 'BRK-B', 'USD'],
      ['TSE:BIP.UN', 'Canada', 'Stocks', 'BIP-UN.TO', 'CAD'],
      ['VCN:TO', 'Canada', 'ETF', 'VCN.TO', 'CAD'],
      ['INFY', 'India', 'Stocks', 'INFY.NS', 'INR'],
    ])('prices %s through Yahoo', async (ticker, country, assetClass, yahooTicker, currency) => {
      const fetchMock = vi.fn().mockResolvedValue(chart(100, currency));
      vi.stubGlobal('fetch', fetchMock);

      const result = await fetchAutoMatchedPrice({ ticker, country, assetClass });

      expect(result).toMatchObject({ price: 100, previousClose: 99, currency, provider: 'yahoo', normalizedTicker: yahooTicker });
      expect(String(fetchMock.mock.calls[0][0])).toContain(`/v8/finance/chart/${yahooTicker}?`);
    });

    it('tries Toronto for a bare symbol held in Canada only when no U.S. listing exists', async () => {
      const fetchMock = vi.fn().mockResolvedValueOnce(notFound).mockResolvedValueOnce(chart(44.79, 'CAD'));
      vi.stubGlobal('fetch', fetchMock);
      const result = await fetchAutoMatchedPrice({ ticker: 'XGRO', country: 'Canada', assetClass: 'ETF' });
      expect(result).toMatchObject({ price: 44.79, currency: 'CAD', normalizedTicker: 'XGRO.TO' });
    });

    it('passes on the time of the quote, not of the request', async () => {
      const time = Date.parse('2026-12-24T18:00:00Z');
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
        ok: true, status: 200,
        json: async () => ({ chart: { result: [{ meta: { regularMarketPrice: 10, currency: 'USD', regularMarketTime: time / 1000 } }] } }),
      }));
      expect(await fetchAutoMatchedPrice({ ticker: 'NYSE:TIMED' })).toMatchObject({ price: 10, asOf: time });
    });

    it.each([
      ['every listing is unknown', [404, 404], 'not_found'],
      ['one listing could not be asked', [503, 503, 404], 'temporary'],
    ])('blames the ticker only when %s', async (_case, statuses, issue) => {
      const fetchMock = vi.fn();
      for (const status of statuses) fetchMock.mockResolvedValueOnce({ ok: false, status, json: async () => null });
      vi.stubGlobal('fetch', fetchMock);
      expect(await fetchAutoMatchedPrice({ ticker: 'NOWHERE', country: 'Canada', assetClass: 'ETF' })).toMatchObject({ price: null, issue });
    });

    it('reports London pence quotes in pounds', async () => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(chart(12595, 'GBp', 12705)));
      const result = await fetchAutoMatchedPrice({ ticker: 'LON:AZN', country: 'United Kingdom', assetClass: 'Stocks' });
      expect(result).toMatchObject({ price: 125.95, previousClose: 127.05, currency: 'GBP' });
    });
  });

  it('dates an AMFI price by its NAV day', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true, status: 200,
      text: async () => 'Scheme Code;A;B;Scheme Name;Plan;Option;Net Asset Value;Date\n900001;-;-;Sample Fund;Direct Plan;Growth;50;28-Dec-2026',
    }));
    vi.resetModules(); // The NAV file is cached per module.
    const fresh = await import('./financeServer');
    const result = await fresh.fetchAutoMatchedPrice({ ticker: 'AMFI:900001', name: 'Sample Fund', country: 'India', assetClass: 'Mutual Funds' });
    expect(result.price).toBe(50);
    expect(new Date(result.asOf!).toISOString()).toBe('2026-12-28T18:00:00.000Z');
  });

  describe('exchange safety', () => {
    const quote = (price: number, currency: string) => ({
      ok: true,
      status: 200,
      json: async () => ({ chart: { result: [{ meta: { regularMarketPrice: price, currency } }] } }),
    });

    it.each([
      ['NEOE:QQAA', 'QQAA.NE'],
      ['CNSX:QQAB', 'QQAB.CN'],
    ])('asks only for the Canadian listing of %s', async (ticker, yahooTicker) => {
      const fetchMock = vi.fn().mockResolvedValue(quote(10, 'CAD'));
      vi.stubGlobal('fetch', fetchMock);
      const result = await fetchAutoMatchedPrice({ ticker, country: 'Canada', assetClass: 'ETF' });
      expect(result).toMatchObject({ price: 10, currency: 'CAD', normalizedTicker: yahooTicker });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(String(fetchMock.mock.calls[0][0])).toContain(`/chart/${yahooTicker}?`);
    });

    it('returns no price when the Canadian listing is missing, without trying the U.S. symbol', async () => {
      const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 404, json: async () => null });
      vi.stubGlobal('fetch', fetchMock);
      const result = await fetchAutoMatchedPrice({ ticker: 'NEOE:QQAC', country: 'Canada', assetClass: 'ETF' });
      expect(result.price).toBeNull();
      expect(fetchMock.mock.calls.every(([url]) => String(url).includes('/QQAC.NE?'))).toBe(true);
    });

    it('makes no request for an unsupported exchange', async () => {
      process.env.MASSIVE_API_KEY = 'massive-test-key';
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      const result = await fetchAutoMatchedPrice({ ticker: 'ASX:QQAD', country: 'Canada', assetClass: 'Stocks' });
      expect(result.price).toBeNull();
      expect(result.error).toContain('no price source');
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it.each([
      ['NEOE:QQAE', 'Canada', 'USD'],
      ['BOM:QQAF', 'India', 'USD'],
      ['QQAG', 'India', 'USD'],
    ])('rejects a quote for %s held in %s when it is in %s', async (ticker, country, currency) => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(quote(37, currency)));
      const result = await fetchAutoMatchedPrice({ ticker, country, assetClass: 'ETF' });
      expect(result.price).toBeNull();
      expect(result.error).toContain(`in ${currency}`);
    });
  });

  describe('fund matching', () => {
    const entries = parseAmfiNavText([
      'Scheme Code;ISIN Div Payout/ ISIN Growth;ISIN Div Reinvestment;Scheme Name;Plan;Option;Net Asset Value;Date',
      '900001;INF000A00001;-;Sample House Flexi Cap Fund;Direct Plan;Growth;50;28-Dec-2026',
      '900002;INF000A00002;-;Sample House Flexi Cap Fund;Regular Plan;Growth;45;28-Dec-2026',
      '900003;-;INF000A00003;Sample House Flexi Cap Fund;Direct Plan;Monthly IDCW;20;28-Dec-2026',
      '900004;INF000A00004;-;Sample House Growth Fund;Direct Plan;Growth Option;70;28-Dec-2026',
      '900005;INF000A00005;-;Sample House Growth Fund;Direct Plan;IDCW Option;30;28-Dec-2026',
      '900006;INF000A00006;-;Closed House Bond Fund;Direct Plan;Growth;12;01-Jan-2020',
    ].join('\n'));
    const match = (ticker: string, name = '') => matchAmfiScheme(entries, { ticker, name });

    it.each([
      ['AMFI:900002', '', '900002'],
      ['900001', 'Any name', '900001'],
      ['INF000A00003', '', '900003'],
      ['MUTF_IN:SAMP_HOUS_FLEX_1ABCDE', 'Sample House Flexi Cap Fund Direct Growth', '900001'],
      ['MUTF_IN:SAMP_HOUS_FLEX_1ABCDE', 'Sample House Flexi Cap Fund - Regular Plan - Growth Option', '900002'],
      ['MUTF_IN:X_1', 'Sample House Flexi Cap Direct Plan Monthly Dividend', '900003'],
      ['MUTF_IN:X_1', 'Sample House Growth Fund Direct Growth', '900004'],
    ])('matches %s with name "%s" to %s', (ticker, name, code) => {
      expect(match(ticker, name).scheme?.schemeCode).toBe(code);
    });

    it.each([
      ['the plan is missing', 'Sample House Flexi Cap Fund Growth'],
      ['the option is missing', 'Sample House Flexi Cap Fund Direct'],
      ['the option may be part of the name', 'Sample House Growth Fund Direct Plan'],
      ['the name is shortened', 'Sample Flexi Cap Direct Growth'],
    ])('asks for confirmation when %s', (_reason, name) => {
      const result = match('MUTF_IN:X_1', name);
      expect(result.scheme).toBeUndefined();
      expect(result.candidates.length).toBeGreaterThan(1);
    });

    it('suggests funds from a Google code alone but never picks one', () => {
      const result = match('MUTF_IN:SAMP_HOUS_FLEX_1ABCDE');
      expect(result.scheme).toBeUndefined();
      expect(result.candidates.slice(0, 3).map((fund) => fund.schemeCode).sort()).toEqual(['900001', '900002', '900003']);
    });

    it('does not guess from the name when a confirmed scheme code is unknown', () => {
      expect(match('AMFI:999999', 'Sample House Flexi Cap Fund Direct Growth')).toEqual({ candidates: [] });
    });

    it('does not use the last NAV of a closed scheme', () => {
      expect(match('AMFI:900006').scheme).toBeUndefined();
      expect(match('AMFI:900006').outdated?.date).toBe('01-Jan-2020');
      expect(match('X', 'Closed House Bond Fund Direct Growth')).toEqual({ candidates: [] });
    });
  });

  it('falls back to Yahoo when a configured provider fails', async () => {
    process.env.MASSIVE_API_KEY = 'massive-test-key';
    const fetchMock = vi.fn().mockImplementation(async (url: string | URL) => (
      String(url).includes('massive.com')
        ? { ok: false, status: 500, json: async () => ({ error: 'down' }) }
        : { ok: true, status: 200, json: async () => ({ chart: { result: [{ meta: { regularMarketPrice: 50, currency: 'USD' } }] } }) }
    ));
    vi.stubGlobal('fetch', fetchMock);
    const result = await fetchAutoMatchedPrice({ ticker: 'NYSE:PFE', country: 'United States', assetClass: 'Stocks' });
    expect(result).toMatchObject({ price: 50, provider: 'yahoo' });
  });

  it('stops calling Yahoo for a while after a 429', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 429, json: async () => null });
    vi.stubGlobal('fetch', fetchMock);
    const first = await fetchAutoMatchedPrice({ ticker: 'NYSE:T', country: 'United States', assetClass: 'Stocks' });
    const second = await fetchAutoMatchedPrice({ ticker: 'NYSE:VZ', country: 'United States', assetClass: 'Stocks' });
    expect(first.price).toBeNull();
    expect(second.error).toContain('rate-limiting');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
