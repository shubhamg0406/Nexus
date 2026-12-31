import { Readable } from 'node:stream';
import { gzipSync } from 'node:zlib';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ uid: 'owner' as string | null, connection: null as null | { status: string; connectedAt?: number } }));
vi.mock('../../auth/requireFirebaseUser', () => ({
  requireFirebaseUser: (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (!state.uid) return res.status(401).json({ error: 'Unauthorized' });
    req.user = { uid: state.uid };
    return next();
  },
}));
vi.mock('../../connections/connectionStore', () => ({ getExternalConnection: vi.fn(async (uid: string) => (uid === 'owner' ? state.connection : null)), updateExternalConnectionStatus: vi.fn() }));

import { createUpstoxRouter } from './upstoxRoutes';
import { forgetSymbols, readShares } from './upstoxSymbols';

const [BOTH, ONLY_BSE, ABSENT, BOND] = ['INE000X01011', 'INE000Y01019', 'INE000Z01016', 'INE000X07018'];
const row = (exchange: string, isin: string, symbol: string, number: string, segment = `${exchange}_EQ`) => ({ segment, name: `${symbol} LIMITED`, exchange, isin, instrument_type: 'EQ', trading_symbol: symbol, exchange_token: number });
const NSE = [row('NSE', BOTH, 'RIVER&CO', '11'), row('NSE', BOND, 'RIVERBOND', '12'), { ...row('NSE', BOTH, 'RIVER25JANFUT', '13', 'NSE_FO') }];
const BSE = [row('BSE', BOTH, 'RIVERCO', '500001'), row('BSE', ONLY_BSE, 'HILL', '500002')];
const fetchList = vi.fn(async (url: string, _init?: RequestInit) => new Response(gzipSync(JSON.stringify(url.includes('NSE') ? NSE : BSE))));
const app = express().use(express.json()).use('/upstox', createUpstoxRouter());
const ask = (isins: unknown) => request(app).post('/upstox/symbols').send({ isins });

beforeEach(() => {
  Object.assign(state, { uid: 'owner', connection: { status: 'reconnect_needed', connectedAt: 1 } });
  forgetSymbols();
  fetchList.mockClear();
  vi.stubGlobal('fetch', fetchList);
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers(); });

it('returns only the shares asked for, from NSE before BSE, and says nothing to Upstox about them', async () => {
  const { body, status } = await ask([BOTH, ONLY_BSE, ABSENT, BOND, 'nonsense', 5]);
  expect(status).toBe(200);
  expect(body).toEqual({ symbols: [{ isin: BOTH, ticker: 'NSE:RIVER&CO', name: 'RIVER&CO LIMITED' }, { isin: ONLY_BSE, ticker: 'BOM:500002', name: 'HILL LIMITED' }] });
  expect(fetchList.mock.calls.every(([url, init]) => /instruments\/exchange\/(NSE|BSE)\.json\.gz$/.test(url) && !JSON.stringify(init).includes('INE'))).toBe(true);
});

it('keeps the lists for a day at most', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  await Promise.all([ask([BOTH]), ask([ONLY_BSE])]);
  await ask([BOTH]);
  expect(fetchList).toHaveBeenCalledTimes(2);
  vi.setSystemTime(Date.now() + 25 * 3_600_000);
  await ask([BOTH]);
  expect(fetchList).toHaveBeenCalledTimes(4);
});

it.each([
  ['nobody signed in', () => { state.uid = null; }, 401],
  ['a member without their own Upstox', () => { state.uid = 'partner'; }, 403],
  ['a login that never succeeded', () => { state.connection = { status: 'error' }; }, 403],
  ['a disconnected Upstox', () => { state.connection = { status: 'disconnected', connectedAt: 1 }; }, 403],
  ['the switch', () => { vi.stubEnv('INDIAN_SYMBOL_LIST', 'off'); }, 403],
])('reads no list for %s', async (_who, prepare, status) => {
  prepare();
  expect((await ask([BOTH])).status).toBe(status);
  expect(fetchList).not.toHaveBeenCalled();
});

it('refuses a request for everything, and says when the list does not answer', async () => {
  expect((await ask(undefined)).status).toBe(400);
  expect((await ask(Array.from({ length: 301 }, (_, index) => `INE${String(index).padStart(4, '0')}01011`))).status).toBe(400);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  fetchList.mockResolvedValueOnce(new Response('', { status: 503 }));
  const { status, body } = await ask([BOTH]);
  expect(status).toBe(502);
  expect(body.error).toContain('type them');
  expect((await ask([BOTH])).status).toBe(200);
});

it('reads a list that arrives in small pieces', async () => {
  const packed = gzipSync(JSON.stringify(Array.from({ length: 500 }, (_, index) => row('BSE', ONLY_BSE, 'HILL', String(500000 + index)))));
  const pieces = Array.from({ length: Math.ceil(packed.length / 7) }, (_, index) => packed.subarray(index * 7, index * 7 + 7));
  expect(await readShares(Readable.from(pieces), 'BSE')).toHaveLength(500);
});
