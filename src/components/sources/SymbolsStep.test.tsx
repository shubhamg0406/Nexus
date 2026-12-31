// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Asset } from '../../store/db';

const [RIVER, HILL] = ['INE000X01011', 'INE000Y01019'];
const state = vi.hoisted(() => ({ assets: [] as unknown[], upstox: null as unknown, apply: vi.fn(), find: vi.fn() }));
vi.mock('../../store/PortfolioContext', () => ({ usePortfolio: () => ({ savedAssets: state.assets, sharedIntegrationMembers: [], applyHoldingsUpdate: state.apply }) }));
vi.mock('../../store/ConnectedAccountsContext', () => ({ useConnectedAccounts: () => ({ upstox: state.upstox }) }));
vi.mock('../../lib/connectedAccountsApi', () => ({ findIndianSymbols: state.find }));

import { SymbolsStep } from './SymbolsStep';

const asset = (id: string, isin: string): Asset => ({ id, name: id, quantity: 1, costBasis: 1, currency: 'INR', owner: 'Asha', country: 'India', assetClass: 'Equity', autoUpdate: false, statementIds: [`isin:${isin}`] });
const onSaved = vi.fn();
const open = () => render(<SymbolsStep people={[]} back="Update" onBack={vi.fn()} onSaved={onSaved} />);

beforeEach(() => {
  Object.assign(state, { assets: [asset('River Works', RIVER), asset('Hill Power', HILL)], upstox: { status: 'connected', connectedAt: 1 } });
  state.apply.mockReset().mockResolvedValue({});
  state.find.mockReset().mockResolvedValue([{ isin: RIVER, ticker: 'NSE:RIVER', name: 'RIVER WORKS LTD' }]);
  onSaved.mockReset();
});
afterEach(cleanup);

it('suggests what was found, asks for the rest, and saves all of it with one confirmation', async () => {
  open();
  expect(await screen.findByText('NSE RIVER')).toBeTruthy();
  expect(state.find).toHaveBeenCalledWith([HILL, RIVER]);
  expect(state.apply).not.toHaveBeenCalled();
  await userEvent.type(screen.getByLabelText('Symbol of Hill Power'), '50');
  expect(screen.getByText('Use an NSE symbol or a six-digit BSE number.')).toBeTruthy();
  await userEvent.type(screen.getByLabelText('Symbol of Hill Power'), '0002');
  await userEvent.click(screen.getByRole('button', { name: 'Save 2 symbols' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  const [{ changes, isSorting }] = state.apply.mock.calls[0];
  expect(isSorting).toBe(true);
  expect(changes.map(({ after }: { after: Asset }) => after.ticker)).toEqual(['BOM:500002', 'NSE:RIVER']);
});

it('leaves out a suggestion that is not ticked', async () => {
  open();
  await userEvent.click(await screen.findByRole('checkbox'));
  expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
});

it.each([null, { status: 'disconnected' }, { status: 'error' }])('without an own Upstox (%o), looks nothing up and does not mention it', async (upstox) => {
  state.upstox = upstox;
  const { container } = open();
  expect(screen.getByLabelText('Symbol of River Works')).toBeTruthy();
  expect(screen.getByRole('button', { name: `Copy ISIN ${RIVER}` })).toBeTruthy();
  expect(state.find).not.toHaveBeenCalled();
  expect(container.textContent).not.toMatch(/upstox/i);
});

it('still lets the symbols be typed when the list does not answer', async () => {
  state.find.mockRejectedValue(new Error('The list of symbols did not answer.'));
  open();
  expect((await screen.findByRole('alert')).textContent).toContain('did not answer');
  expect(screen.getByLabelText('Symbol of River Works')).toBeTruthy();
});
