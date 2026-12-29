import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StorageAdapter } from '../storage/adapter.js';
import { createSqliteAdapter } from '../storage/sqliteAdapter.js';
import { SplitwiseApiError, SplitwiseClient } from './splitwiseClient.js';

let storage: StorageAdapter;
vi.mock('../storage/index.js', () => ({ getStorageAdapter: () => storage }));

const mockFetchExchangeRates = vi.fn();
vi.mock('../../lib/api.js', () => ({ fetchExchangeRates: () => mockFetchExchangeRates() }));

import {
  fetchAndBuildSummary,
  finalizeConnectionFromOAuth,
  getSavedSummary,
  getStatusForUid,
  markConnectionError,
  markConnectionReconnectNeeded,
  softRevokeConnection,
  synchronizeSplitwiseReceivable,
} from './splitwiseService.js';

const member = (...balance: Array<{ currency_code: string; amount: string }>) => ({ members: [{ id: 7, balance }] });

function createClient() {
  return {
    getCurrentUser: vi.fn(async () => ({ id: 7, first_name: 'Asha' })),
    getGroups: vi.fn(async () => [
      { id: 0, name: 'Non-group expenses', ...member({ currency_code: 'CAD', amount: '10' }) },
      { id: 1, name: 'Trip', ...member({ currency_code: 'USD', amount: '100' }, { currency_code: 'INR', amount: '-500' }) },
    ]),
    getExpenses: vi.fn(async () => []),
  };
}

const asClient = (client: ReturnType<typeof createClient>) => client as unknown as SplitwiseClient;

describe('Splitwise sync', () => {
  beforeEach(async () => {
    process.env.INTEGRATION_TOKEN_ENCRYPTION_KEY = 'test-key';
    storage = await createSqliteAdapter(':memory:');
    mockFetchExchangeRates.mockResolvedValue({ CAD: 1.4, INR: 90 });
    await finalizeConnectionFromOAuth({ uid: 'u1', token: { accessToken: 'secret-token' } });
  });

  it('stores the token encrypted', async () => {
    expect(JSON.stringify(await storage.getDoc('splitwise_connections', 'u1'))).not.toContain('secret-token');
  });

  it('adds up all groups, converts what is owed to the user, and asks Splitwise once', async () => {
    const client = createClient();
    const summary = await fetchAndBuildSummary('u1', {}, asClient(client));

    expect(summary.balances.net).toEqual([
      { currency: 'CAD', amount: 10 },
      { currency: 'INR', amount: -500 },
      { currency: 'USD', amount: 100 },
    ]);
    expect(summary.receivableTotal).toBeCloseTo(150);
    expect(client.getCurrentUser).toHaveBeenCalledTimes(1);
    expect(client.getGroups).toHaveBeenCalledTimes(1);
  });

  it('stays connected through a temporary failure and clears the error after the next sync', async () => {
    await markConnectionError('u1', 'Splitwise is currently unavailable.');
    expect(await getStatusForUid('u1')).toMatchObject({ status: 'connected', lastError: 'Splitwise is currently unavailable.' });

    await synchronizeSplitwiseReceivable('u1', { client: asClient(createClient()) });
    expect((await getStatusForUid('u1')).lastError).toBeUndefined();
  });

  it('keeps the saved total when exchange rates are missing', async () => {
    await synchronizeSplitwiseReceivable('u1', { client: asClient(createClient()) });
    mockFetchExchangeRates.mockResolvedValue(null);

    await expect(synchronizeSplitwiseReceivable('u1', { client: asClient(createClient()) })).rejects.toThrow('Exchange rates');
    expect((await getStatusForUid('u1')).receivableTotal).toBeCloseTo(150);
  });

  it('keeps the last balances, but not the token, when a reconnect is needed', async () => {
    await synchronizeSplitwiseReceivable('u1', { client: asClient(createClient()) });
    await markConnectionReconnectNeeded('u1', 'Expired');

    expect((await getStatusForUid('u1')).status).toBe('reconnect_needed');
    expect((await getSavedSummary('u1'))?.balances.owed).toHaveLength(2);
    expect(await storage.getDoc('splitwise_connections', 'u1')).not.toHaveProperty('encryptedToken');
  });

  it('removes token and balances on disconnect', async () => {
    await synchronizeSplitwiseReceivable('u1', { client: asClient(createClient()) });
    await softRevokeConnection('u1');

    expect(await getSavedSummary('u1')).toBeNull();
    await expect(synchronizeSplitwiseReceivable('u1', { client: asClient(createClient()) })).rejects.toThrow('not connected');
  });
});

describe('SplitwiseClient failures', () => {
  const client = new SplitwiseClient({
    clientId: 'id', clientSecret: 'secret', redirectUri: 'http://localhost/callback',
    apiBaseUrl: 'https://splitwise.test', oauthTokenUrl: 'https://splitwise.test/token', oauthAuthorizeUrl: 'https://splitwise.test/authorize',
  });

  it.each([
    ['an error inside a 200 response', async () => new Response(JSON.stringify({ errors: { base: ['Bad'] } })), 422],
    ['an unreadable response', async () => new Response('<html>'), 502],
    ['a network failure', async () => { throw new TypeError('fetch failed'); }, 503],
  ])('reports %s', async (_label, respond, status) => {
    vi.stubGlobal('fetch', vi.fn(respond));
    const failure = await client.getGroups({ accessToken: 'a' }).catch((error: unknown) => error);
    vi.unstubAllGlobals();
    expect(failure).toBeInstanceOf(SplitwiseApiError);
    expect((failure as SplitwiseApiError).status).toBe(status);
  });
});
