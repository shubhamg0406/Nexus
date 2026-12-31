// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectedAccountsProvider, useConnectedAccounts } from './ConnectedAccountsContext';

const { mockAuthUser } = vi.hoisted(() => ({
  mockAuthUser: { uid: 'uid-1' },
}));

vi.mock('./AuthContext', () => ({
  useAuth: vi.fn(() => ({ user: mockAuthUser })),
}));

vi.mock('../lib/connectedAccountsApi', () => ({
  getUpstoxConnectionStatus: vi.fn(),
  getUpstoxHoldings: vi.fn(),
  disconnectUpstoxConnection: vi.fn(),
  startUpstoxConnectFlow: vi.fn(),
  saveConnectedHoldingOverride: vi.fn(),
}));

function Harness() {
  const { upstox, connectUpstox } = useConnectedAccounts();
  return (
    <div>
      <div data-testid="status">{upstox?.status || 'none'}</div>
      <button onClick={() => connectUpstox('sources')}>connect</button>
    </div>
  );
}

describe('ConnectedAccountsContext', () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(async () => {
    vi.clearAllMocks();
    const api = await import('../lib/connectedAccountsApi');
    vi.mocked(api.getUpstoxConnectionStatus).mockResolvedValue({
      provider: 'upstox',
      status: 'disconnected',
      displayName: 'Upstox',
      accounts: [],
      holdingsSummary: {
        totalMarketValueByCurrency: [],
        totalHoldingsCount: 0,
        totalPositionsCount: 0,
      },
    });
    vi.mocked(api.getUpstoxHoldings).mockResolvedValue([]);
    vi.mocked(api.startUpstoxConnectFlow).mockResolvedValue(undefined);
  });

  it('loads disconnected state and can move to connecting state', async () => {
    const user = userEvent.setup();

    render(
      <ConnectedAccountsProvider>
        <Harness />
      </ConnectedAccountsProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('disconnected');
    });

    await user.click(screen.getByText('connect'));
    expect(screen.getByTestId('status').textContent).toBe('connecting');
    const api = await import('../lib/connectedAccountsApi');
    expect(vi.mocked(api.startUpstoxConnectFlow)).toHaveBeenCalledWith('sources');
  });

  it('shows disconnected fallback when fetch fails and no prior state', async () => {
    const api = await import('../lib/connectedAccountsApi');
    vi.mocked(api.getUpstoxConnectionStatus).mockRejectedValue(new Error('Failed to fetch'));
    vi.mocked(api.getUpstoxHoldings).mockRejectedValue(new Error('Failed to fetch'));

    render(
      <ConnectedAccountsProvider>
        <Harness />
      </ConnectedAccountsProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('status').textContent).toBe('disconnected');
    });
  });
});
