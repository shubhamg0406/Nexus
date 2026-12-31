// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const spies = vi.hoisted(() => ({ connect: vi.fn(), disconnect: vi.fn(), refresh: vi.fn(), connectUpstox: vi.fn(), disconnectUpstox: vi.fn(), refreshMember: vi.fn(async () => {}), disconnectMember: vi.fn(async () => {}), refreshShared: vi.fn(async () => {}), connectSheet: vi.fn(async () => {}), disconnectSheet: vi.fn() }));
const state = vi.hoisted(() => ({ role: 'owner', sheet: 'off', splitwise: {} as object, upstox: null as object | null, others: [] as object[] }));
vi.mock('../../lib/priceSheetClient', () => ({ preloadGoogleSignIn: async () => {} }));
vi.mock('../../store/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'me' } }) }));
vi.mock('../../store/SplitwiseContext', () => ({ useSplitwise: () => ({ status: 'disconnected', summary: null, loading: false, error: null, connect: spies.connect, disconnect: spies.disconnect, refresh: spies.refresh, ...state.splitwise }) }));
vi.mock('../../store/ConnectedAccountsContext', () => ({ useConnectedAccounts: () => ({ upstox: state.upstox, loading: false, error: null, connectUpstox: spies.connectUpstox, disconnectUpstox: spies.disconnectUpstox }) }));
vi.mock('../../store/PortfolioContext', () => ({
  usePortfolio: () => ({
    primaryCurrency: 'CAD', rates: { USD: 1, CAD: 1.5, INR: 90 }, isRefreshing: false, priceNote: null, members: [{ uid: 'me', email: 'asha@example.com' }, { email: 'late@example.com' }],
    priceSheet: { status: state.sheet, url: 'https://docs.google.com/spreadsheets/d/file', connect: spies.connectSheet, disconnect: spies.disconnectSheet },
    currentUserRole: state.role, sharedIntegrationMembers: state.others, refreshSharedIntegrations: spies.refreshShared, refreshMemberIntegration: spies.refreshMember, disconnectMemberIntegration: spies.disconnectMember,
  }),
}));

import { Connections, ConnectionStep } from './ConnectionSteps';

const press = (name: string | RegExp) => userEvent.click(screen.getByRole('button', { name }));
const ravi = { member: { uid: 'ravi', label: 'Ravi' }, splitwise: { status: { status: 'connected' } }, upstox: { status: { status: 'connected' } } };
afterEach(cleanup);
beforeEach(() => { vi.clearAllMocks(); Object.assign(state, { role: 'owner', sheet: 'off', splitwise: {}, upstox: null, others: [] }); });

it('shows Splitwise balances in the main currency, groups and expenses, and asks before it disconnects', async () => {
  state.splitwise = {
    status: 'connected',
    summary: {
      balances: { net: [{ currency: 'CAD', amount: 10 }, { currency: 'USD', amount: 20 }], owed: [{ currency: 'CAD', amount: 10 }, { currency: 'USD', amount: 20 }], owes: [] },
      groups: [{ id: 1, name: 'Cabin', memberCount: 3, balances: [{ currency: 'CAD', amount: 10 }] }, { id: 2, name: 'Settled', memberCount: 2, balances: [{ currency: 'CAD', amount: 0 }] }],
      recentExpenses: [{ id: 5, description: 'Groceries', cost: '30.00', currencyCode: 'CAD', date: '2026-12-01T10:00:00Z', groupName: 'Cabin' }],
    },
  };
  render(<ConnectionStep name="splitwise" onBack={vi.fn()} />);
  expect(screen.getByText('In CAD').parentElement!.textContent).toContain('40');
  expect(screen.getByText('Cabin, 3 people')).toBeTruthy();
  expect(screen.queryByText(/Settled/)).toBeNull();
  expect(screen.getByText('Groceries')).toBeTruthy();
  await press('Disconnect Splitwise');
  expect(spies.disconnect).not.toHaveBeenCalled();
  await press('Yes, disconnect');
  expect(spies.disconnect).toHaveBeenCalledTimes(1);
});

it('gives no converted balance when a rate is missing', () => {
  state.splitwise = { status: 'connected', summary: { balances: { net: [{ currency: 'EUR', amount: 10 }], owed: [], owes: [] }, groups: [], recentExpenses: [] } };
  render(<ConnectionStep name="splitwise" onBack={vi.fn()} />);
  expect(screen.getByText('No rate for one of the currencies')).toBeTruthy();
});

it('lets the owner refresh and disconnect for others, and names who has not opened Nexus', async () => {
  state.others = [ravi];
  render(<ConnectionStep name="splitwise" onBack={vi.fn()} />);
  expect(screen.getByRole('note').textContent).toContain('late@example.com');
  await press('Refresh for Ravi');
  await waitFor(() => expect(spies.refreshMember).toHaveBeenCalledWith('splitwise', 'ravi'));
  await press('Disconnect Splitwise for Ravi');
  await press('Yes, disconnect');
  await waitFor(() => expect(spies.disconnectMember).toHaveBeenCalledWith('splitwise', 'ravi'));
});

it('offers nobody else’s Upstox for refresh, and a partner no buttons at all', () => {
  state.others = [ravi];
  render(<ConnectionStep name="upstox" onBack={vi.fn()} />);
  expect(screen.queryByRole('button', { name: 'Refresh for Ravi' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Disconnect Upstox for Ravi' })).toBeTruthy();
  cleanup();
  state.role = 'partner';
  render(<ConnectionStep name="upstox" onBack={vi.fn()} />);
  expect(screen.queryByRole('button', { name: /for Ravi/ })).toBeNull();
});

it('signs in to Upstox so that it returns to Update', async () => {
  state.upstox = { status: 'connected', accounts: [], syncRuns: [{ id: 'a', startedAt: Date.now(), status: 'failed', metrics: { holdingsUpserted: 0, holdingsDeactivated: 0 }, errorSummary: 'Upstox did not answer.' }] };
  render(<ConnectionStep name="upstox" onBack={vi.fn()} />);
  expect(screen.getByText('Upstox did not answer.')).toBeTruthy();
  await press('Sign in and refresh');
  expect(spies.connectUpstox).toHaveBeenCalledWith('sources');
});

it('connects Google prices, and says that the sheet stays after disconnecting', async () => {
  const view = render(<ConnectionStep name="google" onBack={vi.fn()} />);
  await press('Connect Google');
  expect(spies.connectSheet).toHaveBeenCalledTimes(1);
  state.sheet = 'connected';
  view.rerender(<ConnectionStep name="google" onBack={vi.fn()} />);
  await press('Disconnect');
  state.sheet = 'off';
  view.rerender(<ConnectionStep name="google" onBack={vi.fn()} />);
  expect(screen.getByRole('status').textContent).toContain('still in your Google Drive');
});

it('lists what can be opened, and hides Google prices when this Nexus has none', () => {
  render(<Connections onOpen={vi.fn()} />);
  const list = within(screen.getByRole('heading', { name: 'Connections' }).parentElement!);
  expect(list.getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual(['Open Splitwise', 'Open Prices from Google']);
  cleanup();
  state.sheet = 'unavailable';
  render(<Connections onOpen={vi.fn()} />);
  expect(screen.queryByRole('button', { name: 'Open Prices from Google' })).toBeNull();
});
