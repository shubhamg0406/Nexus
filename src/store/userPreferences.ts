import type { PriceProvider, PriceProviderSettings } from '../lib/api';
import type { PortfolioCurrency } from './portfolioHelpers';

export interface WorkspacePreferences {
  baseCurrency: PortfolioCurrency;
  primaryRegion: string;
  householdLabel: string;
  defaultMarketPreference: 'India' | 'Canada' | 'US' | 'Global';
}

export interface UserProviderOverrides {
  enabled: boolean;
  alphaVantageApiKey: string;
  finnhubApiKey: string;
  primaryProviderOverride: 'app-default' | PriceProvider;
  secondaryProviderOverride: 'app-default' | PriceProvider;
}

export const DEFAULT_USER_PROVIDER_OVERRIDES: UserProviderOverrides = {
  enabled: false,
  alphaVantageApiKey: '',
  finnhubApiKey: '',
  primaryProviderOverride: 'app-default',
  secondaryProviderOverride: 'app-default',
};

export function getWorkspacePreferencesKey(uid: string) {
  return `workspace-preferences:${uid}`;
}

export function getUserProviderOverridesKey(uid: string) {
  return `user-provider-overrides:${uid}`;
}

export function normalizeUserProviderOverrides(data?: Partial<UserProviderOverrides> | null): UserProviderOverrides {
  return {
    ...DEFAULT_USER_PROVIDER_OVERRIDES,
    ...(data || {}),
  };
}

export function mergePriceProviderSettings(
  sharedSettings: PriceProviderSettings,
  overrides: UserProviderOverrides,
): PriceProviderSettings {
  if (!overrides.enabled) return sharedSettings;

  return {
    alphaVantageApiKey: overrides.alphaVantageApiKey.trim() || sharedSettings.alphaVantageApiKey,
    finnhubApiKey: overrides.finnhubApiKey.trim() || sharedSettings.finnhubApiKey,
    primaryProvider: overrides.primaryProviderOverride === 'app-default'
      ? sharedSettings.primaryProvider
      : overrides.primaryProviderOverride,
    secondaryProvider: overrides.secondaryProviderOverride === 'app-default'
      ? sharedSettings.secondaryProvider
      : overrides.secondaryProviderOverride,
  };
}
