import { describe, expect, it } from 'vitest';
import { parseInitialViewFromQuery } from './lib/appNavigation';

describe('App query parsing', () => {
  it('opens Update for the address that Upstox and Splitwise send people back to', () => {
    const parsed = parseInitialViewFromQuery('http://localhost:3000/?view=settings&section=integrations&splitwise=success');

    expect(parsed).toEqual({ view: 'sources' });
  });

  it('falls back to dashboard for unknown values', () => {
    const parsed = parseInitialViewFromQuery('http://localhost:3000/?view=unknown&section=pricing');

    expect(parsed.view).toBe('dashboard');
    expect(parsed.settingsPage).toBeUndefined();
  });

  it('redirects the legacy accounts view into Settings', () => {
    const parsed = parseInitialViewFromQuery('http://localhost:3000/?view=accounts');

    expect(parsed.view).toBe('settings');
    expect(parsed.settingsPage).toBe('contribution-room');
  });

  it('opens the tab with the AI key from the link in AI errors', () => {
    expect(parseInitialViewFromQuery('http://localhost/?view=settings&section=price-providers')).toEqual({
      view: 'settings',
      settingsPage: 'keys',
    });
  });

  it('opens the list without a section, and the new place for every older one', () => {
    const page = (address: string) => parseInitialViewFromQuery(`http://localhost/?${address}`).settingsPage;
    expect(page('view=settings')).toBeUndefined();
    expect(['household', 'manage-members', 'workspace', 'preferences', 'data-management', 'cloud-sync', 'price-updates', 'asset-classes-overview', 'made-up'].map((name) => page(`view=settings&section=${name}`)))
      .toEqual(['people', 'people', 'people', 'currency', 'backup', 'backup', 'price-sources', 'asset-types', undefined]);
    expect(['view=charts', 'view=settings&section=estimate', 'view=change'].map((address) => parseInitialViewFromQuery(`http://localhost/?${address}`))).toEqual([{ view: 'change', isAtBought: true }, { view: 'change', isAtBought: true }, { view: 'change' }]);
  });
});
