// @vitest-environment happy-dom
import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import type { Asset } from '../../store/db';
import { Overview } from './Overview';

const mockUsePortfolio = vi.hoisted(() => vi.fn());
vi.mock('../../store/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u', email: 'test@example.com' } }) }));
vi.mock('../../store/PortfolioContext', () => ({ usePortfolio: mockUsePortfolio }));
vi.mock('../../lib/samplePortfolio', () => ({ useSampleMode: () => ({ isSampleMode: false, sampleData: { assets: [], rates: {} }, enableSampleMode: vi.fn(), disableSampleMode: vi.fn() }) }));
vi.mock('../PriceFreshness', () => ({ PriceDialog: () => null }));
vi.mock('../sources/useSources', () => ({ useSources: () => ({ people: [], live: {}, rows: [], personFor: (name: string) => ({ name, label: name }), isMe: () => true, isWaiting: () => false }) }));

const DAY = 86_400_000;
const asset = (name: string, extra: Partial<Asset> = {}): Asset => ({ id: name, name, quantity: 1, currentPrice: 1000, costBasis: 800, currency: 'CAD', owner: 'Alex', country: 'Canada', assetClass: 'Cash', autoUpdate: false, lastUpdated: Date.now(), ...extra });
const noFinance = { people: [], roomRecords: [], contributionEvents: [] };
const actions = { onCurrency: vi.fn(), onEditAsset: vi.fn(), onOpenSources: vi.fn(), onOpenCharts: vi.fn(), onManageLimits: vi.fn(), onOpenHoldings: vi.fn() };
const show = (assets: Asset[], more: Record<string, unknown> = {}) => {
  mockUsePortfolio.mockReturnValue({ assets, rates: { USD: 1, CAD: 1.25, INR: 100 }, sources: [], householdFinance: noFinance, membersWaitingToJoin: [], priceNote: null, isRefreshing: false, ...more });
  return render(<Overview currency="CAD" {...actions} />);
};

beforeEach(() => { vi.clearAllMocks(); vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as MediaQueryList); });
afterEach(cleanup);

describe('Overview', () => {
  it('has one step when Nexus is empty, and no numbers', () => {
    show([]);
    fireEvent.click(screen.getByRole('button', { name: 'Bring in holdings' }));
    expect(actions.onOpenSources).toHaveBeenCalled();
    expect(screen.queryByText(/\$/)).not.toBeInTheDocument();
  });

  it('says how old the values are, next to net worth, and leads to where they are updated', () => {
    show([asset('Savings', { lastUpdated: Date.now() - 46 * DAY })]);
    fireEvent.click(within(screen.getByRole('region', { name: 'Net worth' })).getByRole('button', { name: /1 balance older than 30 days/ }));
    expect(actions.onOpenSources).toHaveBeenCalled();
    expect(within(screen.getByRole('region', { name: 'Needs you' })).getByText('Check 1 balance')).toBeInTheDocument();
  });

  it('leaves out what there is no data for', () => {
    show([asset('Savings', { costBasis: 0 })]);
    const card = screen.getByRole('region', { name: 'Net worth' });
    expect(card).toHaveTextContent('Not enough new prices');
    expect(card).toHaveTextContent('No costs entered');
    expect(card).toHaveTextContent('No chart, month or year yet');
    expect(screen.queryByText('Account room')).not.toBeInTheDocument();
    expect(screen.queryByText('Biggest movers today')).not.toBeInTheDocument();
  });

  it('counts only the chosen people', () => {
    show([asset('Savings'), asset('Business', { owner: 'Maple Studio Inc', currentPrice: 500 })]);
    expect(screen.getByRole('region', { name: 'Net worth' })).toHaveTextContent('$1,500');
    fireEvent.click(screen.getByRole('button', { name: 'People: Everyone' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Maple Studio Inc' }));
    expect(screen.getByRole('region', { name: 'Net worth' })).toHaveTextContent('Net worth of Alex');
    expect(screen.getByRole('region', { name: 'Net worth' })).toHaveTextContent('$1,000');
  });

  it('opens Holdings with the part that was pressed', () => {
    show([asset('Savings')]);
    fireEvent.click(within(screen.getByRole('region', { name: 'Where it is' })).getByRole('button', { name: /^Cash/ }));
    expect(actions.onOpenHoldings).toHaveBeenCalledWith({ by: 'class', label: 'Cash', people: [] });
  });
});
