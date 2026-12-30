import { describe, expect, it } from 'vitest';
import { parseInitialViewFromQuery } from './lib/appNavigation';

describe('App query parsing', () => {
  it('opens Update for the address that Upstox and Splitwise send people back to', () => {
    const parsed = parseInitialViewFromQuery('http://localhost:3000/?view=settings&section=integrations&splitwise=success');

    expect(parsed).toEqual({ view: 'sources', settingsSection: undefined });
  });

  it('falls back to dashboard for unknown values', () => {
    const parsed = parseInitialViewFromQuery('http://localhost:3000/?view=unknown&section=pricing');

    expect(parsed.view).toBe('dashboard');
    expect(parsed.settingsSection).toBeUndefined();
  });

  it('redirects the legacy accounts view into Settings', () => {
    const parsed = parseInitialViewFromQuery('http://localhost:3000/?view=accounts');

    expect(parsed.view).toBe('settings');
    expect(parsed.settingsSection).toBe('accounts-limits');
  });

  it('opens the tab with the AI key from the link in AI errors', () => {
    expect(parseInitialViewFromQuery('http://localhost/?view=settings&section=price-providers')).toEqual({
      view: 'settings',
      settingsSection: 'price-providers',
    });
  });
});
