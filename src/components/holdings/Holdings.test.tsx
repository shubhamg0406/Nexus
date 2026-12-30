// @vitest-environment happy-dom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import type { Asset } from '../../store/db';
import type { DisplayCurrency } from '../../lib/portfolioMetrics';
import { Overview } from '../overview/Overview';
import { Holdings } from './Holdings';
import type { HoldingsProps } from './Holdings';

const mockUsePortfolio = vi.hoisted(() => vi.fn());
const noSample = { isSampleMode: false, sampleData: { assets: [], assetClasses: [], members: [], rates: {} }, enableSampleMode: vi.fn(), disableSampleMode: vi.fn() };
vi.mock('../../store/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u', email: 'test@example.com' } }) }));
vi.mock('../../store/PortfolioContext', () => ({ usePortfolio: mockUsePortfolio }));
vi.mock('../../lib/samplePortfolio', () => ({ useSampleMode: () => noSample }));
vi.mock('../TickerRepairModal', () => ({ TickerRepairModal: () => null }));
vi.mock('../PriceFreshness', () => ({ PriceFreshness: () => <p>Prices</p>, PriceDialog: () => null }));
vi.mock('../sources/useSources', () => ({ useSources: () => ({ people: [], live: {}, rows: [], personFor: (name: string) => ({ name, label: name }), isMe: () => true, isWaiting: () => false }) }));

const asset = (name: string, extra: Partial<Asset> = {}): Asset => ({ id: name, name, quantity: 1, currentPrice: 100, costBasis: 80, currency: 'CAD', owner: 'Alex', country: 'Canada', assetClass: 'Stocks', autoUpdate: false, lastUpdated: Date.now(), ...extra });
const household = [
  asset('Winner', { currentPrice: 150.25 }), asset('Loser', { currentPrice: 60, currency: 'USD', owner: 'Sam' }), asset('Rupees', { currentPrice: 16000, currency: 'INR', country: 'India' }),
  asset('Card', { assetClass: 'Credit Card', currentPrice: 40.5, costBasis: 40.5 }), asset('Not counted', { currentPrice: 9999, hiddenFromDashboard: true }),
];
const setPortfolio = (assets: Asset[], rates: Record<string, number> = { USD: 1, CAD: 1.25, INR: 100 }) => mockUsePortfolio.mockReturnValue({
  assets, rates, sources: [], householdFinance: { people: [], roomRecords: [], contributionEvents: [] }, membersWaitingToJoin: [], priceNote: null, isRefreshing: false, removeAsset: vi.fn(), duplicateAsset: vi.fn(), refreshAsset: vi.fn(), refreshPrices: vi.fn(),
});
const show = (props: Partial<HoldingsProps> = {}) => render(<Holdings currency="CAD" onCurrency={vi.fn()} onEditAsset={vi.fn()} onOpenSources={vi.fn()} {...props} />);
const total = () => screen.getByLabelText('Total value');
const names = () => within(screen.getByRole('table')).getAllByRole('row').slice(1, -1).map((row) => within(row).getAllByRole('button')[0].textContent);
const pick = (menu: string, option: string) => { fireEvent.click(screen.getByRole('button', { name: menu })); fireEvent.click(screen.getByRole('checkbox', { name: option })); };

beforeEach(() => { window.localStorage.clear(); setPortfolio(household); vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as MediaQueryList); });
afterEach(cleanup);

describe('Holdings', () => {
  it.each(['CAD', 'USD', 'INR'] as DisplayCurrency[])('has the total that Overview shows as net worth, in %s', (currency) => {
    show({ currency });
    const shown = [total().textContent, total().title];
    cleanup();
    render(<Overview currency={currency} onCurrency={vi.fn()} onEditAsset={vi.fn()} onOpenSources={vi.fn()} onOpenCharts={vi.fn()} onManageLimits={vi.fn()} onOpenHoldings={vi.fn()} />);
    expect(within(screen.getByRole('region', { name: 'Net worth' })).getByTitle(shown[1]!)).toHaveTextContent(shown[0]!);
    // 150.25 + 75 + 200 - 40.50 in Canadian dollars; the holding left out of net worth is in neither.
    if (currency === 'CAD') expect(shown[1]).toBe('$384.75');
  });

  it('filters, says which filters are on, and clears them', async () => {
    show();
    expect(names()).toHaveLength(4);
    pick('Country', 'India');
    await waitFor(() => expect(names()).toEqual(['Rupees']));
    expect(total()).toHaveTextContent('$200');
    fireEvent.click(screen.getByRole('button', { name: 'Remove filter India' }));
    await waitFor(() => expect(names()).toHaveLength(4));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'nothing like it' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Clear search and filters' }));
    await waitFor(() => expect(names()).toHaveLength(4));
  });

  it('starts with the part of Overview that was opened', () => {
    show({ start: { by: 'person', label: 'Sam', people: [] } });
    expect(names()).toEqual(['Loser']);
  });

  it('sorts by a column, says so, and remembers it', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Holding' }));
    expect(screen.getByRole('columnheader', { name: 'Holding' })).toHaveAttribute('aria-sort', 'ascending');
    expect(names()).toEqual(['Card', 'Loser', 'Rupees', 'Winner']);
    cleanup();
    show();
    expect(names()).toEqual(['Card', 'Loser', 'Rupees', 'Winner']);
  });

  it('combines one holding in two accounts, and opens it', () => {
    setPortfolio([asset('Fund', { ticker: 'XIC' }), asset('Fund', { id: 'second', ticker: 'XIC', owner: 'Sam' })]);
    show();
    expect(screen.getAllByRole('row')).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: 'Accounts with Fund' }));
    expect(screen.getAllByRole('row')).toHaveLength(5);
    expect(total()).toHaveTextContent('$200');
  });

  it('closes a group and keeps its subtotal and the total', () => {
    window.localStorage.setItem('nexus.holdingsView.v1', JSON.stringify({ sort: { by: 'value', isDown: true }, groupBy: 'person', isCombined: true, hidden: [] }));
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Sam 1' }));
    expect(screen.queryByText('Loser')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sam 1' }).closest('tr')).toHaveTextContent('$75');
    expect(total().title).toBe('$384.75');
  });

  it('shows a dash, and why, when an exchange rate is missing', () => {
    setPortfolio(household, { USD: 1, CAD: 1.25 });
    show();
    expect(total()).toHaveTextContent('—');
    expect(screen.getByText(/No exchange rate for INR/)).toBeInTheDocument();
  });

  it('says that a holding is not counted', () => {
    show();
    expect(screen.queryByText('Not counted')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /1 holding is not counted/ }));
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
    const onOpenSources = vi.fn();
    show({ onOpenSources });
    fireEvent.click(screen.getByRole('button', { name: 'Bring in holdings' }));
    expect(onOpenSources).toHaveBeenCalled();
  });
});
