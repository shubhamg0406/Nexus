// @vitest-environment happy-dom
import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { Ledger } from './Ledger';

const mockUseAuth = vi.hoisted(() => vi.fn());
const mockUsePortfolio = vi.hoisted(() => vi.fn());
const mockUseSampleMode = vi.hoisted(() => vi.fn());

vi.mock('../store/AuthContext', () => ({ useAuth: mockUseAuth }));
vi.mock('../store/PortfolioContext', () => ({ usePortfolio: mockUsePortfolio, getBulkRefreshRowStatus: vi.fn(() => 'idle') }));
vi.mock('../lib/samplePortfolio', () => ({ useSampleMode: mockUseSampleMode }));

const mockAssets = [
  { id: 'a1', name: 'VTI', ticker: 'VTI', quantity: 10, costBasis: 2600, currency: 'USD', owner: 'Alice', country: 'Canada', assetClass: 'Stocks', autoUpdate: true, currentPrice: 275.5, priceFetchStatus: 'success', priceProvider: 'yahoo' },
  { id: 'a2', name: 'HDFC Bank', ticker: 'NSE:HDFCBANK', quantity: 4, costBasis: 600, currency: 'INR', owner: 'Bob', country: 'India', assetClass: 'Stocks', autoUpdate: true, currentPrice: 160, priceFetchStatus: 'success', priceProvider: 'yahoo' },
];

beforeEach(() => {
  vi.clearAllMocks();
  mockUseAuth.mockReturnValue({ user: { uid: 'test', email: 'test@test.com', displayName: 'Test' }, loading: false, authError: null });
  mockUsePortfolio.mockReturnValue({
    assets: mockAssets, assetClasses: [], baseCurrency: 'ORIGINAL', rates: {},
    priceProviderSettings: { alphaVantageApiKey: '', finnhubApiKey: '', primaryProvider: 'yahoo', secondaryProvider: 'alphavantage' },
    removeAsset: vi.fn(), duplicateAsset: vi.fn(), refreshAsset: vi.fn(),
    refreshPrices: vi.fn(), refreshFailedPrices: vi.fn(), isRefreshing: false,
    refreshQueue: { pendingCount: 0, isProcessing: false }, bulkRefreshState: null,
  });
  mockUseSampleMode.mockReturnValue({ isSampleMode: false, sampleData: { assets: [], assetClasses: [], members: [], rates: {} }, toggleSampleMode: vi.fn() });
});
describe('Ledger filters', () => {
  it('renders member chips', () => {
    render(<Ledger />);
    expect(screen.getByRole('button', { name: 'Both' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Alice' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Bob' })).toBeInTheDocument();
  });

  it('shows no pricing filter section', () => {
    render(<Ledger />);
    const buttons = screen.getAllByRole('button');
    const livePriceChips = buttons.filter((b) => b.textContent === 'Live Price');
    expect(livePriceChips.length).toBe(0);
  });

  it('shows clear-filters when search entered and clears on click', async () => {
    const user = userEvent.setup();
    render(<Ledger />);
    expect(screen.queryByText('Clear all filters')).not.toBeInTheDocument();
    const input = screen.getByPlaceholderText('Search asset, ticker, platform, comments...');
    await user.type(input, 'VTI');
    await waitFor(() => {
      expect(screen.getByText('Clear all filters')).toBeInTheDocument();
    }, { timeout: 3000 });
    await user.click(screen.getByText('Clear all filters'));
    await waitFor(() => {
      expect(screen.queryByText('Clear all filters')).not.toBeInTheDocument();
    }, { timeout: 3000 });
  });

  it('renders sticky thead', () => {
    render(<Ledger />);
    const theads = document.querySelectorAll('thead');
    expect(theads.length).toBeGreaterThanOrEqual(1);
    theads.forEach((t) => expect(t.className).toContain('sticky'));
  });

  it('collapses an asset-class group without hiding its subtotal context', async () => {
    const user = userEvent.setup();
    render(<Ledger />);

    expect(screen.getAllByText('VTI').length).toBeGreaterThan(0);
    const canadaStocksToggle = screen.getAllByRole('button', { name: /Stocks.*Collapse/i })[0];
    await user.click(canadaStocksToggle);

    const canadaSection = screen.getByText('Canada Assets').closest('section');
    expect(canadaSection).not.toBeNull();
    expect(within(canadaSection as HTMLElement).queryByText('VTI')).not.toBeInTheDocument();
    expect(within(canadaSection as HTMLElement).getByText('Stocks total')).toBeInTheDocument();
  });

  it('shows India holdings in their source currency', () => {
    render(<Ledger />);
    expect(screen.getAllByText('₹640.00').length).toBeGreaterThan(0);
  });

  describe('country, quick filters and totals', () => {
    const asset = (id: string, overrides: Record<string, unknown>) => ({
      ...mockAssets[0], id, name: id, ticker: id, quantity: 1, currency: 'CAD', country: 'Canada', ...overrides,
    });
    const setPortfolio = (assets: unknown[], rates: Record<string, number> | null = { USD: 1, CAD: 1.25, INR: 100 }) => {
      mockUsePortfolio.mockReturnValue({ ...mockUsePortfolio(), assets, rates, baseCurrency: 'CAD' });
    };
    const holdings = [
      asset('Winner', { costBasis: 100, currentPrice: 150 }),
      asset('SmallLoss', { costBasis: 100, currentPrice: 98 }),
      asset('BigLoss', { costBasis: 100, currentPrice: 60, currency: 'USD' }),
      asset('IndiaWinner', { costBasis: 8000, currentPrice: 16000, currency: 'INR', country: 'India' }),
    ];
    const totals = () => screen.getByRole('region', { name: 'Holdings totals' });
    const pick = async (group: string, name: string) => userEvent.click(
      within(screen.getByRole('group', { name: group })).getByRole('button', { name }),
    );
    const shown = () => holdings.map(({ name }) => name).filter((name) => screen.queryAllByText(name).length > 0);

    it('converts every holding before adding it up', () => {
      setPortfolio(holdings);
      render(<Ledger />);
      // 150 + 98 + 60 USD (75) + 16,000 INR (200) = 523; invested 100 + 100 + 125 + 100 = 425.
      expect(totals()).toHaveTextContent('4 of 4 holdings, in CAD');
      expect(totals()).toHaveTextContent('$523.00');
      expect(totals()).toHaveTextContent('$425.00');
      expect(totals()).toHaveTextContent('$98.00');
    });

    it('filters by country, hides the other table, and updates the totals', async () => {
      setPortfolio(holdings);
      render(<Ledger />);
      await pick('Country filter', 'India');
      expect(shown()).toEqual(['IndiaWinner']);
      expect(screen.queryByText('Canada Assets')).not.toBeInTheDocument();
      expect(totals()).toHaveTextContent('1 of 4 holdings');
      expect(totals()).toHaveTextContent('$200.00');
    });

    it.each([
      ['Gainers', ['Winner', 'IndiaWinner'], '$350.00'],
      ['Losers', ['SmallLoss', 'BigLoss'], '$173.00'],
      ['Tax loss', ['BigLoss'], '$75.00'],
    ])('%s shows only matching holdings and their total', async (name, expected, total) => {
      setPortfolio(holdings);
      render(<Ledger />);
      await pick('Quick filters', name);
      expect(shown()).toEqual(expected);
      expect(totals()).toHaveTextContent(total);
    });

    it('combines filters and clears them together', async () => {
      setPortfolio(holdings);
      render(<Ledger />);
      await pick('Quick filters', 'Gainers');
      await pick('Country filter', 'Canada');
      expect(shown()).toEqual(['Winner']);
      await userEvent.click(screen.getByText('Clear all filters'));
      expect(shown()).toHaveLength(4);
    });

    it('ranks the top 10 by converted value, not by the raw number', async () => {
      const small = Array.from({ length: 10 }, (_, index) => asset(`Fund${index}`, { costBasis: 100, currentPrice: 500 }));
      setPortfolio([asset('Rupees', { costBasis: 9000, currentPrice: 9000, currency: 'INR', country: 'India' }), ...small]);
      render(<Ledger />);
      await pick('Quick filters', 'Top 10');
      expect(screen.queryAllByText('Rupees')).toHaveLength(0);
      expect(totals()).toHaveTextContent('10 of 11 holdings');
      expect(totals()).toHaveTextContent('$5,000.00');
    });

    it('shows a dash instead of a total when a rate is missing', async () => {
      setPortfolio(holdings, { USD: 1, CAD: 1.25 });
      render(<Ledger />);
      expect(totals()).toHaveTextContent('Total value—');
      expect(within(totals()).getByRole('status')).toHaveTextContent('No exchange rate for INR');
      await pick('Country filter', 'Canada');
      expect(totals()).toHaveTextContent('$323.00');
      expect(within(totals()).queryByRole('status')).not.toBeInTheDocument();
    });

    it('names household members who still have to open the portfolio', () => {
      mockUsePortfolio.mockReturnValue({ ...mockUsePortfolio(), membersWaitingToJoin: ['a@example.com', 'b@example.com'] });
      render(<Ledger />);
      expect(screen.getByRole('note')).toHaveTextContent('Waiting for a@example.com and b@example.com to open this portfolio');
    });
  });
});
