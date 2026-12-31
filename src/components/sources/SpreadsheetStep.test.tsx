// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Asset } from '../../store/db';
import { exampleList } from '../../lib/holdingsCsv';

const spies = vi.hoisted(() => ({ apply: vi.fn(async () => ({})) }));
const state = vi.hoisted(() => ({ assets: [] as object[] }));
vi.mock('../../store/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'me', email: 'alex@example.com' } }) }));
vi.mock('../../store/PortfolioContext', () => ({
  usePortfolio: () => ({ savedAssets: state.assets, assets: state.assets, sources: [], rates: { USD: 1, CAD: 1.4, INR: 85 }, sharedIntegrationMembers: [], applyHoldingsUpdate: spies.apply, openTestPortfolio: vi.fn() }),
}));
vi.mock('../../store/SplitwiseContext', () => ({ useSplitwise: () => ({ status: 'disconnected', summary: null }) }));
vi.mock('../../store/ConnectedAccountsContext', () => ({ useConnectedAccounts: () => ({ upstox: null, upstoxHoldings: [] }) }));

import { SpreadsheetStep } from './SpreadsheetStep';

const people = ['Alex', 'Sam'].map((name) => ({ label: name, name, aliases: [name], hasHoldings: true }));
const kept: Asset = { id: 'k', name: 'Rupee fund', quantity: 2, costBasis: 20, currentPrice: 12, currency: 'INR', owner: 'Alex', country: 'India', assetClass: 'Mutual Funds', autoUpdate: false };
const choose = async (name: string, text: string) => {
  render(<SpreadsheetStep people={people} onBack={vi.fn()} onSaved={vi.fn()} />);
  await userEvent.upload(screen.getByLabelText('Excel or CSV file'), new File([text], name, { type: 'text/csv' }), { applyAccept: false });
};
afterEach(cleanup);
beforeEach(() => { vi.clearAllMocks(); state.assets = [kept]; });

it('shows what a Canadian CSV adds, without calling Indian holdings missing', async () => {
  await choose('canada_holdings_example.csv', exampleList('Canada'));
  expect(await screen.findByText(/Example Canada ETF/)).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/Rupee fund|₹/);
  expect(spies.apply).not.toHaveBeenCalled();
});

it('asks for the country when the file does not say it', async () => {
  await choose('list.csv', 'Owner,Holding Name,Type,Qty,Purchase Value,Current Value\nAlex,Plain fund,Mutual Funds,2,20,24');
  await screen.findByRole('heading', { name: 'Which holdings are these?' });
  await userEvent.click(screen.getByRole('radio', { name: 'Indian, in rupees' }));
  expect(await screen.findByText(/Plain fund/)).toBeTruthy();
});

it('says what is wrong with an empty or another list', async () => {
  await choose('canada_holdings_template.csv', 'Purchase Date,Owner,Holding Name,Ticker,Type,Holding Platform,Comments,Qty,Avg Purchase Price,Purchase Value,Current Price,Current Value,US or CAD\n');
  await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/no holdings|does not look like/));
  cleanup();
  await choose('contacts canada.csv', 'Name,Phone,City\nA,1,X\nB,2,Y');
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('does not look like'));
});
