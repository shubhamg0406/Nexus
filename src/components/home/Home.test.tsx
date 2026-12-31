// @vitest-environment happy-dom
import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import type { Asset } from '../../store/db';
import { dayOf } from '../../lib/dailyTotals';
import { Home } from './Home';

const mockUsePortfolio = vi.hoisted(() => vi.fn());
vi.mock('../../store/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u', email: 'test@example.com' } }) }));
vi.mock('../../store/PortfolioContext', () => ({ usePortfolio: mockUsePortfolio }));
vi.mock('../../lib/samplePortfolio', () => ({ useSampleMode: () => ({ isSampleMode: false, sampleData: { assets: [], rates: {} }, enableSampleMode: vi.fn(), disableSampleMode: vi.fn() }) }));
const rows = vi.hoisted(() => ({ list: [] as unknown[] }));
vi.mock('../TickerRepairModal', () => ({ TickerRepairModal: () => null }));
vi.mock('../sources/useSources', () => ({ useSources: () => ({ people: [], live: {}, rows: rows.list, personFor: (name: string) => ({ name, label: name }), isMe: () => true, isWaiting: () => false }) }));

const DAY = 86_400_000;
const asset = (name: string, extra: Partial<Asset> = {}): Asset => ({ id: name, name, quantity: 1, currentPrice: 1000, costBasis: 800, currency: 'CAD', owner: 'Alex', country: 'Canada', assetClass: 'Cash', autoUpdate: false, lastUpdated: Date.now(), ...extra });
const noFinance = { people: [], roomRecords: [], contributionEvents: [] };
const actions = { onPerson: vi.fn(), onCurrency: vi.fn(), onEditAsset: vi.fn(), onOpenUpdate: vi.fn(), onManageLimits: vi.fn(), onOpenHoldings: vi.fn(), onOpenDividends: vi.fn() };
const show = (assets: Asset[], more: Record<string, unknown> = {}, person = 'Everyone') => {
  mockUsePortfolio.mockReturnValue({ assets, rates: { USD: 1, CAD: 1.25, INR: 100 }, sources: [], dailyTotals: [], primaryCurrency: 'CAD', portfolios: [], householdFinance: noFinance, membersWaitingToJoin: [], priceNote: null, isRefreshing: false, ...more });
  return render(<Home currency="CAD" person={person} {...actions} />);
};
const netWorth = () => screen.getByRole('region', { name: 'Net worth' });
const savedDays = (count: number) => Array.from({ length: count }, (_, index) => ({ day: dayOf(Date.now() - (count - index) * DAY, 'CAD'), currency: 'CAD', net: 900, owed: 0, owners: [{ owner: 'Alex', net: 900, owed: 0 }], rates: { CAD: 1.25, INR: 100 }, oldShare: 0 }));

beforeEach(() => { vi.clearAllMocks(); rows.list = []; vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as MediaQueryList); });
afterEach(cleanup);

describe('Home', () => {
  it('has one step when Nexus is empty, and no numbers', () => {
    show([]);
    fireEvent.click(screen.getByRole('button', { name: 'Bring in holdings' }));
    expect(actions.onOpenUpdate).toHaveBeenCalled();
    expect(screen.queryByText(/\$/)).not.toBeInTheDocument();
  });

  it('names the places that need an update in one line, which leads there', () => {
    rows.list = ['Bank A', 'Bank A', 'Bank B'].map((name, index) => ({ key: String(index), owner: 'Alex', platform: { id: name, name }, state: 'due' }));
    show([asset('Savings')]);
    fireEvent.click(within(netWorth()).getByRole('button', { name: /2 places need an update: Bank A and Bank B/ }));
    expect(actions.onOpenUpdate).toHaveBeenCalled();
  });

  it('says what is not known instead of $0', () => {
    show([asset('Coins', { assetClass: 'Gold', costBasis: 0 })]);
    expect(netWorth()).toHaveTextContent('Today’s change is not known yet');
    expect(netWorth()).toHaveTextContent('Gain since you bought: not known');
    expect(netWorth()).not.toHaveTextContent('$0');
    fireEvent.click(screen.getByRole('button', { name: /1 holding has no purchase price/ }));
    expect(actions.onOpenHoldings).toHaveBeenCalledWith({ key: 'result', label: 'No purchase price' });
  });

  it('draws a chart from the third day, never from fewer', () => {
    show([asset('Savings')], { dailyTotals: savedDays(1) });
    expect(screen.queryByRole('slider')).not.toBeInTheDocument();
    expect(netWorth()).toHaveTextContent('A chart starts here on the third day');
    cleanup();
    show([asset('Savings')], { dailyTotals: savedDays(2) });
    const chart = screen.getByRole('slider', { name: 'Net worth by day' });
    expect(chart.getAttribute('aria-valuetext')).toMatch(/^From \$900 .* to \$1,000 today$/);
    fireEvent.keyDown(chart, { key: 'ArrowLeft' });
    expect(chart.getAttribute('aria-valuetext')).toMatch(/\$900$/);
  });

  it('offers shorter stretches only when they leave something out', () => {
    show([asset('Savings')], { dailyTotals: savedDays(20) });
    expect(screen.queryByRole('group', { name: 'Days shown' })).not.toBeInTheDocument();
    cleanup();
    show([asset('Savings')], { dailyTotals: savedDays(120) });
    const ranges = screen.getByRole('group', { name: 'Days shown' });
    expect(within(ranges).getAllByRole('button').map(({ textContent }) => textContent)).toEqual(['1M', '3M', 'All']);
    fireEvent.click(within(ranges).getByRole('button', { name: '1 month' }));
    expect(screen.getByRole('slider')).toHaveAttribute('aria-valuemax', '31');
  });

  it('counts only the chosen person', () => {
    const household = [asset('Savings'), asset('Business', { owner: 'Maple Studio Inc', currentPrice: 500 })];
    show(household);
    expect(netWorth()).toHaveTextContent('$1,500');
    fireEvent.click(screen.getByRole('button', { name: 'Alex' }));
    expect(actions.onPerson).toHaveBeenCalledWith('Alex');
    cleanup();
    show(household, {}, 'Alex');
    expect(netWorth()).toHaveTextContent('Alex’s net worth');
    expect(netWorth()).toHaveTextContent('$1,000');
  });

  it('opens Holdings with the part that was pressed', () => {
    show([asset('Savings')]);
    fireEvent.click(within(screen.getByRole('region', { name: 'Where it is' })).getByRole('button', { name: /^Cash/ }));
    expect(actions.onOpenHoldings).toHaveBeenCalledWith({ key: 'class', label: 'Cash' });
  });
});
