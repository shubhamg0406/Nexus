// @vitest-environment happy-dom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const DAY = 86_400_000;
const state = vi.hoisted(() => ({ email: '', updatedAt: undefined as number | undefined, status: 'connected', places: 0 }));
vi.mock('../../store/AuthContext', () => ({ useAuth: () => ({ user: { uid: state.email, email: state.email } }) }));
vi.mock('../../store/ConnectedAccountsContext', () => ({ useConnectedAccounts: () => ({ connectUpstox: vi.fn(), upstox: null, error: null }) }));
vi.mock('../../store/PortfolioContext', () => ({
  usePortfolio: () => ({
    savedAssets: [{ id: 'cash', name: 'Cash', owner: 'Ravi', quantity: 1, assetClass: 'Cash', currency: 'CAD' }, ...Array.from({ length: state.places }, (_, index) => ({ id: `p${index}`, name: 'Fund', owner: 'Ravi', quantity: 1, assetClass: 'ETF', currency: 'CAD', holdingPlatform: `Place ${index}` }))], sources: [], restorePoints: [], saveSource: vi.fn(),
    householdFinancePreview: { people: [{ id: 'a', displayName: 'Asha', sourceOwnerLabel: 'Asha', linkedMemberEmail: 'asha@example.com' }, { id: 'r', displayName: 'Ravi', sourceOwnerLabel: 'Ravi', linkedMemberEmail: 'ravi@example.com' }] },
    members: [{ email: 'asha@example.com', role: 'owner' }, { email: 'ravi@example.com', role: 'partner' }],
    priceSheet: { status: 'unavailable' },
    sharedIntegrationMembers: [{ member: { uid: 'ravi@example.com', label: 'Ravi', email: 'ravi@example.com' }, upstox: { status: { status: state.status, lastSyncAt: state.updatedAt }, holdings: [] }, splitwise: { status: { connected: false, status: 'disconnected' } } }],
  }),
}));

vi.mock('../../store/SplitwiseContext', () => ({ useSplitwise: () => ({ status: 'disconnected', summary: null, error: null }) }));

import { SourcesPage } from './SourcesPage';

const group = (title: string) => {
  const heading = screen.queryByRole('heading', { name: title });
  return heading ? within(heading.parentElement!) : null;
};
const show = (email: string) => {
  state.email = email;
  render(<SourcesPage onAddAsset={vi.fn()} onOpenHoldings={vi.fn()} onOpenDividends={vi.fn()} />);
};
afterEach(cleanup);
beforeEach(() => { state.updatedAt = Date.now() - 40 * DAY; state.status = 'connected'; state.places = 0; });

it('asks the person whose Upstox it is to refresh an old balance', () => {
  show('ravi@example.com');
  expect(screen.getByText('1 needs you.')).toBeTruthy();
  expect(group('Needs you')!.getByText('Last updated 40 days ago')).toBeTruthy();
  expect(group('Needs you')!.getByRole('button', { name: 'Refresh Upstox, Ravi' })).toBeTruthy();
});

it('shows the other person how old it is and who has to sign in', () => {
  show('asha@example.com');
  expect(screen.getByText('Nothing needs you now.')).toBeTruthy();
  expect(group('Needs you')).toBeNull();
  const waiting = group('Needs someone else')!;
  expect(waiting.getByText('Last updated 40 days ago')).toBeTruthy();
  expect(waiting.getByText('Ravi has to sign in to update it')).toBeTruthy();
  expect(waiting.queryByRole('button')).toBeNull();
});

it('says the same of a recent balance, and of an Upstox that was never read', () => {
  state.updatedAt = Date.now() - 2 * DAY;
  show('asha@example.com');
  expect(group('Up to date')!.getByText('Ravi has to sign in to update it')).toBeTruthy();
  cleanup();
  state.updatedAt = undefined;
  state.status = 'error';
  show('ravi@example.com');
  expect(group('Needs you')!.getByText('Not updated yet')).toBeTruthy();
  expect(group('Needs you')!.getByRole('button', { name: 'Sign in Upstox, Ravi' })).toBeTruthy();
});

it('starts a long list of places with five', async () => {
  state.places = 10;
  show('ravi@example.com');
  const fresh = () => group('Not updated from here yet')!;
  expect(fresh().getAllByText('Ravi')).toHaveLength(5);
  await userEvent.click(fresh().getByRole('button', { name: 'Show all 11' }));
  expect(fresh().getAllByText('Ravi')).toHaveLength(11);
});

it('offers names before addresses, and takes a new name', async () => {
  show('ravi@example.com');
  await userEvent.click(screen.getByRole('button', { name: 'Add a place' }));
  const whose = screen.getByLabelText('Whose account');
  expect(within(whose).getAllByRole('option').map(({ textContent }) => textContent)).toEqual(['Ravi', 'asha@example.com', 'Somebody else']);
  await userEvent.selectOptions(screen.getByLabelText('Platform'), 'Wealthsimple');
  await userEvent.selectOptions(whose, 'Somebody else');
  expect(screen.queryByRole('button', { name: 'Upload a file' })).toBeNull();
  await userEvent.type(screen.getByLabelText('Their name'), 'Priya');
  await userEvent.click(screen.getByRole('button', { name: 'Upload a file' }));
  expect(screen.getByText('Update Wealthsimple, Priya')).toBeTruthy();
});
