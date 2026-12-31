// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MAX_SAVED_BYTES, savedSize } from '../lib/sources';
import type { Asset } from './db';

const cloud = vi.hoisted(() => ({
  runTransaction: vi.fn(), onSnapshot: vi.fn(), written: [] as Array<Record<string, any>>, server: {} as Record<string, unknown>,
  integrations: vi.fn(), rates: vi.fn(),
}));
vi.mock('firebase/firestore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('firebase/firestore')>()),
  doc: () => ({}), collection: () => ({}), query: () => ({}), where: () => ({}), serverTimestamp: () => 0,
  setDoc: vi.fn(), runTransaction: cloud.runTransaction, onSnapshot: cloud.onSnapshot,
}));
vi.mock('../lib/firebase', () => ({ db: {}, auth: {} }));
const user = { uid: 'uid', email: 'asha@example.com' };
vi.mock('./AuthContext', () => ({ useAuth: () => ({ user }) }));
const accounts = { upstox: null, saveUpstoxOverride: vi.fn(), refreshUpstox: vi.fn(), reload: vi.fn() };
vi.mock('./ConnectedAccountsContext', () => ({ useConnectedAccounts: () => accounts }));
const splitwise = { status: null, summary: null, refresh: vi.fn() };
vi.mock('./SplitwiseContext', async (importOriginal) => ({ ...(await importOriginal<object>()), useSplitwise: () => splitwise }));
vi.mock('../lib/sharedIntegrationsApi', () => ({ getSharedIntegrations: cloud.integrations, refreshSharedIntegration: vi.fn(), disconnectSharedIntegration: vi.fn() }));
vi.mock('../lib/api', async (importOriginal) => ({ ...(await importOriginal<object>()), fetchExchangeRates: cloud.rates }));
vi.mock('./db', async (importOriginal) => ({ ...(await importOriginal<object>()), getSetting: async () => null, saveSetting: async () => {} }));

const { PortfolioProvider, usePortfolio } = await import('./PortfolioContext');

const row = (quantity: number): Asset => ({ id: 'real', name: 'Savings', quantity, costBasis: 5, currency: 'CAD', owner: 'Asha', country: 'Canada', assetClass: 'Other', autoUpdate: false, currentPrice: 5 });
const saved = (quantity: number) => ({
  assets: [row(quantity)], assetClasses: [], members: [{ email: user.email, role: 'owner', uid: user.uid }], memberEmails: [user.email],
  ownerEmail: user.email, ownerUid: user.uid, name: 'Family', primaryCurrency: 'CAD', secondaryCurrency: 'USD', baseCurrency: 'CAD', currencySettingsVersion: 1,
});
const days = () => cloud.written.filter((data) => 'dailyTotals' in data).map((data) => data.dailyTotals);
let hook: { unmount: () => void; result: { current: ReturnType<typeof usePortfolio> } };
const open = () => { hook = renderHook(() => usePortfolio(), { wrapper: ({ children }: { children: React.ReactNode }) => <PortfolioProvider>{children}</PortfolioProvider> }); };
/** In steps, because React shows changes only at the end of each. */
const wait = async (ms: number) => { for (let left = ms; left > 0; left -= 500) await act(async () => { await vi.advanceTimersByTimeAsync(Math.min(left, 500)); }); };

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  cloud.written.length = 0;
  cloud.server = saved(3);
  cloud.integrations.mockResolvedValue({ members: [], waitingFor: [] });
  cloud.rates.mockImplementation(async () => ({ USD: 1, CAD: 1.4, INR: 90 }));
  cloud.onSnapshot.mockImplementation((_query: unknown, next: (snapshot: unknown) => void) => { next({ docs: [{ id: 'family', data: () => saved(1) }] }); return () => {}; });
  cloud.runTransaction.mockImplementation(async (_db: unknown, run: (transaction: unknown) => Promise<unknown>) => run({
    get: async () => ({ exists: () => true, data: () => cloud.server }),
    set: (_ref: unknown, data: Record<string, unknown>) => { cloud.written.push(data); cloud.server = { ...cloud.server, ...data }; },
  }));
});
afterEach(() => { hook.unmount(); vi.useRealTimers(); });

it('saves the day once, from the holdings on the server and not the copy on this device', async () => {
  open();
  await wait(5000);
  expect(days()).toHaveLength(1);
  expect(days()[0]).toMatchObject([{ net: 15, owed: 0, currency: 'CAD', owners: [{ owner: 'Asha', net: 15 }], rates: { CAD: 1.4, INR: 90 } }]);
  hook.unmount();
  open();
  await wait(5000);
  expect(days()).toHaveLength(1);
});

it('saves nothing while connected accounts or exchange rates could not be read', async () => {
  cloud.integrations.mockRejectedValue(new Error('offline'));
  open();
  await wait(10_000);
  expect(days()).toEqual([]);
  hook.unmount();

  cloud.integrations.mockResolvedValue({ members: [], waitingFor: [] });
  cloud.rates.mockResolvedValue(null);
  open();
  await wait(10_000);
  expect(days()).toEqual([]);
});

it('does not ask again and again when the day cannot be saved', async () => {
  open();
  await wait(1);
  cloud.server = { ...saved(3), assets: [{ ...row(3), currentPrice: undefined, costBasis: NaN }] };
  cloud.rates.mockClear();
  await wait(60_000);
  expect(days()).toEqual([]);
  expect(cloud.rates).toHaveBeenCalledTimes(1);
});

it('saves nothing for the test portfolio', async () => {
  cloud.integrations.mockReturnValue(new Promise(() => {}));
  open();
  await wait(100);
  await act(async () => { await hook.result.current.tryInTestPortfolio({ changes: [], source: { platformId: 'my-spreadsheet', platformName: 'My spreadsheet', owner: '', method: 'file' } }); });
  expect(hook.result.current).toMatchObject({ isTestPortfolio: true, dailyTotals: [] });
  await wait(10_000);
  expect(days()).toEqual([]);
});

it('saves the change with the day, also over a day that an older version of Nexus saved without it', async () => {
  vi.setSystemTime(new Date('2027-01-11T17:00:00Z'));
  open();
  await wait(5000);
  const [first] = cloud.written;
  expect(first).toMatchObject({ dailyTotals: [{ net: 15 }], changeBase: { day: '2027-01-11', undone: [], update: '', groups: [{ owner: 'Asha', worth: 15 }] } });
  expect(first).not.toHaveProperty('changeMonths');
  hook.unmount();

  // The older version knows only the days. It saved one after the holdings had grown.
  cloud.server = { ...cloud.server, assets: [{ ...row(3), currentPrice: 6 }], dailyTotals: [...first.dailyTotals, { ...first.dailyTotals[0], day: '2027-01-12', net: 18 }] };
  vi.setSystemTime(new Date('2027-01-13T17:00:00Z'));
  open();
  await wait(5000);
  expect(cloud.written).toHaveLength(2);
  expect(cloud.written[1].changeMonths).toEqual([{ month: '2027-01', since: '2027-01-11', until: '2027-01-13', owners: [{ owner: 'Asha', money: [0, 0, 0], growth: [0, 0, 0], exchange: [0, 0, 0], unknown: { edited: [3, 2.15, 192.85] } }] }]);
});

it('keeps the day when there is no room for the change', async () => {
  // Room for one day and little more.
  cloud.server = { ...saved(3), name: 'n'.repeat(MAX_SAVED_BYTES - savedSize({ ...saved(3), name: '' }) - 250) };
  open();
  await wait(5000);
  expect(cloud.written).toHaveLength(1);
  expect(Object.keys(cloud.written[0]).sort()).toEqual(['dailyTotals', 'updatedAt']);
});
