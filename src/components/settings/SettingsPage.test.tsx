// @vitest-environment happy-dom
import React, { useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { buildExportPayload } from '../../lib/dataPortability';
import { buildHouseholdFinanceBaseline } from '../../lib/householdFinance';
import type { SettingsPage as PageName } from '../../lib/appNavigation';
import { UndoTooLargeError } from '../../lib/sources';
import type { Asset } from '../../store/db';

const spies = vi.hoisted(() => ({ portfolio: vi.fn(), logout: vi.fn(), remove: vi.fn(), download: vi.fn(), signOut: vi.fn(), hasOldKeys: vi.fn(), removeOldKeys: vi.fn() }));
vi.mock('../../store/PortfolioContext', () => ({ usePortfolio: spies.portfolio }));
vi.mock('../../store/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u1', email: 'alex@example.com' }, logout: spies.logout }) }));
vi.mock('../../lib/accountApi', () => ({ deleteAccount: spies.remove }));
vi.mock('../../lib/oldKeys', () => ({ hasOldKeys: spies.hasOldKeys, removeOldKeys: spies.removeOldKeys }));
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

const openSinceBought = vi.fn();
function Page({ start }: { start?: PageName }) {
  const [page, setPage] = useState(start);
  return <SettingsPage page={page} onPage={setPage} isDark={false} onDark={vi.fn()} onOpenDocs={vi.fn()} onStartSetupWizard={vi.fn()} onOpenSinceBought={openSinceBought} />;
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
    portfolios: [{ id: 'p1', name: 'Example family' }], activePortfolioId: 'p1',
    rates: { USD: 1, CAD: 1.4, INR: 84 }, baseCurrency: 'CAD', primaryCurrency: 'CAD', secondaryCurrency: 'USD', householdFinance: finance, householdFinancePreview: finance,
    ...Object.fromEntries(['linkFinancePerson', 'inviteMember', 'removeMember', 'refreshHouseholdFinance', 'upsertContributionRoom', 'recordContributionEvent', 'setPortfolioCurrencies', 'replaceCloudPortfolio', 'restoreBackup', 'clearAllAssets', 'clearAllAssetClasses', 'removeAssetClass', 'importAssetClasses'].map((name) => [name, done()])),
  };
  spies.hasOldKeys.mockResolvedValue(false);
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

describe('old keys', () => {
  it('says nothing when none are saved', async () => {
    render(<Page start="advanced" />);
    await waitFor(() => expect(spies.hasOldKeys).toHaveBeenCalledWith('u1'));
    expect(screen.queryByText(/no longer uses the keys/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Not used by Nexus/)).not.toBeInTheDocument();
  });
  it('offers to remove them when some are', async () => {
    spies.hasOldKeys.mockResolvedValue(true);
    render(<Page start="advanced" />);
    expect(await screen.findByText('Nexus no longer uses the keys saved on this device.')).toBeInTheDocument();
    press('Remove');
    await waitFor(() => expect(screen.queryByText(/no longer uses the keys/)).not.toBeInTheDocument());
    expect(spies.removeOldKeys).toHaveBeenCalledWith('u1');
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
    expect(spies.download.mock.calls[0][0].portfolios[0].name).toBe('Example family');
    expect(JSON.stringify(spies.download.mock.calls[0][0])).not.toMatch(/apiKey|clientSecret|accessToken/i);
  });
  it('shows a copy first, and replaces only after a second yes', async () => {
    render(<Page start="backup" />);
    give(buildExportPayload({ assets: [saved[0], holding('new'), connected], assetClasses: [], baseCurrency: 'CAD' }));
    expect(await screen.findByText(/^2 holdings, saved on/)).toBeInTheDocument();
    expect(screen.getByText(/1 holding from Upstox or Splitwise is left out/)).toBeInTheDocument();
    expect(screen.queryByText(/earlier version of Nexus/)).not.toBeInTheDocument();
    expect(screen.getByLabelText('What will change')).toHaveTextContent('Added1Changed0Removed0');
    fireEvent.click(screen.getByRole('radio', { name: 'Replace everything here' }));
    expect(screen.getByLabelText('What will change')).toHaveTextContent('Added1Changed0Removed1');
    press('Replace everything');
    expect(portfolio.restoreBackup).not.toHaveBeenCalled();
    press('Yes, replace');
    await waitFor(() => expect(portfolio.restoreBackup).toHaveBeenCalledWith(expect.objectContaining({ mode: 'replace', expected: { added: 1, changed: 0, removed: 1 }, withoutUndo: false })));
    expect(await screen.findByText(/1 added, 0 changed, 1 removed. You can undo this for 30 days/)).toBeInTheDocument();
  });
  it('adds dividends from a copy that has the same holdings', async () => {
    const dividends = ['1', '2'].map((id) => ({ id: `ibkr:abc:${id}`, name: 'Example one', owner: 'Alex', day: '2026-03-10', currency: 'CAD' as const, amount: 5 }));
    portfolio.dividends = dividends.slice(0, 1);
    render(<Page start="backup" />);
    give(buildExportPayload({ assets: saved, assetClasses: [], baseCurrency: 'CAD', dividends }));
    await waitFor(() => expect(screen.getByLabelText('What will change')).toHaveTextContent('Added0Changed0Removed0Dividends added1'));
    press('Add 1 dividend');
    press('Yes, add');
    expect(await screen.findByText(/0 removed, 1 dividend added/)).toBeInTheDocument();
  });
  it('warns about a copy of an earlier version, and asks before adding from it too', async () => {
    render(<Page start="backup" />);
    give([saved[0], holding('new')]);
    expect(await screen.findByText(/It may be out of date, or miss holdings/)).toBeInTheDocument();
    expect(screen.getByText(/without a date/)).toBeInTheDocument();
    expect(screen.getByText('Example new', { exact: false })).toBeInTheDocument();
    press('Add 1 holding');
    expect(portfolio.restoreBackup).not.toHaveBeenCalled();
    press('Yes, add');
    await waitFor(() => expect(portfolio.restoreBackup).toHaveBeenCalled());
  });
  it('goes on without Undo only when somebody says so', async () => {
    portfolio.restoreBackup = vi.fn().mockRejectedValueOnce(new UndoTooLargeError()).mockResolvedValue({});
    render(<Page start="backup" />);
    give([holding('new')]);
    await screen.findByText(/without a date/);
    press('Add 1 holding');
    press('Yes, add');
    fireEvent.click(await screen.findByRole('button', { name: 'Go ahead without Undo' }));
    press('Yes, without Undo');
    await waitFor(() => expect(portfolio.restoreBackup).toHaveBeenLastCalledWith(expect.objectContaining({ withoutUndo: true })));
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

it('saves own Alpha Vantage and Finnhub keys for prices', async () => {
  portfolio.sharedPriceProviderSettings = { alphaVantageApiKey: '', finnhubApiKey: '', primaryProvider: 'yahoo', secondaryProvider: 'alphavantage' };
  portfolio.userProviderOverrides = { enabled: true, alphaVantageApiKey: '', finnhubApiKey: '', primaryProviderOverride: 'app-default', secondaryProviderOverride: 'app-default' };
  portfolio.updateUserProviderOverrides = done();
  render(<Page start="price-sources" />);
  type('Alpha Vantage key', 'invented-a');
  type('Finnhub key', 'invented-f');
  press('Save on this device');
  await waitFor(() => expect(portfolio.updateUserProviderOverrides).toHaveBeenCalledWith(expect.objectContaining({ enabled: true, alphaVantageApiKey: 'invented-a', finnhubApiKey: 'invented-f' })));
});

it('keeps the way to what today’s total is made of', () => {
  render(<Page start="advanced" />);
  press(/^Since you bought/);
  expect(openSinceBought).toHaveBeenCalled();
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
