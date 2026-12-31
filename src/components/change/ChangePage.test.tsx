// @vitest-environment happy-dom
import React, { useState } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import type { Asset } from '../../store/db';
import { takeBase } from '../../lib/changeParts';
import type { MonthParts, OwnerParts } from '../../lib/changeParts';
import { hideAmounts } from '../../lib/hideAmounts';
import { useHousehold } from '../view/useHousehold';
import { ChangeLine } from './ChangeLine';
import { ChangePage } from './ChangePage';

const store = vi.hoisted(() => ({ value: {} as Record<string, unknown>, isSample: false }));
vi.mock('../../store/PortfolioContext', () => ({ usePortfolio: () => store.value }));
vi.mock('../../lib/samplePortfolio', () => ({ useSampleMode: () => ({ isSampleMode: store.isSample, sampleData: { assets: store.value.assets, rates: store.value.rates }, disableSampleMode: vi.fn() }) }));
vi.mock('../sources/useSources', () => ({ useSources: () => ({ people: [], rows: [], personFor: (name: string) => ({ name }), isWaiting: () => false }) }));

const NOW = Date.UTC(2027, 1, 12, 18);
const rates = { USD: 1, CAD: 1.4, INR: 84 };
const make = (id: string, extra: Partial<Asset> = {}): Asset => ({ id, name: `Example ${id}`, quantity: 10, costBasis: 800, currentPrice: 100, currency: 'CAD', owner: 'Alex', country: 'Canada', assetClass: 'Stocks', holdingPlatform: 'Example Broker', autoUpdate: false, ...extra });
const three = (amount: number): [number, number, number] => [amount, amount / 1.4, amount * 60];
const parts = (owner: string, more: Partial<Record<'money' | 'growth' | 'exchange' | 'paid' | 'edited', number>>): OwnerParts => ({ owner, money: three(more.money ?? 0), growth: three(more.growth ?? 0), exchange: three(more.exchange ?? 0), ...(more.paid ? { paid: three(more.paid) } : {}), unknown: more.edited ? { edited: three(more.edited) } : {} });
const assets = [make('one'), make('two', { owner: 'Sam', country: 'India', currentPrice: 200 })];
const months: MonthParts[] = [
  { month: '2026-12', since: '2026-12-05', until: '2026-12-31', owners: [parts('Alex', { growth: 20 })] },
  { month: '2027-01', since: '2026-12-31', until: '2027-01-20', owners: [parts('Alex', { money: 500, growth: -40, paid: 12 }), parts('Sam', { exchange: 7, edited: -30 })] },
  { month: '2027-02', since: '2027-01-20', until: '2027-02-11', owners: [parts('Alex', { money: 100 })] },
];
const put = (more: Record<string, unknown> = {}) => {
  const before = assets.map((asset) => ({ ...asset, currentPrice: asset.currentPrice! - 1 }));
  store.value = { assets, rates, sources: [], portfolios: [], primaryCurrency: 'CAD', holdingsUpdates: [], changeMonths: months, changeBase: { ...takeBase(before, rates, 'CAD', [], NOW - 86_400_000) }, ...more };
};
const onBack = vi.fn();
function Page(props: Partial<React.ComponentProps<typeof ChangePage>>) {
  const [person, setPerson] = useState('Everyone');
  return <ChangePage onBack={onBack} person={person} onPerson={setPerson} currency="CAD" onCurrency={vi.fn()} {...props} />;
}
const Line = () => <ChangeLine household={useHousehold('CAD', 'Everyone')} currency="CAD" onOpen={onBack} />;
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const sum = () => within(screen.getByRole('region', { name: 'Why your total changed' }));
const amountOf = (label: string) => sum().getByText(label).closest('div')!.querySelector('dd')!.textContent;

beforeEach(() => { vi.useFakeTimers({ now: NOW, toFake: ['Date'] }); vi.clearAllMocks(); store.isSample = false; hideAmounts(false); put(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('New money or growth', () => {
  it('is one line on Home, and nothing before there is a day to compare with', () => {
    render(<Line />);
    fireEvent.click(screen.getByRole('button', { name: /\+\$120 this month/ }));
    expect(onBack).toHaveBeenCalled();
    cleanup();
    for (const more of [{ changeBase: null, changeMonths: [] }, { changeBase: undefined, changeMonths: undefined }, { rates: null }]) {
      put(more);
      expect(render(<Line />).container).toBeEmptyDOMElement();
      cleanup();
    }
    put();
    store.isSample = true;
    expect(render(<Line />).container).toBeEmptyDOMElement();
  });

  it('adds up from the total then to the total Home shows, with what changed since the last saved day', () => {
    render(<Page />);
    expect(sum().getByText('Since you last opened Nexus before this period, on January 20, 2027.')).toBeInTheDocument();
    expect([amountOf('Total then'), amountOf('Money added'), amountOf('Growth'), amountOf('Total now')]).toEqual(['$2,880.00', '+$100.00', '▲+$20.00', '$3,000.00']);
    expect(sum().queryByText('Not known')).not.toBeInTheDocument();
    press('This year');
    expect(sum().getByText('Since December 31, 2026.')).toBeInTheDocument();
    expect([amountOf('Total then'), amountOf('Money added'), amountOf('Growth'), amountOf('Dividends'), amountOf('Exchange rates'), amountOf('Not known')]).toEqual(['$2,431.00', '+$600.00', '▼−$20.00', '▲+$12.00', '▲+$7.00', '−$30.00']);
    expect(sum().getByText('Units, balances or holdings you changed yourself')).toBeInTheDocument();
    press('12 months');
    expect(sum().getByText('Only since December 5, 2026. Nexus does not know this for earlier days.')).toBeInTheDocument();
  });

  it('counts one person like Home does', () => {
    render(<Page />);
    press('This year');
    press('Sam');
    expect([amountOf('Total then'), amountOf('Growth'), amountOf('Not known'), amountOf('Total now')]).toEqual(['$2,013.00', '▲+$10.00', '−$30.00', '$2,000.00']);
  });

  it('names dividends that never arrived in Nexus below the sum, and not in it', () => {
    const dividend = { id: 'a', name: 'Example one', owner: 'Alex', day: '2027-01-08', currency: 'CAD', amount: 40 };
    put({ dividends: [dividend, { ...dividend, id: 'b', amount: 500, reinvested: true }, { ...dividend, id: 'c', day: '2026-12-31', amount: 70 }] });
    render(<Page />);
    expect(sum().queryByText(/Also paid out/)).not.toBeInTheDocument();
    press('This year');
    expect(sum().getByText(/Also paid out to you/)).toHaveTextContent('$28.00 in dividends');
    expect(amountOf('Total now')).toBe('$3,000.00');
  });

  it('says when it starts, and still shows what today’s total is made of', () => {
    put({ changeBase: null, changeMonths: [] });
    render(<Page />);
    expect(sum().getByText(/starts with the next day you open Nexus/)).toBeInTheDocument();
    const bought = within(screen.getByRole('region', { name: 'Since you bought' }));
    expect(bought.getByText('What you paid').closest('div')).toHaveTextContent('$1,600');
    fireEvent.change(bought.getByLabelText('Country'), { target: { value: 'India' } });
    expect(bought.getByText('What you paid').closest('div')).toHaveTextContent('$800');
  });

  it('opens at that part from Advanced, and hides amounts', () => {
    hideAmounts(true);
    render(<Page isAtBought back="Advanced" />);
    expect(screen.getByRole('heading', { name: 'Since you bought' })).toHaveFocus();
    expect(document.body.textContent).not.toMatch(/3,000|1,600/);
    press('Advanced');
    expect(onBack).toHaveBeenCalled();
  });
});
