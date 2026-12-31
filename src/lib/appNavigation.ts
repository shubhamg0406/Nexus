export const SETTINGS_PAGES = [
  'people', 'contribution-room', 'currency', 'backup', 'appearance', 'help', 'delete-account',
  'advanced', 'keys', 'price-sources', 'asset-types', 'estimate', 'checks', 'history', 'storage', 'this-device',
] as const;
export type SettingsPage = typeof SETTINGS_PAGES[number];

/** Names of the older parts of Settings. Links and the guided setup still use them. */
const OLDER: Record<string, SettingsPage> = {
  household: 'people', 'manage-members': 'people', workspace: 'people', 'accounts-limits': 'contribution-room', preferences: 'currency',
  'data-management': 'backup', 'cloud-sync': 'backup', 'price-providers': 'keys', 'price-updates': 'price-sources', 'asset-classes-overview': 'asset-types',
};

export const settingsPageOf = (section: string | null | undefined): SettingsPage | undefined => SETTINGS_PAGES.find((page) => page === section) ?? (section ? OLDER[section] : undefined);

export type ParsedInitialView = {
  view: 'dashboard' | 'dividends' | 'average-cost' | 'numbers' | 'assets' | 'sources' | 'settings' | 'setup';
  settingsPage?: SettingsPage;
};

export function parseInitialViewFromQuery(href?: string): ParsedInitialView {
  if (!href && typeof window === 'undefined') return { view: 'dashboard' };
  const url = new URL(href || window.location.href, 'http://localhost');
  const view = url.searchParams.get('view');
  const section = url.searchParams.get('section');
  if (view === 'accounts') return { view: 'settings', settingsPage: 'contribution-room' };
  if (view === 'charts') return { view: 'settings', settingsPage: 'estimate' };
  if (view === 'settings') {
    // Connections were a part of Settings. Upstox and Splitwise still send people back to that address.
    return section === 'integrations' ? { view: 'sources' } : { view, settingsPage: settingsPageOf(section) };
  }
  return { view: view === 'assets' || view === 'dividends' || view === 'average-cost' || view === 'numbers' || view === 'sources' || view === 'setup' ? view : 'dashboard' };
}
