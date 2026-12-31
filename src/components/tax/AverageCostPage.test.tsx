// @vitest-environment happy-dom
import React, { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import type { Asset } from '../../store/db';
import { normalizePortfolio } from '../../store/portfolioHelpers';
import type { PortfolioDocument } from '../../store/portfolioHelpers';
import { workOut } from '../../lib/averageCost';
import { salesCsv, workingCsv } from '../../lib/averageCostCsv';
import { hideAmounts } from '../../lib/hideAmounts';
import { applyHoldingsUpdate, undoHoldingsUpdate } from '../../lib/sources';
import type { HoldingsUndo, HoldingsUpdateInput, SourceRecord } from '../../lib/sources';
import { readStatementFile } from '../../lib/statements';
import { planTrades } from '../../lib/tradePlan';
import { findBankRates, tradeRoom } from '../../lib/trades';
import type { Trade } from '../../lib/trades';
import { flexTrades, flexYear, wealthsimpleTrades } from '../../test/averageCost/samples';
import { HoldingDetails } from '../holdings/HoldingPanel';
import { StatementPreview } from '../sources/Preview';
import { useHousehold } from '../view/useHousehold';
import { AverageCostPage } from './AverageCostPage';

const mockUsePortfolio = vi.hoisted(() => vi.fn());
const fetchBankRates = vi.hoisted(() => vi.fn());
vi.mock('../../store/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'u', email: 'test@example.com' } }) }));
vi.mock('../../store/PortfolioContext', () => ({ usePortfolio: mockUsePortfolio }));
vi.mock('../../store/ConnectedAccountsContext', () => ({ useConnectedAccounts: () => ({ upstoxHoldings: [] }) }));
vi.mock('../../lib/api', async (original) => ({ ...(await original<typeof import('../../lib/api')>()), fetchBankRates }));
vi.mock('../../lib/samplePortfolio', () => ({ useSampleMode: () => ({ isSampleMode: false, sampleData: { assets: [], rates: {} }, enableSampleMode: vi.fn(), disableSampleMode: vi.fn() }) }));
vi.mock('../TickerRepairModal', () => ({ TickerRepairModal: () => null }));
vi.mock('../sources/useSources', () => ({ useSources: () => ({ people: [], live: {}, rows: [], personFor: (name: string) => ({ name, label: name, aliases: [name], hasHoldings: true }), isMe: () => true, isWaiting: () => false }) }));

const asset = (name: string, extra: Partial<Asset> = {}): Asset => ({ id: `id-${name}`, name, quantity: 100, costBasis: 1000, currentPrice: 12, currency: 'CAD', owner: 'Alex', country: 'Canada', assetClass: 'Stocks', accountType: 'Non-registered', autoUpdate: true, holdingPlatform: 'Example Broker', ...extra });
const CO = asset('Example Company', { ticker: 'TSE:EXA' });
const trade = (id: string, kind: Trade['kind'], day: string, units: number, amount: number, extra: Partial<Trade> = {}): Trade => ({ id: `hand:${id}`, security: 'EXA CAD', name: 'Example Company', owner: 'Alex', account: 'NON_REGISTERED', kind, day, units, currency: 'CAD', amount, ...extra });
const actions = { onPerson: vi.fn(), onCurrency: vi.fn(), onBack: vi.fn(), onOpenUpdate: vi.fn() };

let latest: PortfolioDocument;
function useFake(start: PortfolioDocument) {
  const [portfolio, setPortfolio] = useState(start);
  latest = portfolio;
  mockUsePortfolio.mockReturnValue({
    assets: portfolio.assets, savedAssets: portfolio.assets, rates: { USD: 1, CAD: 1.25, INR: 100 }, sources: portfolio.sources ?? [], dailyTotals: [], primaryCurrency: 'CAD', portfolios: [], householdFinance: { people: [], roomRecords: [], contributionEvents: [] }, membersWaitingToJoin: [], priceNote: null, isRefreshing: false,
    trades: portfolio.trades ?? [], tradePeriods: portfolio.tradePeriods ?? [], taxPools: portfolio.taxPools ?? [], tradeRoom: tradeRoom(portfolio), holdingsUpdates: portfolio.holdingsUpdates ?? [],
    applyHoldingsUpdate: async (input: HoldingsUpdateInput) => { const { portfolio: next, undo } = applyHoldingsUpdate(latest, input); setPortfolio(next); return undo; },
    undoHoldingsUpdate: async (undo: HoldingsUndo) => { const { portfolio: next, kept } = undoHoldingsUpdate(latest, undo); setPortfolio(next); return kept; },
  });
}
function Page({ start, person = 'Everyone' }: { start: PortfolioDocument; person?: string }) {
  useFake(start);
  return <AverageCostPage {...actions} person={person} currency="CAD" />;
}
function Around({ start, children }: { start: PortfolioDocument; children: React.ReactNode }) {
  useFake(start);
  return <>{children}</>;
}
const portfolioOf = (trades: Trade[], extra: Partial<PortfolioDocument> = {}) => normalizePortfolio({ assets: [CO], primaryCurrency: 'CAD', trades, ...extra });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const statementOf = (text: string) => { const result = readStatementFile(text); if (result.status !== 'read') throw new Error('not read'); return result.statement; };
const preview = (text: string, start: PortfolioDocument, platformId = 'ibkr') => {
  const onSaved = vi.fn();
  render(<Around start={start}><StatementPreview statement={statementOf(text)} person={{ label: 'Alex', name: 'Alex', aliases: ['Alex'], hasHoldings: true }} platformName="Example" source={{ platformId, platformName: 'Example', owner: 'Alex', method: 'file' }} back="Back" onBack={vi.fn()} onSaved={onSaved} onCancel={vi.fn()} /></Around>);
  return onSaved;
};
/** What is there after a file was loaded, with the bank's rates. */
async function after(text: string, start: PortfolioDocument, platformId = 'ibkr', holdings = false) {
  const statement = statementOf(text);
  const { fresh, periods } = planTrades({ statement, saved: start.trades ?? [], periods: start.tradePeriods ?? [], owner: { label: 'Alex', aliases: ['Alex'] }, platformId });
  return applyHoldingsUpdate(start, { changes: [], trades: { add: await findBankRates(fresh, fetchBankRates), periods }, source: { platformId, platformName: 'Example', owner: 'Alex', method: 'file', ...(statement.asOf ? { asOf: statement.asOf } : {}) }, isSorting: !holdings }).portfolio;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 30, 18), toFake: ['Date'] });
  fetchBankRates.mockImplementation(async (from: string, to: string) => {
    const rates = new Map<string, number>();
    for (let at = Date.parse(from); at <= Date.parse(to); at += 86_400_000) if (![0, 6].includes(new Date(at).getUTCDay())) rates.set(new Date(at).toISOString().slice(0, 10), 1.4);
    return rates;
  });
  vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as MediaQueryList);
  window.scrollTo = vi.fn();
});
afterEach(() => { cleanup(); hideAmounts(false); vi.useRealTimers(); });

const DONE = [trade('a', 'buy', '2024-02-01', 150, 1500, { fee: 10 }), trade('b', 'sell', '2026-03-02', 50, 700, { fee: 5 })];
const LOSS = [trade('a', 'buy', '2024-02-01', 150, 1500), trade('b', 'sell', '2026-03-02', 50, 400)];
const TFSA = trade('t', 'buy', '2026-03-10', 20, 160, { account: 'TFSA' });

describe('the page', () => {
  it('shows a year, the sale behind it and the working, and says what it is', () => {
    render(<Page start={portfolioOf(DONE)} />);
    expect(screen.getByText(/A calculation aid, not tax advice. Check it against your slips./)).toBeInTheDocument();
    const year = screen.getByRole('region', { name: 'Gain or loss in 2026' });
    // 700 − 5 − 1,510 / 150 × 50
    expect(year).toHaveTextContent('$191.67');
    expect(year).not.toHaveTextContent(/worked out|to check/);
    press(/^Example Company\s*Mar 2, 2026/);
    expect(document.body).toHaveTextContent('Selling fees−$5.00Cost−$503.33Gain$191.67');
    press(/^Example Company\s*EXA CAD/);
    const working = screen.getByRole('list', { name: 'The working of Example Company' });
    expect(working).toHaveTextContent('Bought 150');
    expect(working).toHaveTextContent('Then 100 units, $1,006.67, $10.07 each');
    expect(document.body).not.toHaveTextContent(/tax due|tax-loss|harvest/i);
  });

  it('calls nothing a total while a sale waits, and nothing is suggested', async () => {
    render(<Page start={portfolioOf([...LOSS, trade('c', 'sell', '2026-06-01', 10, 150), TFSA], { assets: [asset('Example Company', { ticker: 'TSE:EXA', quantity: 90 })] })} />);
    const year = () => screen.getByRole('region', { name: 'Gain or loss in 2026' });
    expect(year()).toHaveTextContent('1 of 2 sales worked out');
    expect(year()).toHaveTextContent('not a total');
    expect(document.body).toHaveTextContent('−$100.00before this ruleNot complete');
    press(/^Example Company\s*Mar 2, 2026/);
    expect(document.body).toHaveTextContent('Alex bought 20 units on Mar 10, 2026 (TFSA). This loss may be denied');
    press('Answer');
    expect(screen.getAllByRole('radio').every((radio) => radio.getAttribute('aria-checked') === 'false')).toBe(true);
    press('Continue');
    expect(screen.getByRole('alert')).toHaveTextContent('Choose an answer.');
    fireEvent.click(screen.getByRole('radio', { name: 'A part does not count' }));
    type(/The part that does not count/, '40');
    press('Continue');
    expect(screen.getByRole('alert')).toHaveTextContent('Write where the amount comes from.');
    type(/^Note/, 'From my adviser');
    press('Continue');
    expect(document.body).toHaveTextContent('2026, Alex$50.00 (1 of 2 worked out) →to −$10.00');
    press('Save');
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Your answer is saved.'));
    expect(latest.trades!.find(({ id }) => id === 'hand:b')!.answer).toEqual({ is: 'part', amount: 40, note: 'From my adviser', seen: 1 });
    expect(year()).toHaveTextContent('−$10.00');
    press('Undo');
    await waitFor(() => expect(year()).toHaveTextContent('1 of 2 sales worked out'));
    expect(latest.trades!.find(({ id }) => id === 'hand:b')!.answer).toBeUndefined();
  });

  it('leads from a missing purchase to an opening balance, and offers the stored cost only to compare', async () => {
    render(<Page start={portfolioOf([])} />);
    press(/^Example Company\s*EXA CAD/);
    expect(document.body).toHaveTextContent('Nexus has no purchases of this one.');
    fireEvent.click(screen.getAllByRole('button', { name: 'Enter an opening balance' })[0]);
    expect(document.body).toHaveTextContent('For comparison: Nexus has $1,000.00 for the 100 units you hold now.');
    expect(screen.getByLabelText(/What they cost in total/)).toHaveValue('');
    type(/^Day/, '2025-12-31');
    type(/^Units held then/, '100');
    type(/What they cost in total/, '4,120');
    press('Continue');
    expect(document.body).toHaveTextContent('Example Company, Alexnot known →to $41.20');
    press('Back');
    expect(screen.getByLabelText(/^Units held then/)).toHaveValue('100');
    press('Continue');
    press('Save');
    await waitFor(() => expect(latest.taxPools).toEqual([{ owner: 'Alex', security: 'EXA CAD', opening: { day: '2025-12-31', units: 100, cost: 4120 } }]));
    expect(latest.assets).toEqual([CO]);
  });

  it('settles the slips of a fund for several years at once', async () => {
    const fund = asset('Example Bond Fund', { ticker: 'TSE:EXB', assetClass: 'ETF' });
    render(<Page start={portfolioOf([trade('f', 'buy', '2024-02-01', 100, 1000, { security: 'EXB CAD', name: 'Example Bond Fund' })], { assets: [fund] })} />);
    press(/^Example Bond Fund/);
    expect(document.body).toHaveTextContent('is not entered for 2024, 2025 and 2026.');
    press('Enter it, or say there was none');
    type(/Box 42 for 2024/, '50');
    fireEvent.click(screen.getByLabelText('None in 2025'));
    press('Continue');
    expect(document.body).toHaveTextContent('$10.00 →to $9.50');
    press('Save');
    await waitFor(() => expect(latest.taxPools).toEqual([{ owner: 'Alex', security: 'EXB CAD', noCapital: ['2025'] }]));
    expect(latest.trades!.find(({ kind }) => kind === 'capital')).toMatchObject({ day: '2024-12-31', amount: 50 });
    expect(document.body).toHaveTextContent('Return of capital for 2026');
  });

  it('adds one by hand, asks about a twin, and removes it again', async () => {
    render(<Page start={portfolioOf(DONE)} />);
    press('Add one by hand');
    fireEvent.click(screen.getByRole('radio', { name: 'Bought' }));
    fireEvent.change(screen.getByLabelText('Stock or fund'), { target: { value: 'Alex|EXA CAD' } });
    press('Continue');
    expect(screen.getByRole('alert')).toHaveTextContent('Choose the kind of account.');
    type('Account', 'NON_REGISTERED');
    type('Settlement date', '2024-02-02');
    type('Units', '150');
    type('Amount without fee', '1500');
    press('Continue');
    expect(document.body).toHaveTextContent('Is it the same trade?');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.click(screen.getByRole('radio', { name: 'No, add this one too' }));
    press('Save');
    await waitFor(() => expect(latest.trades).toHaveLength(3));
    press(/^Example Company\s*EXA CAD/);
    expect(document.body).toHaveTextContent('The purchases and sales come to 250 units, but Nexus shows 100 in non-registered accounts.');
    press('Remove Bought, Feb 2, 2024');
    press('Save');
    await waitFor(() => expect(latest.trades).toEqual(portfolioOf(DONE).trades));
  });

  it('asks for a split and a move, and looks up missing rates', async () => {
    const usd = { security: 'EXCO USD', name: 'Example Company Inc', currency: 'USD' as const };
    const start = portfolioOf([trade('x', 'buy', '2025-02-03', 50, 1000, usd), trade('e', 'event', '2025-06-02', 50, 0, { ...usd, amount: undefined, note: 'SPLIT 2 FOR 1' })], { assets: [asset('Example Company Inc', { ticker: 'EXCO', currency: 'USD', quantity: 100 })] });
    render(<Page start={start} />);
    press(/^Example Company Inc/);
    press('Look up the rate again');
    await waitFor(() => expect(latest.trades![0].rate).toBe(1.4));
    press('Answer');
    fireEvent.click(screen.getByRole('radio', { name: 'A split or consolidation' }));
    type(/New units for each old one/, '2');
    press('Continue');
    expect(document.body).toHaveTextContent('Example Company Inc, Alexnot known →to $14.00');
  });

  it('hides amounts and units everywhere, in sentences too', () => {
    hideAmounts(true);
    render(<Page start={portfolioOf([...LOSS, TFSA])} />);
    press(/^Example Company\s*Mar 2, 2026/);
    expect(document.body.textContent).not.toMatch(/100\.00|bought 20 units|1,000/);
    press('Answer');
    expect(document.body.textContent).not.toMatch(/bought 20 units/);
  });

  it('shows one person, and people apart', () => {
    const start = portfolioOf([...DONE, trade('s', 'buy', '2024-02-01', 10, 100, { owner: 'Sam' }), trade('s2', 'sell', '2026-02-01', 10, 130, { owner: 'Sam' })], { assets: [CO, asset('Savings', { owner: 'Sam', assetClass: 'Cash', accountType: undefined })] });
    const { unmount } = render(<Page start={start} />);
    expect(screen.getByRole('region', { name: 'Gain or loss in 2026' })).toHaveTextContent(/Alex, gain or loss.*Sam, gain or loss/);
    unmount();
    render(<Page start={start} person="Sam" />);
    expect(screen.getByRole('region', { name: 'Gain or loss in 2026' })).toHaveTextContent('$30.00');
    expect(screen.queryByText(/Mar 2, 2026/)).not.toBeInTheDocument();
  });
});

describe('a file in Update', () => {
  const record = (asOf: number): SourceRecord => ({ platformId: 'ibkr', platformName: 'Interactive Brokers', owner: 'Alex', method: 'file', updatedAt: asOf, asOf });
  const HELD = asset('EXAMPLE COMPANY INC', { ticker: 'EXCO', currency: 'USD', quantity: 100, holdingPlatform: 'Interactive Brokers' });

  it('an older year leaves the holdings alone, and says first which sales are known with it', async () => {
    let start = normalizePortfolio({ assets: [HELD], primaryCurrency: 'CAD', sources: [record(Date.parse('2026-12-28T12:00:00Z'))] });
    start = await after(flexYear[2025](), await after(flexYear[2024](), start));
    const onSaved = preview(flexYear[2023](), start);
    expect(document.body).toHaveTextContent('That is older than what Nexus has, so your holdings stay as they are.');
    await waitFor(() => expect(screen.queryByText(/Looking up/)).not.toBeInTheDocument());
    // The 40 units of 2023 were missing, so nothing was worked out before. (3,119 × 1.4) − 30 × (2,501 + 8,003.4) × 1.4 / 140
    expect(document.body).toHaveTextContent('2024, Alexnot known →to $1,215.28');
    expect(document.body).toHaveTextContent('2025, Alexnot known →to −$238.91');
    press('Apply 1 change');
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(latest.assets).toEqual(start.assets);
    expect(latest.sources).toEqual(start.sources);
    expect(latest.trades!.length).toBe(start.trades!.length + 1);
    expect(latest.trades![0].rate).toBe(1.4);
  });

  it('shows by how much an older trade changes a year that was complete', async () => {
    const held = { ...HELD, quantity: 70 };
    const start = await after(flexYear[2024](), normalizePortfolio({ assets: [held], primaryCurrency: 'CAD', sources: [record(Date.parse('2026-12-28T12:00:00Z'))] }));
    preview(flexTrades({ account: 'U0000010', alias: 'Second Margin', from: '2024-01-01', to: '2024-12-31', trades: [{ day: '2024-02-05', settled: '2024-02-07', symbol: 'EXCO', units: 40, price: 60 }, { day: '2024-11-04', settled: '2024-11-05', side: 'SELL', symbol: 'EXCO', units: 40, price: 90 }] }), start);
    // 30 units cost 2,401.02 before, and 30 × (8,003.4 + 2,400) / 140 = 2,229.30 with the older purchase.
    await waitFor(() => expect(document.body).toHaveTextContent('EXAMPLE COMPANY INC, Sep 17, 2024$1,005.17 →to $1,245.58'));
    expect(document.body).toHaveTextContent('2024, Alex$1,005.17 →to $2,124.22');
    expect(document.body).toHaveTextContent(/Average cost of one unitEXAMPLE COMPANY INC, Alex\$112\.05 →to \$104\.03/);
  });

  it('can still compare the holdings with the older file', async () => {
    preview(flexYear[2024](), normalizePortfolio({ assets: [HELD], primaryCurrency: 'CAD', sources: [record(Date.parse('2026-12-28T12:00:00Z'))] }));
    expect(screen.queryByText('Changed')).not.toBeInTheDocument();
    press('Compare the holdings with this older file too');
    await waitFor(() => expect(screen.getByText('Changed')).toBeInTheDocument());
  });

  it('a purchase in a TFSA opens a loss that was settled', async () => {
    const start = await after(flexYear[2025](), await after(flexYear[2024](), await after(flexYear[2023](), normalizePortfolio({ assets: [HELD], primaryCurrency: 'CAD' }))));
    preview(wealthsimpleTrades(), start, 'wealthsimple');
    await waitFor(() => expect(document.body).toHaveTextContent('EXAMPLE COMPANY INC, Apr 8, 2025−$238.91 →to not known'));
  });

  it('asks which kind of account it is, and counts only what is not registered', async () => {
    preview(flexTrades({ alias: 'Second', from: '2024-01-01', to: '2024-12-31', trades: [{ day: '2024-02-05', settled: '2024-02-07', symbol: 'EXCO', units: 100, price: 60 }] }), normalizePortfolio({ assets: [HELD], primaryCurrency: 'CAD' }));
    await waitFor(() => expect(document.body).toHaveTextContent('No gain, loss or average cost changes.'));
    expect(document.body).toHaveTextContent('Second does not say.');
    fireEvent.click(screen.getByRole('radio', { name: 'Non-registered' }));
    await waitFor(() => expect(document.body).toHaveTextContent('EXAMPLE COMPANY INC, Alexnot known →to $84.00'));
    fireEvent.click(screen.getByRole('radio', { name: 'TFSA' }));
    await waitFor(() => expect(document.body).toHaveTextContent('No gain, loss or average cost changes.'));
  });

  it('says when a report has no purchases, and saves without rates when the bank does not answer', async () => {
    fetchBankRates.mockRejectedValue(new Error('offline'));
    const onSaved = preview(flexYear[2024](), normalizePortfolio({ assets: [HELD], primaryCurrency: 'CAD' }));
    await waitFor(() => expect(document.body).toHaveTextContent('Some days have no exchange rate yet.'));
    press(/^Apply/);
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(latest.trades!.some(({ rate }) => rate)).toBe(false);
    cleanup();
    preview(flexTrades({ from: '2026-01-01', to: '2026-12-29', hasTrades: false }), normalizePortfolio({ assets: [HELD], primaryCurrency: 'CAD' }));
    expect(document.body).toHaveTextContent('no purchases or sales in it.');
  });
});

describe('beside the holding', () => {
  function Panel({ start }: { start: PortfolioDocument }) {
    useFake(start);
    const household = useHousehold('CAD', 'Everyone');
    return <HoldingDetails openKey={CO.id} onKey={vi.fn()} household={household} holdings={household.all} total={1} currency="CAD" onEdit={vi.fn()} onOpenUpdate={vi.fn()} onOpenAverageCost={actions.onBack} />;
  }
  it('both costs only when the one for tax is complete', () => {
    render(<Panel start={portfolioOf(DONE)} />);
    expect(document.body).toHaveTextContent('Average cost for tax: $10.07 a unit. Nexus uses $10.00 for your gain.');
    cleanup();
    render(<Panel start={portfolioOf(LOSS.slice(0, 1))} />);
    expect(document.body).not.toHaveTextContent('Nexus uses');
    press('Average cost for tax');
    expect(actions.onBack).toHaveBeenCalled();
  });
});

describe('the files to save', () => {
  const result = (trades: Trade[]) => workOut({ trades, periods: [], pools: [], assets: [CO], personOf: (owner) => owner, today: '2026-12-30' });
  it('rows add up to the last line, which is a total only when it is one', () => {
    const lines = salesCsv(result(DONE).gains).split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain('700.00,5.00,503.33,191.67,0.00,191.67,Worked out');
    expect(lines[2]).toMatch(/^Total,/);
    const open = salesCsv(result([...LOSS, TFSA]).gains).split('\r\n');
    expect(open[1]).toContain('400.00,0.00,500.00,-100.00,,,Not complete');
    expect(open[2]).toMatch(/^Not a total: 0 of 1 worked out/);
  });
  it('the working names the rate, its day and where it is from', () => {
    const csv = workingCsv(result([trade('u', 'buy', '2024-02-03', 100, 1000, { currency: 'USD', rate: 1.35, rateDay: '2024-02-02', name: '=1+1' })]).pools);
    expect(csv).toContain('1000,,USD,1.35,2024-02-02,Bank of Canada,1350.00,100,1350.00,13.5');
    expect(csv).not.toMatch(/,=1\+1/);
  });
});
