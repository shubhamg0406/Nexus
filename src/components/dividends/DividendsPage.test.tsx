// @vitest-environment happy-dom
import React, { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import type { Asset } from '../../store/db';
import { normalizePortfolio } from '../../store/portfolioHelpers';
import type { PortfolioDocument } from '../../store/portfolioHelpers';
import { planDividends } from '../../lib/dividendPlan';
import { dividendRoom } from '../../lib/dividends';
import type { Dividend } from '../../lib/dividends';
import { hideAmounts } from '../../lib/hideAmounts';
import { applyHoldingsUpdate, undoHoldingsUpdate } from '../../lib/sources';
import type { HoldingsUndo, HoldingsUpdateInput } from '../../lib/sources';
import { readStatementFile } from '../../lib/statements';
import { activityStatement, flexPayments, flexReport, wealthsimpleActivity } from '../../test/dividends/samples';
import { Home } from '../home/Home';
import { StatementPreview } from '../sources/Preview';
import { DividendsPage } from './DividendsPage';

const mockUsePortfolio = vi.hoisted(() => vi.fn());
const fetchDayRates = vi.hoisted(() => vi.fn());
vi.mock('../../store/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u', email: 'test@example.com' } }) }));
vi.mock('../../store/PortfolioContext', () => ({ usePortfolio: mockUsePortfolio }));
vi.mock('../../lib/api', async (original) => ({ ...(await original<typeof import('../../lib/api')>()), fetchDayRates }));
vi.mock('../../lib/samplePortfolio', () => ({ useSampleMode: () => ({ isSampleMode: false, sampleData: { assets: [], rates: {} }, enableSampleMode: vi.fn(), disableSampleMode: vi.fn() }) }));
vi.mock('../TickerRepairModal', () => ({ TickerRepairModal: () => null }));
vi.mock('../sources/useSources', () => ({ useSources: () => ({ people: [], live: {}, rows: [], personFor: (name: string) => ({ name, label: name, aliases: [name], hasHoldings: true }), isMe: () => true, isWaiting: () => false }) }));

const RATES = { CAD: 1.5, INR: 90 };
const THIS_YEAR = 2026;
const asset = (name: string, extra: Partial<Asset> = {}): Asset => ({ id: `id-${name}`, name, quantity: 10, costBasis: 100, currentPrice: 12, currency: 'USD', owner: 'Alex', country: 'Canada', assetClass: 'ETF', autoUpdate: true, holdingPlatform: 'Interactive Brokers', ...extra });
const MARKET = asset('US Total Market ETF', { ticker: 'VTI', quantity: 310, statementIds: ['isin:US0000000002'] });
const paid = (id: string, extra: Partial<Dividend> = {}): Dividend => ({ id: `ibkr:aaa:${id}`, holdingId: MARKET.id, name: MARKET.name, owner: 'Alex', day: `${THIS_YEAR}-03-10`, currency: 'USD', amount: 100, tax: 15, rates: RATES, ...extra });
const actions = { onPerson: vi.fn(), onCurrency: vi.fn(), onBack: vi.fn(), onOpenUpdate: vi.fn() };

let latest: PortfolioDocument;
/** The real save and undo, on a portfolio that is only here. */
function Around({ start, children }: { start: PortfolioDocument; children: React.ReactNode }) {
  const [portfolio, setPortfolio] = useState(start);
  latest = portfolio;
  mockUsePortfolio.mockReturnValue({
    assets: portfolio.assets, savedAssets: portfolio.assets, rates: { USD: 1, CAD: 1.25, INR: 100 }, sources: [], dailyTotals: [], primaryCurrency: 'CAD', portfolios: [], householdFinance: { people: [], roomRecords: [], contributionEvents: [] }, membersWaitingToJoin: [], priceNote: null, isRefreshing: false,
    dividends: portfolio.dividends ?? [], dividendPeriods: portfolio.dividendPeriods ?? [], dividendRoom: dividendRoom(portfolio), holdingsUpdates: portfolio.holdingsUpdates ?? [],
    applyHoldingsUpdate: async (input: HoldingsUpdateInput) => { const { portfolio: next, undo } = applyHoldingsUpdate(latest, input); setPortfolio(next); return undo; },
    undoHoldingsUpdate: async (undo: HoldingsUndo) => { const { portfolio: next, kept } = undoHoldingsUpdate(latest, undo); setPortfolio(next); return kept; },
  });
  return <React.Fragment key={JSON.stringify(portfolio.dividends?.map(({ id }) => id))}>{children}</React.Fragment>;
}
const portfolioOf = (dividends?: Dividend[], extra: Partial<PortfolioDocument> = {}) => normalizePortfolio({ assets: [MARKET, asset('Shops', { owner: 'Sam', currency: 'CAD' })], primaryCurrency: 'CAD', ...(dividends ? { dividends } : {}), ...extra });
/** Without the key above, so that a note stays after a save. */
function Page({ start, person = 'Everyone', currency = 'CAD' as const }: { start: PortfolioDocument; person?: string; currency?: 'CAD' | 'USD' | 'INR' }) {
  const [portfolio, setPortfolio] = useState(start);
  latest = portfolio;
  Around({ start: portfolio, children: null });
  latest = portfolio;
  const context = mockUsePortfolio.getMockImplementation()!();
  mockUsePortfolio.mockReturnValue({
    ...context, dividends: portfolio.dividends ?? [], dividendPeriods: portfolio.dividendPeriods ?? [], dividendRoom: dividendRoom(portfolio), holdingsUpdates: portfolio.holdingsUpdates ?? [],
    applyHoldingsUpdate: async (input: HoldingsUpdateInput) => { const { portfolio: next, undo } = applyHoldingsUpdate(latest, input); setPortfolio(next); return undo; },
    undoHoldingsUpdate: async (undo: HoldingsUndo) => { const { portfolio: next, kept } = undoHoldingsUpdate(latest, undo); setPortfolio(next); return kept; },
  });
  return <DividendsPage {...actions} person={person} currency={currency} />;
}
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const statementOf = (text: string) => { const result = readStatementFile(text); if (result.status !== 'read') throw new Error('not read'); return result.statement; };
const preview = (text: string, start = portfolioOf(), platformId = 'ibkr') => {
  const onSaved = vi.fn();
  render(<Around start={start}><StatementPreview statement={statementOf(text)} person={{ label: 'Alex', name: 'Alex', aliases: ['Alex'], hasHoldings: true }} platformName="Example" source={{ platformId, platformName: 'Example', owner: 'Alex', method: 'file' }} back="Back" onBack={vi.fn()} onSaved={onSaved} onCancel={vi.fn()} /></Around>);
  return onSaved;
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ now: Date.UTC(THIS_YEAR, 11, 30, 18), toFake: ['Date'] });
  fetchDayRates.mockResolvedValue(new Map([['2026-02-13', RATES], ['2026-03-27', RATES], ['2026-06-26', RATES], ['2026-09-25', RATES], ['2026-12-24', RATES]]));
  vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as MediaQueryList);
});
afterEach(() => { cleanup(); hideAmounts(false); vi.useRealTimers(); });

describe('the line on Home', () => {
  const show = (dividends: Dividend[], extra: Partial<PortfolioDocument> = {}, person = 'Everyone') => {
    const onOpenDividends = vi.fn();
    render(<Around start={portfolioOf(dividends, extra)}><Home currency="CAD" person={person} onPerson={vi.fn()} onCurrency={vi.fn()} onEditAsset={vi.fn()} onOpenUpdate={vi.fn()} onManageLimits={vi.fn()} onOpenHoldings={vi.fn()} onOpenDividends={onOpenDividends} /></Around>);
    return onOpenDividends;
  };
  it('is not there without dividends', () => {
    show([]);
    expect(screen.queryByText(/Dividends/)).not.toBeInTheDocument();
  });
  it('has the amount after tax at the rate of that day, and opens the page', () => {
    const onOpen = show([paid('1')]);
    const line = screen.getByRole('button', { name: /Dividends this year: \$128/ });
    expect(line).not.toHaveTextContent('last year');
    fireEvent.click(line);
    expect(onOpen).toHaveBeenCalled();
  });
  it('compares with the same days of last year only when files cover them', () => {
    show([paid('0', { day: '2025-03-10', amount: 80, tax: 0 }), paid('1')], { dividendPeriods: [{ platformId: 'ibkr', owner: 'Alex', account: 'aaa', from: '2025-01-01', to: '2026-12-29' }] });
    expect(screen.getByRole('button', { name: /Dividends this year/ })).toHaveTextContent('$128, ▲+$8 (+6.3%) on the same days of last year');
  });
  it('shows last year while there is nothing this year, and only the chosen person', () => {
    show([paid('0', { day: '2025-03-10' }), paid('1', { owner: 'Sam' })], {}, 'Alex');
    expect(screen.getByRole('button', { name: /Dividends in 2025: \$128/ })).toBeInTheDocument();
  });
});

describe('the page', () => {
  it('says where dividends come from when there are none, in three steps at most', () => {
    render(<Page start={portfolioOf()} />);
    expect(screen.getByText('No dividends here yet.')).toBeInTheDocument();
    for (const list of screen.getAllByRole('list', { hidden: true }).filter((each) => each.tagName === 'OL')) expect(list.children.length).toBeLessThanOrEqual(3);
    press('Load a file in Update');
    expect(actions.onOpenUpdate).toHaveBeenCalled();
  });

  it('has a table that agrees with the total, a sold holding and a payment without a rate', async () => {
    fetchDayRates.mockResolvedValue(new Map([['2026-08-03', RATES]]));
    render(<Page start={portfolioOf([paid('1'), paid('2', { holdingId: undefined, name: 'Oldco', day: '2026-05-04', amount: 20, tax: 0 }), paid('3', { day: '2026-06-04', amount: -10, tax: 0 }), paid('4', { day: '2026-08-04', rates: undefined })])} />);
    const summary = screen.getByRole('region', { name: 'Dividends in 2026' });
    expect(summary).toHaveTextContent('$142.50');
    expect(summary).toHaveTextContent('After $22.50 tax withheld');
    expect(summary).toHaveTextContent('1 payment is not counted: the exchange rate of that day is missing.');
    press('Show as a table');
    const table = screen.getByRole('table');
    expect(within(table).getByRole('row', { name: /March/ })).toHaveTextContent('$127.50');
    expect(within(table).getByRole('row', { name: /June/ })).toHaveTextContent('−$15.00');
    expect(within(table).getByRole('row', { name: /Total/ })).toHaveTextContent('$142.50');
    expect(screen.getByRole('button', { name: /Oldco not held now/ })).toHaveTextContent('$30.00');
    press('Look it up again');
    await waitFor(() => expect(summary).toHaveTextContent('$270.00'));
    expect(latest.dividends![3].rates).toEqual(RATES);
  });

  it('reads the months with the arrow keys', () => {
    render(<Page start={portfolioOf([paid('1')])} />);
    const bars = screen.getByRole('slider', { name: 'Dividends by month in 2026' });
    expect(bars).toHaveAttribute('aria-valuetext', 'March, $128');
    fireEvent.keyDown(bars, { key: 'ArrowRight' });
    expect(bars).toHaveAttribute('aria-valuetext', 'April, $0');
  });

  it('removes one, and brings it back', async () => {
    render(<Page start={portfolioOf([paid('1'), paid('2', { day: '2026-04-10' })])} />);
    press(/^US Total Market ETF/);
    press(/^Remove US Total Market ETF, Apr/);
    await waitFor(() => expect(latest.dividends).toHaveLength(1));
    press('Undo');
    await waitFor(() => expect(latest.dividends).toHaveLength(2));
  });

  it('hides amounts, and leaves out a holding that is not in the net worth', () => {
    render(<Page start={portfolioOf([paid('1'), paid('2', { holdingId: 'id-Shops', name: 'Shops', owner: 'Sam' })], { assets: [MARKET, asset('Shops', { owner: 'Sam', hiddenFromDashboard: true })] })} />);
    expect(screen.getByRole('region', { name: 'Dividends in 2026' })).toHaveTextContent('$127.50');
    expect(screen.getByText(/1 payment of holdings you left out/)).toBeInTheDocument();
    cleanup();
    hideAmounts(true);
    render(<Page start={portfolioOf([paid('1')])} />);
    expect(document.body.textContent).not.toMatch(/127|22\.5/);
  });

  it('adds one by hand, after checking it against what is here', async () => {
    render(<Page start={portfolioOf([paid('1')], { holdingsUpdates: [{ id: 'u', at: Date.UTC(2026, 0, 5), platformId: 'ibkr', owner: 'Alex', summary: '' }] })} />);
    press('Add one by hand');
    press('Continue');
    expect(screen.getByRole('alert')).toHaveTextContent('Choose the holding');
    fireEvent.change(screen.getByLabelText('Holding'), { target: { value: MARKET.id } });
    fireEvent.change(screen.getByLabelText('Day it was paid'), { target: { value: '2026-03-12' } });
    fireEvent.change(screen.getByLabelText('Amount before tax'), { target: { value: '100' } });
    fireEvent.click(screen.getByLabelText(/bought more units/));
    press('Continue');
    expect(screen.getByRole('button', { name: 'Nothing to save' })).toBeDisabled();
    fireEvent.click(screen.getByRole('radio', { name: 'No, add this one too' }));
    expect(screen.getByText(/US\$100.00 was reinvested\. Nexus takes it off/)).toBeInTheDocument();
    press('Apply 1 change');
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('is added.'));
    expect(latest.dividends![1]).toMatchObject({ holdingId: MARKET.id, owner: 'Alex', day: '2026-03-12', amount: 100, reinvested: true });
    expect(latest.holdingsUpdates!.at(-1)!.net).toEqual({ USD: -100 });
    expect(latest.sources ?? []).toEqual([]);
  });
});

describe('a file in Update', () => {
  it('saves holdings and dividends together, with the rates of those days', async () => {
    const onSaved = preview(flexReport({ payments: flexPayments(2026), units: 312 }));
    expect(screen.getByText('1 quantity changed, 5 dividends added')).toBeInTheDocument();
    expect(document.body).toHaveTextContent(/OLDCO[^.]*not one of your holdings now/);
    press('Apply 6 changes');
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(fetchDayRates.mock.calls).toEqual([['2026-02-06', '2026-12-24']]);
    expect(latest.dividends).toHaveLength(5);
    expect(latest.dividends!.every(({ rates }) => rates?.CAD === 1.5)).toBe(true);
    expect(latest.assets[0].quantity).toBe(312);
  });

  it('saves them without rates when there are none, instead of failing', async () => {
    fetchDayRates.mockRejectedValue(new Error('offline'));
    const onSaved = preview(flexReport({ payments: flexPayments(2026) }));
    press('Apply 5 changes');
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(latest.dividends!.some(({ rates }) => rates)).toBe(false);
  });

  it('says when a report has no dividends, and adds none', () => {
    preview(flexReport({ hasSection: false }));
    expect(screen.getByText('This file has no dividends and no purchases or sales in it.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mark as up to date' })).toBeInTheDocument();
  });

  it('asks about the same payment a day later, and leaves it out until there is an answer', async () => {
    const payments = flexPayments(2026).slice(0, 1);
    const first = applyHoldingsUpdate(portfolioOf(), { changes: [], dividends: { add: [paid('x', { day: '2026-03-27', amount: 281.4, tax: 42.21 })] }, source: { platformId: 'ibkr', platformName: 'IB', owner: 'Alex', method: 'file' } }).portfolio;
    // Saved from the same account.
    first.dividends![0].id = 'ibkr:' + (await import('../../lib/dividendPlan')).accountCode('U0000001') + ':x';
    const onSaved = preview(activityStatement({ payments, later: 1 }), first);
    expect(screen.getByText('Without an answer it is not added.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'The same, count it once' }));
    press('Apply 1 change');
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(latest.dividends).toHaveLength(1);
    expect(latest.dividends![0].otherIds).toHaveLength(2);
  });

  it('takes one answer for a whole file whose dates are a day later', async () => {
    const first = applyHoldingsUpdate(portfolioOf(), { changes: [], dividends: { add: planDividends({ statement: statementOf(flexReport({ payments: flexPayments(2026) })), saved: [], assets: [MARKET], owner: { label: 'Alex', aliases: ['Alex'] }, platformId: 'ibkr', isHere: () => true }).fresh }, source: { platformId: 'ibkr', platformName: 'IB', owner: 'Alex', method: 'file' } }).portfolio;
    const onSaved = preview(activityStatement({ payments: flexPayments(2026), later: 1 }), first);
    expect(screen.getByText('Nothing is added until you answer above.')).toBeInTheDocument();
    press('All 5 are the same');
    press('Apply 5 changes');
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(latest.dividends!.map(({ id, day }) => [id, day])).toEqual(first.dividends!.map(({ id, day }) => [id, day]));
  });

  it('reads a list of activity without touching holdings or their date', async () => {
    const start = portfolioOf();
    const onSaved = preview(wealthsimpleActivity(), start, 'wealthsimple');
    expect(screen.queryByRole('button', { name: 'Mark as up to date' })).not.toBeInTheDocument();
    expect(screen.getByText(/one day early/)).toBeInTheDocument();
    expect(document.body).toHaveTextContent('6 payments, not one of your holdings now, 1 of them reinvested');
    fireEvent.change(screen.getByLabelText(/First day you chose/), { target: { value: '2025-01-01' } });
    press('Apply 9 changes');
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(latest.assets).toEqual(start.assets);
    expect(latest.sources ?? []).toEqual([]);
    expect(latest.dividendPeriods!.every(({ from, to }) => from === '2025-01-01' && to === '2026-12-29')).toBe(true);
  });
});
