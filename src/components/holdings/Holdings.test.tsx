// @vitest-environment happy-dom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import type { Asset } from '../../store/db';
import type { DisplayCurrency } from '../../lib/portfolioMetrics';
import { hideAmounts } from '../../lib/hideAmounts';
import { Home } from '../home/Home';
import { Holdings } from './Holdings';
import type { HoldingsProps } from './Holdings';

const mockUsePortfolio = vi.hoisted(() => vi.fn());
const upstox = vi.hoisted(() => ({ holdings: [] as object[], save: vi.fn(async () => {}) }));
const noSample = { isSampleMode: false, sampleData: { assets: [], assetClasses: [], members: [], rates: {} }, enableSampleMode: vi.fn(), disableSampleMode: vi.fn() };
vi.mock('../../store/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u', email: 'test@example.com' } }) }));
vi.mock('../../store/ConnectedAccountsContext', () => ({ useConnectedAccounts: () => ({ upstoxHoldings: upstox.holdings, saveUpstoxOverride: upstox.save }) }));
vi.mock('../../store/PortfolioContext', () => ({ usePortfolio: mockUsePortfolio }));
vi.mock('../../lib/samplePortfolio', () => ({ useSampleMode: () => noSample }));
vi.mock('../TickerRepairModal', () => ({ TickerRepairModal: () => null }));
vi.mock('../sources/useSources', () => ({ useSources: () => ({ people: [], live: {}, rows: [], personFor: (name: string) => ({ name, label: name }), isMe: () => true, isWaiting: () => false }) }));

const asset = (name: string, extra: Partial<Asset> = {}): Asset => ({ id: name, name, quantity: 1, currentPrice: 100, costBasis: 80, currency: 'CAD', owner: 'Alex', country: 'Canada', assetClass: 'Stocks', autoUpdate: false, lastUpdated: Date.now(), ...extra });
const household = [
  asset('Winner', { currentPrice: 150.25 }), asset('Loser', { currentPrice: 60, currency: 'USD', owner: 'Sam' }), asset('Rupees', { currentPrice: 16000, currency: 'INR', country: 'India' }),
  asset('Card', { assetClass: 'Credit Card', currentPrice: 40.5, costBasis: 40.5 }), asset('Not counted', { currentPrice: 9999, hiddenFromDashboard: true }),
];
const setPortfolio = (assets: Asset[], rates: Record<string, number> = { USD: 1, CAD: 1.25, INR: 100 }) => mockUsePortfolio.mockReturnValue({
  assets, rates, sources: [], dailyTotals: [], primaryCurrency: 'CAD', portfolios: [], householdFinance: { people: [], roomRecords: [], contributionEvents: [] }, membersWaitingToJoin: [], priceNote: null, isRefreshing: false, removeAsset: vi.fn(), duplicateAsset: vi.fn(), refreshAsset: vi.fn(), refreshPrices: vi.fn(),
});
const choices = { person: 'Everyone', onPerson: vi.fn(), currency: 'CAD' as DisplayCurrency, onCurrency: vi.fn(), onEditAsset: vi.fn(), onOpenUpdate: vi.fn() };
const show = (props: Partial<HoldingsProps> = {}) => render(<Holdings {...choices} {...props} />);
const total = () => screen.getByLabelText('Total value');
const names = () => within(screen.getByRole('table')).getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('button')[0].textContent);
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const pick = (option: string) => { press(/^Filter and sort/); press(option); press(/^Show \d+$/); };
const view = (saved: object) => window.localStorage.setItem('nexus.holdingsView.v2', JSON.stringify({ sort: { by: 'value', isDown: true }, groupBy: 'none', layout: 'table', ...saved }));

beforeEach(() => {
  window.localStorage.clear();
  view({});
  setPortfolio(household);
  // Wide enough for the table.
  vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as MediaQueryList);
});
afterEach(() => { cleanup(); hideAmounts(false); });

describe('Holdings', () => {
  it('changes the name and note of the person’s own Upstox holding, and nobody else’s', async () => {
    const mine = { sourceManaged: true, connectedProvider: 'upstox' as const, currency: 'INR' as const, country: 'India' as const };
    setPortfolio([asset('Mine', { ...mine, connectedHoldingId: 'h1' }), asset('Theirs', { ...mine, connectedHoldingId: 'h2' })]);
    upstox.holdings = [{ id: 'h1', securityName: 'MINE LTD', override: { notes: 'Old note' } }];
    show();
    press(/^Theirs/);
    expect(screen.queryByRole('button', { name: 'Change its name or note' })).not.toBeInTheDocument();
    cleanup();
    show();
    press(/^Mine/);
    press('Change its name or note');
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'My company' } });
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: '' } });
    press('Save');
    await waitFor(() => expect(upstox.save).toHaveBeenCalledWith('h1', { customLabel: 'My company', notes: '' }));
    upstox.holdings = [];
  });

  it.each((['CAD', 'USD', 'INR'] as DisplayCurrency[]).flatMap((currency) => ['Everyone', 'Alex', 'Sam'].map((person) => [currency, person] as const)))('has the total that Home shows as net worth, in %s for %s', (currency, person) => {
    show({ currency, person });
    const shown = [total().textContent, total().title];
    cleanup();
    render(<Home {...choices} currency={currency} person={person} onManageLimits={vi.fn()} onOpenHoldings={vi.fn()} onOpenDividends={vi.fn()} />);
    expect(within(screen.getByRole('region', { name: 'Net worth' })).getByTitle(shown[1]!)).toHaveTextContent(shown[0]!);
    // 150.25 + 75 + 200 - 40.50 in Canadian dollars; the holding left out of net worth is in neither.
    if (currency === 'CAD' && person === 'Everyone') expect(shown[1]).toBe('$384.75');
  });

  it('filters, says which filters are on, and clears them', async () => {
    show();
    expect(names()).toHaveLength(4);
    pick('India');
    await waitFor(() => expect(names()).toEqual(['Rupees']));
    expect(total()).toHaveTextContent('$200');
    press('Remove filter India');
    await waitFor(() => expect(names()).toHaveLength(4));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'nothing like it' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Clear search and filters' }));
    await waitFor(() => expect(names()).toHaveLength(4));
  });

  it('starts with the part of Home that was opened', () => {
    show({ start: { key: 'country', label: 'India' } });
    expect(names()).toEqual(['Rupees']);
  });

  it('sorts by a column, says so, and remembers it', () => {
    show();
    press('Holding');
    expect(screen.getByRole('columnheader', { name: 'Holding' })).toHaveAttribute('aria-sort', 'ascending');
    expect(names()).toEqual(['Card', 'Loser', 'Rupees', 'Winner']);
    cleanup();
    show();
    expect(names()).toEqual(['Card', 'Loser', 'Rupees', 'Winner']);
  });

  it('combines one holding in two accounts in one list, and lists the accounts in the details', () => {
    setPortfolio([asset('Fund', { ticker: 'XIC', autoUpdate: true }), asset('Fund', { id: 'second', ticker: 'XIC', owner: 'Sam', autoUpdate: true })]);
    show();
    expect(names()).toEqual(['Fund']);
    press('Fund');
    const details = screen.getByRole('dialog', { name: 'Fund' });
    expect(within(details).getByText('Alex, Account not named')).toBeInTheDocument();
    expect(within(details).getByText('Sam, Account not named')).toBeInTheDocument();
    expect(total()).toHaveTextContent('$200');
  });

  it('puts a subtotal on each group, and all of them make the total', () => {
    view({ groupBy: 'class', layout: 'list' });
    show();
    const groups = screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.closest('li')!.textContent);
    expect(groups).toEqual(['Stocks$425', 'Credit card−$41']);
    expect(total().title).toBe('$384.75');
  });

  it('folds a group and keeps its subtotal', () => {
    view({ groupBy: 'class', layout: 'list' });
    show();
    const fold = () => screen.getByRole('button', { name: 'Stocks' });
    expect(fold()).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(fold());
    expect(fold()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Winner')).not.toBeInTheDocument();
    expect(fold().closest('li')).toHaveTextContent('Stocks$425');
    expect(total().title).toBe('$384.75');
  });

  it('shows accounts that have nothing in them, on request and only by account', () => {
    const account = (id: string, accountType: string) => ({ id, ownerPersonId: 'p', accountType, institutionName: 'Example Bank' });
    const accounts = [account('used', 'CA_CASH'), account('empty', 'CA_CREDIT')];
    const people = [{ id: 'p', sourceOwnerLabel: 'Alex' }];
    setPortfolio(household);
    mockUsePortfolio.mockReturnValue({ ...mockUsePortfolio(), householdFinance: { people, accounts, roomRecords: [], contributionEvents: [] }, householdFinancePreview: { accounts: [accounts[0]] } });
    show();
    expect(screen.queryByRole('button', { name: /empty accounts/ })).not.toBeInTheDocument();
    press('Account');
    press('Show empty accounts (1)');
    expect(screen.getByRole('list', { name: 'Empty accounts' })).toHaveTextContent('Example Bank, Credit / loanAlexNo holdings');
  });

  it('starts every row with a logo: the chosen picture, or a letter when there is none or it does not load', () => {
    setPortfolio([asset('Fund', { ticker: 'XIC', autoUpdate: true }), asset('Coins', { assetClass: 'Gold' })]);
    mockUsePortfolio.mockReturnValue({ ...mockUsePortfolio(), assetClasses: [{ id: 'c', name: 'stocks', country: 'Canada', image: 'data:image/png;base64,AA' }] });
    show();
    const logos = () => within(screen.getByRole('table')).getAllByRole('row').slice(1).map((row) => row.querySelector('[data-logo]')!);
    expect(logos()).toHaveLength(2);
    const picture = logos().map((logo) => logo.querySelector('img')).find(Boolean)!;
    expect(picture).toHaveAttribute('src', 'data:image/png;base64,AA');
    fireEvent.error(picture);
    expect(logos().some((logo) => logo.querySelector('img'))).toBe(false);
    expect(logos().map((logo) => logo.textContent)).toContain('F');
  });

  it('hides every amount and quantity, and tells a screen reader so', () => {
    show();
    press('Hide amounts');
    expect(total()).toHaveTextContent('amount hidden');
    expect(document.body.textContent).not.toMatch(/\$\s?\d/);
    expect(document.querySelector('[title*="384"]')).toBeNull();
    press('Show amounts');
    expect(total()).toHaveTextContent('$385');
  });

  it('says the total is not known, and why, when an exchange rate is missing', () => {
    setPortfolio(household, { USD: 1, CAD: 1.25 });
    show();
    expect(total()).toHaveTextContent('Not known');
    expect(screen.getByText(/No exchange rate for INR/)).toBeInTheDocument();
  });

  it('says that a holding is not counted', () => {
    show();
    expect(screen.queryByText('Not counted')).not.toBeInTheDocument();
    press(/1 holding is not counted/);
    expect(screen.getByText('Not counted')).toBeInTheDocument();
  });

  it('draws only the rows near the screen when there are 1,000, and counts all of them', () => {
    setPortfolio(Array.from({ length: 1000 }, (_, index) => asset(`Company ${index}`)));
    show();
    expect(names().length).toBeLessThan(80);
    expect(total()).toHaveTextContent('$100,000');
    expect(screen.getByText('Total, 1000 holdings')).toBeInTheDocument();
  });

  it('offers one step when there is nothing yet', () => {
    setPortfolio([]);
    const onOpenUpdate = vi.fn();
    show({ onOpenUpdate });
    press('Bring in holdings');
    expect(onOpenUpdate).toHaveBeenCalled();
  });
});

it('calls a cost and its gain an estimate, in the list and in the details', () => {
  setPortfolio([asset('Guess', { quantity: 10, currentPrice: 12, costBasis: 100, costIsEstimate: true }), asset('Sure', { quantity: 10, currentPrice: 12, costBasis: 100 })]);
  show();
  expect(screen.getAllByText(/estimate/).length).toBeGreaterThan(0);
  const guess = within(screen.getByRole('table')).getAllByRole('row').find((row) => row.textContent?.includes('Guess'))!;
  const sure = within(screen.getByRole('table')).getAllByRole('row').find((row) => row.textContent?.includes('Sure'))!;
  expect([guess.textContent?.includes('estimate'), sure.textContent?.includes('estimate')]).toEqual([true, false]);
  fireEvent.click(within(guess).getAllByRole('button')[0]);
  expect(screen.getByText('Estimate, because the units changed')).toBeInTheDocument();
});
