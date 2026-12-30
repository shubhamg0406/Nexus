// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SHEET_BATCH_ROWS, forgetGoogleToken, hasGoogleToken, openPriceSheet, readPriceSheet, requestGoogleToken,
} from './priceSheetClient';
import type { SheetQuotes } from './priceSheet';

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });

/** A stand-in for Google: remembers what was written and answers with `price(symbol, writes)`. */
function fakeSheet(price: (symbol: string, writes: number) => unknown) {
  const state = { rows: [] as string[][], writes: 0, clears: 0, requests: [] as Array<{ url: string; method: string; body?: any }> };
  const fetchMock = vi.fn(async (url: string, init: any) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    state.requests.push({ url, method: init.method, body });
    if (url.includes('/drive/v3/files/')) return json({ trashed: false });
    if (url.endsWith(':clear')) { state.clears += 1; state.rows = []; return json({}); }
    if (init.method === 'PUT') { state.writes += 1; state.rows = body.values.slice(1); return json({}); }
    return json({ values: state.rows.map(([symbol]) => [symbol, price(symbol, state.writes), 1, 'USD', 46_000]) });
  });
  vi.stubGlobal('fetch', fetchMock);
  return state;
}

async function read(symbols: string[]) {
  const quotes: SheetQuotes = {};
  const result = readPriceSheet('token', 'file', symbols, (received) => Object.assign(quotes, received)).then(() => null, (error) => error);
  await vi.runAllTimersAsync();
  return { quotes, error: await result };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  forgetGoogleToken();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (window as any).google;
});

describe('readPriceSheet', () => {
  it('writes in small batches and never holds more than one at a time', async () => {
    const sheet = fakeSheet(() => 10);
    const symbols = Array.from({ length: 100 }, (_, index) => `NYSE:S${index}`);
    const { quotes } = await read(symbols);
    expect(Object.keys(quotes)).toHaveLength(100);
    const writes = sheet.requests.filter(({ method }) => method === 'PUT');
    expect(writes.map(({ body }) => body.values.length - 1)).toEqual([SHEET_BATCH_ROWS, SHEET_BATCH_ROWS, 20]);
    expect(sheet.clears).toBe(3);
    expect(writes.every(({ url }) => url.includes('valueInputOption=USER_ENTERED'))).toBe(true);
  });

  it('writes a stuck #N/A again and keeps the rows that already settled', async () => {
    const sheet = fakeSheet((symbol, writes) => (symbol === 'NYSE:SLOW' && writes < 2 ? '#N/A' : 10));
    const { quotes } = await read(['NYSE:FAST', 'NYSE:SLOW']);
    expect(Object.keys(quotes).sort()).toEqual(['NYSE:FAST', 'NYSE:SLOW']);
    expect(sheet.writes).toBe(2);
    expect(sheet.rows.map(([symbol]) => symbol)).toEqual(['NYSE:SLOW']);
  });

  it('gives up on a symbol Google does not know, without failing the others', async () => {
    fakeSheet((symbol) => (symbol === 'NYSE:NONE' ? '#N/A' : 10));
    const { quotes, error } = await read(['NYSE:OK', 'NYSE:NONE']);
    expect(Object.keys(quotes)).toEqual(['NYSE:OK']);
    expect(error).toBeNull();
  });

  it('keeps what was read before the session ended', async () => {
    const sheet = fakeSheet(() => 10);
    const working = globalThis.fetch as any;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: any) => (sheet.clears === 1 && url.endsWith(':clear') ? json({}, 401) : working(url, init))));
    const { quotes, error } = await read(Array.from({ length: SHEET_BATCH_ROWS + 1 }, (_, index) => `NYSE:S${index}`));
    expect(Object.keys(quotes)).toHaveLength(SHEET_BATCH_ROWS);
    expect(error).toMatchObject({ problem: 'signin' });
  });

  it('waits and retries when Google says it is too fast', async () => {
    fakeSheet(() => 10);
    const working = globalThis.fetch as any;
    let refused = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: any) => {
      if (init.method === 'PUT' && refused < 2) { refused += 1; return json({}, 429); }
      return working(url, init);
    }));
    const { quotes, error } = await read(['NYSE:OK']);
    expect(quotes['NYSE:OK'].price).toBe(10);
    expect(error).toBeNull();
  });

  it.each([[404, 'missing'], [403, 'blocked'], [400, 'unavailable']])('reports %i as %s', async (status, problem) => {
    vi.stubGlobal('fetch', vi.fn(async () => json({}, status)));
    expect((await read(['VTI'])).error).toMatchObject({ problem });
  });

  it('does not write to a sheet in the trash', async () => {
    const fetchMock = vi.fn(async () => json({ trashed: true }));
    vi.stubGlobal('fetch', fetchMock);
    expect((await read(['VTI'])).error).toMatchObject({ problem: 'missing' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('openPriceSheet', () => {
  it('reuses the sheet Nexus made before', async () => {
    const fetchMock = vi.fn(async (_url: string) => json({ files: [{ id: 'existing' }] }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await openPriceSheet('token')).toBe('existing');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(decodeURIComponent(fetchMock.mock.calls[0][0]).replace(/\+/g, ' ')).toContain("key='nexus' and value='prices'");
  });

  it('creates a private "Nexus Prices" sheet and changes no sharing', async () => {
    const calls: Array<[string, any]> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: any) => {
      calls.push([url, init.body && JSON.parse(init.body)]);
      return json(url.includes('?q=') ? { files: [] } : { id: 'new' });
    }));
    expect(await openPriceSheet('token')).toBe('new');
    expect(calls[1][1]).toEqual({ name: 'Nexus Prices', mimeType: 'application/vnd.google-apps.spreadsheet', appProperties: { nexus: 'prices' } });
    expect(calls.some(([url]) => url.includes('permissions'))).toBe(false);
  });
});

describe('requestGoogleToken', () => {
  const stubGoogle = (response: unknown) => {
    const init = vi.fn((config: any) => ({ requestAccessToken: () => (response ? config.callback(response) : config.error_callback({ type: 'popup_closed' })) }));
    (window as any).google = { accounts: { oauth2: { initTokenClient: init } } };
    return init;
  };

  it('asks for the narrow file permission only and keeps the token in memory until it ends', async () => {
    const init = stubGoogle({ access_token: 'abc', scope: SCOPE, expires_in: 3600 });
    expect(await requestGoogleToken()).toBe('abc');
    await requestGoogleToken();
    expect(init).toHaveBeenCalledTimes(1);
    expect(init.mock.calls[0][0].scope).toBe(SCOPE);
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain('abc');
    vi.advanceTimersByTime(3_600_000);
    expect(hasGoogleToken()).toBe(false);
  });

  it('explains a closed window and a refused permission', async () => {
    stubGoogle(null);
    await expect(requestGoogleToken()).rejects.toMatchObject({ problem: 'signin' });
    stubGoogle({ access_token: 'abc', scope: 'openid', expires_in: 3600 });
    await expect(requestGoogleToken()).rejects.toMatchObject({ problem: 'blocked' });
    expect(hasGoogleToken()).toBe(false);
  });
});
