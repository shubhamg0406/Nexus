import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getExternalConnection, upsertExternalConnection } from '../../connections/connectionStore.js';
import { encryptJson } from '../../security/encryption.js';
import type { StorageAdapter } from '../../storage/adapter.js';
import { createSqliteAdapter } from '../../storage/sqliteAdapter.js';
import { UpstoxApiError, UpstoxClient } from './upstoxClient.js';

let storage: StorageAdapter;
vi.mock('../../storage/index.js', () => ({ getStorageAdapter: () => storage }));

import {
  buildLoginRedirect,
  buildUpstoxAuthorizeUrl,
  createSignedState,
  disconnectUpstox,
  getUpstoxSessionEnd,
  getUpstoxStatus,
  listUpstoxHoldingsWithOverrides,
  refreshFromLogin,
  refuseRefreshWithoutLogin,
  verifySignedState,
} from './upstoxService.js';

const down = () => new UpstoxApiError('Upstox is down', 503);
const spyOnApi = () => ({
  exchange: vi.spyOn(UpstoxClient.prototype, 'exchangeCodeForToken'),
  profile: vi.spyOn(UpstoxClient.prototype, 'getProfile'),
  holdings: vi.spyOn(UpstoxClient.prototype, 'getHoldings'),
  positions: vi.spyOn(UpstoxClient.prototype, 'getPositions'),
  logout: vi.spyOn(UpstoxClient.prototype, 'logout'),
});
let api: ReturnType<typeof spyOnApi>;
const refresh = () => refreshFromLogin({ uid: 'u1', code: 'code' });
const getStatus = async (): Promise<{ status: string; lastError?: string }> => getUpstoxStatus('u1');
const names = async () => (await listUpstoxHoldingsWithOverrides('u1')).map((holding) => holding.ticker);
/** A connection as versions before this one saved it, with its key. */
const storeOldKey = (connectedAt = Date.now()) => upsertExternalConnection({
  uid: 'u1', provider: 'upstox', status: 'connected', displayName: 'Upstox', connectedAt, lastSuccessfulSyncAt: 1,
  tokenBlob: encryptJson({ accessToken: 'old-key' }),
});

beforeEach(async () => {
  process.env.CONNECTED_ACCOUNTS_STATE_SECRET = 'state-secret';
  process.env.CONNECTED_ACCOUNTS_ENCRYPTION_KEY = 'encryption-secret';
  process.env.UPSTOX_CLIENT_ID = 'client';
  process.env.UPSTOX_REDIRECT_URI = 'http://localhost:6868/callback';
  storage = await createSqliteAdapter(':memory:');
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('No network in tests')));
  api = spyOnApi();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  api.exchange.mockResolvedValue({ access_token: 'new-key' });
  api.profile.mockResolvedValue({ user_id: 'x1', user_name: 'Asha' });
  api.holdings.mockResolvedValue([{ isin: 'INE000000001', trading_symbol: 'EXAMPLE', quantity: 2, average_price: 10, last_price: 12 }]);
  api.positions.mockResolvedValue([]);
  api.logout.mockResolvedValue(undefined);
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await storage.close?.();
});

describe('sign-in state', () => {
  it('is signed, and remembers the screen it was started on', () => {
    const state = createSignedState({ uid: 'u1', nonce: 'n1', from: 'sources' });
    expect(verifySignedState(state)).toMatchObject({ uid: 'u1', nonce: 'n1', from: 'sources' });
    expect(() => verifySignedState(`${state}x`)).toThrow('State signature mismatch');
    expect(buildLoginRedirect({ upstox: 'success' }, 'sources')).toContain('?view=sources&upstox=success');
    expect(buildLoginRedirect({ upstox: 'success' })).toContain('?view=settings&section=integrations&upstox=success');
  });

  it('knows that a session ends at the next 3:30 AM in India', () => {
    const at = (iso: string) => getUpstoxSessionEnd(Date.parse(iso));
    expect(at('2026-12-29T20:00:00+05:30')).toBe(Date.parse('2026-12-30T03:30:00+05:30'));
    expect(at('2026-12-30T02:30:00+05:30')).toBe(Date.parse('2026-12-30T03:30:00+05:30'));
    expect(at('2026-12-30T03:30:00+05:30')).toBe(Date.parse('2026-12-31T03:30:00+05:30'));
  });
});

describe('a refresh', () => {
  it('reads the holdings, signs out and never stores the key', async () => {
    const write = vi.spyOn(storage, 'setDoc');
    await refresh();

    expect(api.logout.mock.calls).toEqual([['new-key']]);
    expect(api.logout.mock.invocationCallOrder[0]).toBeGreaterThan(api.holdings.mock.invocationCallOrder[0]);
    expect(write).toHaveBeenCalled();
    expect(JSON.stringify(write.mock.calls)).not.toMatch(/new-key|tokenBlob/);
    expect(await names()).toEqual(['EXAMPLE']);
    const status = await getStatus();
    expect(status).toMatchObject({ status: 'connected', displayName: 'Asha' });
    expect(status.lastError).toBeUndefined();
  });

  it('removes holdings that are gone', async () => {
    await refresh();
    api.holdings.mockResolvedValue([{ isin: 'INE000000002', trading_symbol: 'OTHER', quantity: 1 }]);
    await refresh();
    expect(await names()).toEqual(['OTHER']);
  });

  it.each(['profile', 'holdings'] as const)('signs out when reading the %s fails, and keeps the last holdings', async (step) => {
    await refresh();
    api.logout.mockClear();
    api[step].mockRejectedValue(down());
    await expect(refresh()).rejects.toThrow('Upstox is down');
    expect(api.logout.mock.calls).toEqual([['new-key']]);
    expect(await names()).toEqual(['EXAMPLE']);
    expect((await getUpstoxStatus('u1')).status).toBe('connected');
    expect(await getExternalConnection('u1', 'upstox')).not.toHaveProperty('accessEndsAt');
  });

  it('signs out even when nothing can be saved', async () => {
    vi.spyOn(storage, 'setDoc').mockRejectedValue(new Error('Storage is down'));
    await expect(refresh()).rejects.toThrow('Storage is down');
    expect(api.logout).toHaveBeenCalledWith('new-key');
  });

  it('tries a failed sign-out again', async () => {
    api.logout.mockRejectedValueOnce(down());
    await refresh();
    expect(api.logout).toHaveBeenCalledTimes(2);
    expect((await getStatus()).lastError).toBeUndefined();
  });

  it('says so when it could not sign out, until Upstox ends the session or a later sign-out works', async () => {
    api.logout.mockRejectedValue(down());
    await refresh();
    expect(api.logout).toHaveBeenCalledTimes(3);
    expect(await getUpstoxStatus('u1')).toMatchObject({ status: 'connected', lastError: expect.stringContaining('could not sign out') });

    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 25 * 60 * 60 * 1000);
    expect((await getStatus()).lastError).toBeUndefined();
    vi.mocked(Date.now).mockRestore();

    api.logout.mockResolvedValue(undefined);
    await refresh();
    expect((await getStatus()).lastError).toBeUndefined();
  });

  it('counts a session that Upstox has already ended as signed out', async () => {
    api.logout.mockRejectedValue(new UpstoxApiError('Invalid token', 401));
    await refresh();
    expect(api.logout).toHaveBeenCalledTimes(1);
    expect((await getStatus()).lastError).toBeUndefined();
  });
});

describe('a key stored by an earlier version', () => {
  it.each([
    ['a refresh', () => refuseRefreshWithoutLogin('u1').catch((error) => expect(error).toMatchObject({ status: 409 }))],
    ['a sign-in', () => buildUpstoxAuthorizeUrl('u1')],
    ['a disconnect', () => disconnectUpstox('u1')],
  ])('is signed out and deleted by %s', async (_name, act) => {
    await storeOldKey();
    await act();
    expect(api.logout.mock.calls).toEqual([['old-key']]);
    expect(await getExternalConnection('u1', 'upstox')).not.toHaveProperty('tokenBlob');
  });

  it('is deleted without calling Upstox once its session is over', async () => {
    await storeOldKey(Date.now() - 25 * 60 * 60 * 1000);
    await buildUpstoxAuthorizeUrl('u1');
    expect(api.logout).not.toHaveBeenCalled();
    expect(await getExternalConnection('u1', 'upstox')).not.toHaveProperty('tokenBlob');
  });

  it('is deleted and reported when Upstox does not answer the sign-out', async () => {
    api.logout.mockRejectedValue(down());
    await storeOldKey();
    await disconnectUpstox('u1');
    expect(await getExternalConnection('u1', 'upstox')).not.toHaveProperty('tokenBlob');
    expect(await getUpstoxStatus('u1')).toMatchObject({ status: 'disconnected', lastError: expect.stringContaining('could not sign out') });
  });
});

it('does not ask to reconnect just because an earlier version saw the session end', async () => {
  await upsertExternalConnection({
    uid: 'u1', provider: 'upstox', status: 'reconnect_needed', displayName: 'Upstox', connectedAt: 1, lastSuccessfulSyncAt: 1, lastError: 'Reconnect',
  });
  const status = await getStatus();
  expect(status.status).toBe('connected');
  expect(status.lastError).toBeUndefined();
});

it('hides the old holdings after a disconnect, also if the next sign-in fails', async () => {
  await refresh();
  await disconnectUpstox('u1');
  expect(await names()).toEqual([]);
  expect((await getUpstoxStatus('u1')).status).toBe('disconnected');
  api.profile.mockRejectedValue(down());
  await expect(refresh()).rejects.toThrow();
  expect((await getUpstoxStatus('u1')).status).toBe('error');
});
