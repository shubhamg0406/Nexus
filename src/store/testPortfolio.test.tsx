// @vitest-environment happy-dom
import { act, renderHook, waitFor } from '@testing-library/react';
import React from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Asset } from './db';

const cloud = vi.hoisted(() => ({ setDoc: vi.fn(), runTransaction: vi.fn(), onSnapshot: vi.fn(), settings: new Map<string, unknown>() }));
vi.mock('firebase/firestore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('firebase/firestore')>()),
  doc: () => ({}), collection: () => ({}), query: () => ({}), where: () => ({}), serverTimestamp: () => 0,
  getDoc: async () => ({ exists: () => true, data: () => ({}) }),
  setDoc: cloud.setDoc, runTransaction: cloud.runTransaction, onSnapshot: cloud.onSnapshot,
}));
vi.mock('../lib/firebase', () => ({ db: {}, auth: {} }));
const user = { uid: 'uid', email: 'asha@example.com' };
vi.mock('./AuthContext', () => ({ useAuth: () => ({ user }) }));
vi.mock('./ConnectedAccountsContext', () => ({ useConnectedAccounts: () => ({ upstox: null, saveUpstoxOverride: vi.fn(), refreshUpstox: vi.fn(), reload: vi.fn() }) }));
vi.mock('./SplitwiseContext', async (importOriginal) => ({ ...(await importOriginal<object>()), useSplitwise: () => ({ status: null, summary: null, refresh: vi.fn() }) }));
vi.mock('../lib/sharedIntegrationsApi', () => ({ getSharedIntegrations: async () => ({ members: [], waitingFor: [] }), refreshSharedIntegration: vi.fn(), disconnectSharedIntegration: vi.fn() }));
vi.mock('./db', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getSetting: async (key: string) => cloud.settings.get(key) ?? null,
  saveSetting: async (key: string, value: unknown) => { cloud.settings.set(key, value); },
}));

const { PortfolioProvider, usePortfolio } = await import('./PortfolioContext');

const row = (id: string): Asset => ({ id, name: id, quantity: 1, costBasis: 5, currency: 'CAD', owner: 'Asha', country: 'Canada', assetClass: 'Other', autoUpdate: false, currentPrice: 5 });
const saved = {
  assets: [row('real')], assetClasses: [], members: [{ email: user.email, role: 'owner', uid: user.uid }, { email: 'ravi@example.com', role: 'partner', uid: 'two' }],
  memberEmails: [user.email, 'ravi@example.com'], ownerEmail: user.email, ownerUid: user.uid, name: 'Family', primaryCurrency: 'CAD', secondaryCurrency: 'USD', baseCurrency: 'CAD', currencySettingsVersion: 1,
};
const update = {
  changes: [{ id: 'add', kind: 'added' as const, accountLabel: '', name: 'new', before: null, after: row('new'), costEstimated: false, selected: true }],
  source: { platformId: 'my-spreadsheet', platformName: 'My spreadsheet', owner: '', method: 'file' as const },
};

const expectNothingSaved = () => {
  expect(cloud.setDoc).not.toHaveBeenCalled();
  expect(cloud.runTransaction).not.toHaveBeenCalled();
};

async function open() {
  const hook = renderHook(() => usePortfolio(), { wrapper: ({ children }: { children: React.ReactNode }) => <PortfolioProvider>{children}</PortfolioProvider> });
  await waitFor(() => expect(hook.result.current.savedAssets.map((asset) => asset.id)).toEqual(['real']));
  // Opening the app checks that the person's own portfolio exists.
  await act(async () => {});
  cloud.setDoc.mockClear();
  cloud.runTransaction.mockClear();
  return hook;
}

beforeEach(() => {
  localStorage.clear();
  cloud.settings.clear();
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
  cloud.onSnapshot.mockImplementation((_query: unknown, next: (snapshot: unknown) => void) => { next({ docs: [{ id: 'family', data: () => saved }] }); return () => {}; });
});

it('keeps every change to the test portfolio on this device', async () => {
  const { result, unmount } = await open();

  await act(async () => { await result.current.tryInTestPortfolio(update); });
  expect(result.current).toMatchObject({ isTestPortfolio: true, activePortfolioId: 'test-portfolio', members: [{ email: user.email }] });
  expect(result.current.savedAssets.map((asset) => asset.id)).toEqual(['real', 'new']);
  await act(async () => { await result.current.removeAsset('real'); });
  await act(async () => { await result.current.updateAsset({ ...row('new'), quantity: 9 }); });
  await act(async () => { await result.current.applyHoldingsUpdate({ ...update, changes: [{ ...update.changes[0], after: row('more') }] }); });
  await expect(result.current.inviteMember('someone@example.com')).rejects.toThrow('only on this device');
  expect(result.current.savedAssets.map((asset) => [asset.id, asset.quantity])).toEqual([['new', 9], ['more', 1]]);

  act(() => result.current.closeTestPortfolio());
  expect(result.current).toMatchObject({ isTestPortfolio: false, activePortfolioId: 'family' });
  expect(result.current.savedAssets.map((asset) => asset.id)).toEqual(['real']);
  expectNothingSaved();
  unmount();

  // It is still there after a reload, but the real portfolio opens first.
  const { result: later } = await open();
  await waitFor(() => expect(later.current.portfolios.map((portfolio) => portfolio.name)).toContain('Test portfolio'));
  expect(later.current.isTestPortfolio).toBe(false);
  act(() => later.current.setActivePortfolioId('test-portfolio'));
  expect(later.current.savedAssets.map((asset) => asset.id)).toEqual(['new', 'more']);
  await act(async () => { await later.current.removeTestPortfolio(); });
  expect(later.current.portfolios.some((portfolio) => portfolio.isTest)).toBe(false);
  expect([...cloud.settings.values()].filter(Boolean)).toEqual([]);
  expectNothingSaved();
});
