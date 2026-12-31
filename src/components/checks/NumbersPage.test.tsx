// @vitest-environment happy-dom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import type { Asset } from '../../store/db';
import { hideAmounts } from '../../lib/hideAmounts';
import { markNumber } from '../../lib/numberChecks';
import type { RightNumber } from '../../lib/numberChecks';
import { useHousehold } from '../view/useHousehold';
import { NumbersLine } from './NumbersLine';
import { NumbersPage } from './NumbersPage';

const store = vi.hoisted(() => ({ value: {} as Record<string, unknown>, isSample: false }));
vi.mock('../../store/PortfolioContext', () => ({ usePortfolio: () => store.value }));
vi.mock('../../store/ConnectedAccountsContext', () => ({ useConnectedAccounts: () => ({ upstoxHoldings: [] }) }));
vi.mock('../../lib/samplePortfolio', () => ({ useSampleMode: () => ({ isSampleMode: store.isSample, sampleData: { assets: store.value.assets, rates: store.value.rates }, disableSampleMode: vi.fn() }) }));
vi.mock('../sources/useSources', () => ({ useSources: () => ({ people: [], rows: [], personFor: (name: string) => ({ name }), isWaiting: () => false }) }));
vi.mock('../TickerRepairModal', () => ({ TickerRepairModal: ({ asset, open }: { asset?: Asset; open: boolean }) => (open ? <p>Repair {asset?.name}</p> : null) }));

const now = Date.now();
const make = (name: string, extra: Partial<Asset> = {}): Asset => ({ id: name, name, ticker: `NASDAQ:${name}`, quantity: 5, costBasis: 400, currentPrice: 100, currency: 'USD', owner: 'Alex', country: 'Canada', assetClass: 'Stocks', holdingPlatform: 'Example Broker', autoUpdate: true, priceAsOf: now, priceCheckedAt: now, ...extra });
const actions = { onBack: vi.fn(), onEditAsset: vi.fn(), onOpenUpdate: vi.fn(), onPerson: vi.fn(), onCurrency: vi.fn() };
const Line = () => <NumbersLine household={useHousehold('CAD', 'Everyone')} onOpen={actions.onBack} />;
const page = () => <NumbersPage {...actions} person="Everyone" currency="CAD" />;
const put = (assets: Asset[]) => {
  let marks: RightNumber[] = [];
  store.value = { assets, rates: { USD: 1, CAD: 1.37, INR: 84 }, sources: [], portfolios: [], rightNumbers: marks };
  store.value.sayNumberIsRight = async (mark: RightNumber, isRight: boolean) => { marks = markNumber(marks, mark, isRight); store.value = { ...store.value, rightNumbers: marks }; };
};
const press = async (name: string) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); }); };

beforeEach(() => { vi.clearAllMocks(); store.isSample = false; hideAmounts(false); });
afterEach(cleanup);

describe('Numbers to check', () => {
  it('is one line on Home, and nothing when all is fine', () => {
    put([make('GOOD')]);
    const { container, unmount } = render(<Line />);
    expect(container).toBeEmptyDOMElement();
    unmount();
    put([make('ZERO', { currentPrice: 0 }), make('COST', { costBasis: 0.4 })]);
    render(<Line />);
    fireEvent.click(screen.getByRole('button', { name: '2 numbers to check' }));
    expect(actions.onBack).toHaveBeenCalled();
    cleanup();
    store.isSample = true;
    expect(render(<Line />).container).toBeEmptyDOMElement();
  });

  it('gives each the one step that settles it', async () => {
    put([make('ZERO', { currentPrice: 0 }), make('COST', { costBasis: 0.4 }), make('ONE'), make('TWO', { ticker: 'NASDAQ:ONE' })]);
    render(page());
    await press('Check the ticker, ZERO');
    expect(screen.getByText('Repair ZERO')).toBeInTheDocument();
    await press('Check the cost, COST');
    expect(actions.onEditAsset).toHaveBeenCalledWith(expect.objectContaining({ id: 'COST' }));
    await press('Open this one, TWO');
    expect(screen.getByRole('dialog')).toHaveTextContent('Delete');
  });

  it('takes one off the list, with Undo and a way back', async () => {
    put([make('COST', { costBasis: 0.4 })]);
    const { rerender } = render(page());
    await press('This is right, COST');
    rerender(page());
    expect(screen.getByText('Nothing looks wrong.')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'You said these are right' })).toHaveTextContent('COST');
    await press('Undo');
    rerender(page());
    expect(screen.getByRole('button', { name: 'This is right, COST' })).toBeInTheDocument();
    await press('This is right, COST');
    rerender(page());
    await press('Check again, COST');
    rerender(page());
    expect(screen.getByRole('button', { name: 'This is right, COST' })).toBeInTheDocument();
  });

  it('says so when it could not be saved', async () => {
    put([make('COST', { costBasis: 0.4 })]);
    store.value.sayNumberIsRight = async () => { throw new Error('You are offline.'); };
    render(page());
    await press('This is right, COST');
    expect(screen.getByRole('status')).toHaveTextContent('You are offline.');
    expect(screen.getByRole('button', { name: 'This is right, COST' })).toBeEnabled();
  });

  it('hides its numbers with the other amounts', () => {
    put([make('COST', { costBasis: 0.4 })]);
    hideAmounts(true);
    render(page());
    expect(document.body).not.toHaveTextContent('100');
  });
});
