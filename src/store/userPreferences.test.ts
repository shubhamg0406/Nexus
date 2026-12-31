import { expect, it } from 'vitest';
import type { PriceProviderSettings } from '../lib/api';
import { getWorkspacePreferencesKey, mergePriceProviderSettings, normalizeUserProviderOverrides } from './userPreferences';

it('keeps the preferences of each person apart on a shared device', () => {
  expect(getWorkspacePreferencesKey('uid-1')).toBe('workspace-preferences:uid-1');
});

it('uses the Alpha Vantage and Finnhub keys that somebody saved for prices', () => {
  const shared = { alphaVantageApiKey: 'shared-a', finnhubApiKey: 'shared-f', primaryProvider: 'yahoo', secondaryProvider: 'alphavantage' } as PriceProviderSettings;
  const own = normalizeUserProviderOverrides({ enabled: true, alphaVantageApiKey: 'own-a', finnhubApiKey: 'own-f', primaryProviderOverride: 'finnhub' });
  expect(mergePriceProviderSettings(shared, own)).toEqual({ alphaVantageApiKey: 'own-a', finnhubApiKey: 'own-f', primaryProvider: 'finnhub', secondaryProvider: 'alphavantage' });
  expect(mergePriceProviderSettings(shared, { ...own, enabled: false })).toEqual(shared);
});
