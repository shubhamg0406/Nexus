// @vitest-environment happy-dom
import React, { useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { buildExportPayload } from '../../lib/dataPortability';
import { buildHouseholdFinanceBaseline } from '../../lib/householdFinance';
import type { SettingsPage as PageName } from '../../lib/appNavigation';
import type { Asset } from '../../store/db';

const spies = vi.hoisted(() => ({ portfolio: vi.fn(), logout: vi.fn(), remove: vi.fn(), download: vi.fn(), signOut: vi.fn() }));
vi.mock('../../store/PortfolioContext', () => ({ usePortfolio: spies.portfolio }));
vi.mock('../../store/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1', email: 'alex@example.com' }, logout: spies.logout }) }));
vi.mock('../../lib/accountApi', () => ({ deleteAccount: spies.remove }));
vi.mock('../../lib/firebase', () => ({ auth: { currentUser: {} } }));
vi.mock('firebase/auth', () => ({ signOut: spies.signOut }));
vi.mock('../sources/useSources', () => ({ useSources: () => ({ people: [], sources: [] }) }));
vi.mock('../../lib/dataPortability', async (original) => ({ ...(await original<typeof import('../../lib/dataPortability')>()), downloadExportFile: spies.download }));

import { SettingsPage } from './SettingsPage';

const holding = (id: string, more: Partial<Asset> = {}): Asset => ({ id, name: `Example ${id}`, quantity: 1, costBasis: 1200, currency: 'CAD', owner: 'Alex', country: 'Canada', assetClass: 'TFSA', autoUpdate: false, currentPrice: 1300, ...more });
const saved = [holding('one'), holding('two', { owner: 'Sam', assetClass: 'Stocks' })];
const connected = holding('three', { sourceManaged: true, connectedProvider: 'upstox', country: 'India' });
const members = [{ email: 'alex@example.com', role: 'owner' as const }, { email: 'sam@example.com', role: 'partner' as const }];
const finance = buildHouseholdFinanceBaseline({ assets: saved, members, now: 1 });
const done = () => vi.fn(async () => {});
let portfolio: Record<string, any>;

function Page({ start }: { start?: PageName }) {
  const [page, setPage] = useState(start);
  return <SettingsPage page={page} onPage={setPage} isDark={false} onDark={vi.fn()} onOpenDocs={vi.fn()} onStartSetupWizard={vi.fn()} />;
}
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
/** The test browser finds 7000 no multiple of 0.01, and would not send the form. */
const send = (name: string) => fireEvent.submit(screen.getByRole('button', { name }).closest('form')!);
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  vi.clearAllMocks();
  window.scrollTo = vi.fn() as typeof window.scrollTo;
  portfolio = {
    assets: [...saved, connected], savedAssets: saved, assetClasses: [{ id: 'c1', country: 'Canada', name: 'Stocks' }], members, currentUserRole: 'owner', membersWaitingToJoin: [], dailyTotals: [], sources: [],
    rates: { USD: 1, CAD: 1.4, INR: 84 }, baseCurrency: 'CAD', primaryCurrency: 'CAD', secondaryCurrency: 'USD', householdFinance: finance, householdFinancePreview: finance,
    ...Object.fromEntries(['linkFinancePerson', 'inviteMember', 'removeMember', 'refreshHouseholdFinance', 'upsertContributionRoom', 'recordContributionEvent', 'setPortfolioCurrencies', 'replaceCloudPortfolio', 'clearAllAssets', 'clearAllAssetClasses', 'removeAssetClass', 'importAssetClasses'].map((name) => [name, done()])),
  };
  spies.portfolio.mockImplementation(() => portfolio);
});

describe('the list', () => {
  it('is short, in the approved order, and returns to the row it came from', () => {
    render(<Page />);
    expect(screen.getAllByRole('button').map((row) => row.querySelector('.font-semibold')?.textContent)).toEqual(['People', 'Contribution room', 'Currency', 'Backup', 'Appearance', 'Help', 'Sign out', 'Advanced', 'Delete account']);
    press(/^Currency/);
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
    press('Settings');
    expect(screen.getByRole('button', { name: /^Currency/ })).toHaveFocus();
    press(/^Sign out/);
    expect(spies.logout).toHaveBeenCalled();
  });
  it('puts technical things under Advanced', () => {
    render(<Page start="advanced" />);
    press(/^Asset types/);
    press('Advanced');
    expect(screen.getByRole('heading', { level: 1, name: 'Advanced' })).toBeInTheDocument();
  });
});

describe('People', () => {
  it('asks before it removes somebody, and keeps the last owner', async () => {
    render(<Page start="people" />);
    expect(screen.queryByRole('button', { name: 'Remove alex@example.com' })).not.toBeInTheDocument();
    press('Remove sam@example.com');
    expect(portfolio.removeMember).not.toHaveBeenCalled();
    press('Yes, remove');
    await waitFor(() => expect(portfolio.removeMember).toHaveBeenCalledWith('sam@example.com'));
  });
  it('lets only an owner change anything', () => {
    portfolio.currentUserRole = 'partner';
    render(<Page start="people" />);
    expect(screen.queryByRole('button', { name: /Remove|Add them|Read people/ })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Sam signs in as')).toBeDisabled();
  });
});

describe('Contribution room', () => {
  it('saves the room and what was paid in', async () => {
    render(<Page start="contribution-room" />);
    expect(screen.queryByRole('button', { name: /RDSP/ })).not.toBeInTheDocument();
    press(/more plans/);
    expect(screen.getByRole('button', { name: /RDSP/ })).toBeInTheDocument();
    press(/TFSA/);
    type(/Room at the start/, '7000');
    send('Save the room');
    await waitFor(() => expect(portfolio.upsertContributionRoom).toHaveBeenCalledWith(expect.objectContaining({ programCode: 'CA_TFSA', openingRoom: 7000, adjustments: 0, currency: 'CAD' })));
    expect(await screen.findByText('Saved.')).toBeInTheDocument();
    type('Amount (CAD)', '500');
    send('Add it');
    await waitFor(() => expect(portfolio.recordContributionEvent).toHaveBeenCalledWith(expect.objectContaining({ amount: 500, roomImpactAmount: 500, eventType: 'contribution' })));
  });
});

describe('Backup', () => {
  const give = (data: unknown) => {
    const file = new File([JSON.stringify(data)], 'copy.json', { type: 'application/json' });
    fireEvent.change(screen.getByLabelText('Copy to bring back'), { target: { files: [file] } });
  };
  it('saves a copy without the holdings of a connection', async () => {
    render(<Page start="backup" />);
    press('Save a copy');
    await waitFor(() => expect(spies.download).toHaveBeenCalled());
    expect(spies.download.mock.calls[0][0].portfolios[0].assets.map(({ id }: Asset) => id)).toEqual(['one', 'two']);
  });
  it('shows a copy first, and replaces only after a second yes', async () => {
    render(<Page start="backup" />);
    give(buildExportPayload({ assets: [saved[0], holding('new')], assetClasses: [], baseCurrency: 'CAD' }));
    expect(await screen.findByText(/1 holding will be added/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'Replace everything here' }));
    press('Replace everything');
    expect(portfolio.replaceCloudPortfolio).not.toHaveBeenCalled();
    press('Yes, replace');
    await waitFor(() => expect(portfolio.replaceCloudPortfolio).toHaveBeenCalled());
    expect(portfolio.replaceCloudPortfolio.mock.calls[0][0].assets.map(({ id }: Asset) => id)).toEqual(['one', 'new']);
    expect(await screen.findByText('Your portfolio is now the copy, with 2 holdings.')).toBeInTheDocument();
  });
  it('refuses another file', async () => {
    render(<Page start="backup" />);
    give({ hello: 1 });
    expect(await screen.findByRole('alert')).toHaveTextContent('not a copy that Nexus made');
  });
  it('deletes every holding only after a yes', async () => {
    render(<Page start="backup" />);
    press('Delete all holdings');
    expect(portfolio.clearAllAssets).not.toHaveBeenCalled();
    press('Yes, delete them all');
    await waitFor(() => expect(portfolio.clearAllAssets).toHaveBeenCalledWith(false));
  });
});

it('says how many holdings use the asset types before deleting them all', async () => {
  render(<Page start="asset-types" />);
  press('Delete all asset types');
  const question = screen.getByRole('group', { name: 'Delete the 1 type you added?' });
  expect(question).toHaveTextContent('1 holding uses them and keeps the name');
  fireEvent.click(within(question).getByRole('button', { name: 'Yes, delete them all' }));
  await waitFor(() => expect(portfolio.clearAllAssetClasses).toHaveBeenCalled());
});

it('says what the estimate cannot know', () => {
  render(<Page start="estimate" />);
  expect(screen.getByText(/cannot know what you sold/)).toBeInTheDocument();
  expect(screen.getByText('Total now')).toBeInTheDocument();
});

it('deletes the account only after the address is typed, and shows a failure', async () => {
  spies.remove.mockRejectedValueOnce(new Error('Try later.')).mockResolvedValueOnce({ authDeleted: true });
  render(<Page start="delete-account" />);
  const confirm = () => { press('Delete my account'); type(/Type alex@example.com/, 'alex@example.com'); press('Delete for good'); };
  press('Delete my account');
  expect(screen.getByRole('button', { name: 'Delete for good' })).toBeDisabled();
  press('Keep my account');
  confirm();
  expect(await screen.findByRole('alert')).toHaveTextContent('Try later.');
  confirm();
  await waitFor(() => expect(spies.signOut).toHaveBeenCalled());
});
