// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_PRICE_PROVIDER_SETTINGS } from '../lib/api';
import type { Asset } from '../store/db';
import { TickerRepairModal } from './TickerRepairModal';

const updateAsset = vi.hoisted(() => vi.fn());
vi.mock('../store/PortfolioContext', () => ({
  usePortfolio: () => ({ updateAsset, priceProviderSettings: DEFAULT_PRICE_PROVIDER_SETTINGS, rates: { USD: 1, CAD: 1.4, INR: 85 } }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('prices an uncertain fund only after the user picks the plan', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: false,
    status: 404,
    json: async () => ({
      error: 'Confirm which fund this is', provider: 'amfi', currency: 'INR', normalizedTicker: 'MUTF_IN:SAMP_FUND_1',
      candidates: [
        { schemeCode: '900001', name: 'Sample Fund - Direct Plan - Growth', nav: 50, date: '28-Dec-2026' },
        { schemeCode: '900002', name: 'Sample Fund - Regular Plan - Growth', nav: 45, date: '28-Dec-2026', asOf: 1000 },
      ],
    }),
  }));
  const asset: Asset = {
    id: 'sample', name: 'Sample Fund', ticker: 'MUTF_IN:SAMP_FUND_1', quantity: 1, costBasis: 40, currency: 'INR',
    owner: 'Demo User', country: 'India', assetClass: 'Mutual Funds', autoUpdate: false, currentPrice: 41,
  };
  render(<TickerRepairModal asset={asset} open onOpenChange={() => {}} />);

  fireEvent.click(screen.getByRole('button', { name: /check quote/i }));
  const regular = await screen.findByRole('button', { name: /Regular Plan/ });
  expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);

  fireEvent.click(regular);
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(updateAsset).toHaveBeenCalledWith(expect.objectContaining({
    ticker: 'AMFI:900002', currentPrice: 45, priceProvider: 'amfi', priceSourceCurrency: 'INR',
    // The day of the NAV, not the day it was picked.
    priceAsOf: 1000,
  })));
});
