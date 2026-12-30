// @vitest-environment happy-dom
import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { PriceFreshness } from './PriceFreshness';
import { PriceSheetCard } from './PriceSheetCard';

const usePortfolio = vi.hoisted(() => vi.fn());
vi.mock('../store/PortfolioContext', () => ({ usePortfolio }));
vi.mock('../lib/priceSheetClient', () => ({ preloadGoogleSignIn: async () => {} }));
vi.mock('./TickerRepairModal', () => ({ TickerRepairModal: ({ asset }: any) => (asset ? <div>Editing {asset.name}</div> : null) }));

const now = Date.now();
const row = (name: string, overrides = {}) => ({
  id: name, name, ticker: 'VTI', quantity: 1, costBasis: 1, currency: 'USD', owner: 'Alex', country: 'Canada', assetClass: 'ETF',
  autoUpdate: true, currentPrice: 10, priceAsOf: now, priceCheckedAt: now, ...overrides,
});
const refreshPrices = vi.fn();
const connect = vi.fn();
const disconnect = vi.fn();
const setUp = (assets: unknown[], overrides = {}) => usePortfolio.mockReturnValue({
  assets, isRefreshing: false, priceNote: null, refreshPrices, priceSheet: { status: 'off', url: null, connect, disconnect }, ...overrides,
});

beforeEach(() => vi.clearAllMocks());

describe('PriceFreshness', () => {
  it('does not blame the ticker when a BSE code has no price source', async () => {
    const onEditAsset = vi.fn();
    setUp([row('Mill', { ticker: 'BOM:599999', priceIssue: 'not_found' })]);
    render(<PriceFreshness onEditAsset={onEditAsset} />);
    await userEvent.click(screen.getByRole('button', { name: /1 needs attention/ }));
    expect(screen.getByText('Nexus has no price source for this BSE code yet')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Check ticker' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Use a price sheet' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Enter price' }));
    expect(onEditAsset).toHaveBeenCalled();
  });

  it('is one line when all is well', () => {
    setUp([row('One')]);
    render(<PriceFreshness />);
    expect(screen.getByText(/^Prices are from (today|yesterday|\w+ \d+)/)).toBeInTheDocument();
    expect(screen.queryByText(/attention|older/)).not.toBeInTheDocument();
  });

  it('counts problems and opens a list with one fix for each', async () => {
    setUp([
      row('Good'), row('Typo', { priceIssue: 'not_found', priceFetchStatus: 'failed' }), row('Fund', { priceIssue: 'confirm_fund' }),
      row('Undated', { priceAsOf: undefined }), row('House', { autoUpdate: false }),
    ]);
    render(<PriceFreshness />);
    await userEvent.click(screen.getByRole('button', { name: /2 need attention/ }));
    const attention = screen.getByRole('region', { name: 'Need attention' });
    expect(within(attention).getAllByRole('button').map((button) => button.textContent)).toEqual(['Check ticker', 'Choose fund']);
    // The last good price stays visible.
    expect(within(attention).getAllByText('$10.00')).toHaveLength(2);
    expect(within(screen.getByRole('region', { name: 'Older prices' })).getByText('Date unknown')).toBeInTheDocument();
    expect(screen.getByText('1 valued by hand')).toBeInTheDocument();
    await userEvent.click(within(attention).getByRole('button', { name: 'Check ticker' }));
    expect(screen.getByText('Editing Typo')).toBeInTheDocument();
  });

  it('refreshes on tap and passes on what Google needs', async () => {
    setUp([row('One')], { priceNote: 'Google needs you to sign in again.' });
    render(<PriceFreshness />);
    await userEvent.click(screen.getByRole('button', { name: 'Refresh prices' }));
    expect(refreshPrices).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status')).toHaveTextContent('sign in again');
  });

  it('says which prices only this person sees', async () => {
    setUp([row('One', { priceProvider: 'google' }), row('Two')]);
    render(<PriceFreshness />);
    await userEvent.click(screen.getByText(/^Prices are from/));
    expect(screen.getByText(/1 of these prices come from your Google sheet/)).toBeInTheDocument();
  });

  it('stays away when nothing is priced automatically', () => {
    setUp([row('House', { autoUpdate: false })]);
    const { container } = render(<PriceFreshness />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('PriceSheetCard', () => {
  it('connects with one button', async () => {
    setUp([]);
    render(<PriceSheetCard />);
    await userEvent.click(screen.getByRole('button', { name: 'Connect Google' }));
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it('says the file stays in Drive after disconnecting', async () => {
    setUp([], { priceSheet: { status: 'connected', url: 'https://docs.google.com/spreadsheets/d/file', connect, disconnect } });
    const { rerender } = render(<PriceSheetCard />);
    await userEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    setUp([]);
    rerender(<PriceSheetCard />);
    expect(screen.getByRole('status')).toHaveTextContent('still in your Google Drive');
  });

  it('offers nothing it cannot do without a client ID', () => {
    setUp([], { priceSheet: { status: 'unavailable', url: null, connect, disconnect } });
    const { container } = render(<PriceSheetCard />);
    expect(container).toBeEmptyDOMElement();
  });
});
