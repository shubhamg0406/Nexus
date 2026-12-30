import { getFxRate } from '../lib/fx';
import type { SplitwiseConnectionStatus, SplitwiseSummaryResponse } from '../lib/splitwiseTypes';
import type { Asset } from './db';
import type { PortfolioCurrency } from './portfolioHelpers';

export function mapSplitwiseSummaryToAssets(
  status: SplitwiseConnectionStatus,
  summary: SplitwiseSummaryResponse | null,
  ownerLabel: string,
  primaryCurrency: PortfolioCurrency,
  rates: Record<string, number> | null,
  connectionKey: string = 'default',
): Asset[] {
  if (status !== 'connected' || !summary) return [];
  const netBalances = summary.balances?.net || [];
  const normalizedEntries = netBalances
    .filter((entry) => Number.isFinite(entry.amount) && Math.abs(entry.amount) > 0)
    .map((entry) => ({
      currency: (entry.currency || '').trim().toUpperCase(),
      amount: Number(entry.amount),
    }));
  if (normalizedEntries.length === 0) return [];

  const converted = normalizedEntries.reduce((total, entry) => {
    const factor = getFxRate(entry.currency, primaryCurrency, rates);
    if (factor == null) return total;
    return total + entry.amount * factor;
  }, 0);
  const missingCurrencies = normalizedEntries
    .filter((entry) => getFxRate(entry.currency, primaryCurrency, rates) == null)
    .map((entry) => entry.currency);
  const uniqueMissingCurrencies = Array.from(new Set(missingCurrencies));
  const splitwiseOriginalBreakdown = normalizedEntries.map((entry) => ({
    currency: entry.currency,
    amount: entry.amount,
  }));
  const conversionNoteParts: string[] = [];
  conversionNoteParts.push(`Original net: ${splitwiseOriginalBreakdown.map((entry) => `${entry.amount.toFixed(2)} ${entry.currency}`).join(', ')}`);
  if (uniqueMissingCurrencies.length > 0) {
    conversionNoteParts.push(`Missing FX for ${uniqueMissingCurrencies.join(', ')} -> ${primaryCurrency}; excluded from converted total.`);
  }
  if (summary.lastSyncAt) {
    conversionNoteParts.push(`Synced ${new Date(summary.lastSyncAt).toLocaleString()}`);
  }

  const connectionSuffix = connectionKey === 'default' ? `${primaryCurrency}` : `${connectionKey}:${primaryCurrency}`;
  const holdingId = connectionKey === 'default' ? `splitwise-${primaryCurrency}` : `splitwise-${connectionKey}-${primaryCurrency}`;

  const isLiability = converted < 0;
  const nameLabel = isLiability ? `Splitwise - Debt (${primaryCurrency})` : `Splitwise - Cloud (${primaryCurrency})`;
  const assetClass = isLiability ? 'Credit Card' : 'Splitwise Cloud';
  const holdingPlatform = isLiability ? 'Splitwise Debt' : 'Splitwise Cloud';
  const absValue = Math.abs(converted);

  return [{
    id: `connected:splitwise:${connectionSuffix}`,
    name: nameLabel,
    quantity: 1,
    costBasis: absValue,
    currency: primaryCurrency,
    owner: ownerLabel,
    country: primaryCurrency === 'INR' ? 'India' : 'Canada',
    assetClass,
    autoUpdate: false,
    currentPrice: absValue,
    lastUpdated: summary.lastSyncAt,
    priceFetchStatus: uniqueMissingCurrencies.length > 0 ? 'failed' : 'success',
    priceFetchMessage: uniqueMissingCurrencies.length > 0
      ? 'Converted from Splitwise with partial FX coverage.'
      : 'Via Splitwise (read-only, converted to primary currency).',
    priceProvider: 'splitwise',
    holdingPlatform,
    comments: conversionNoteParts.join(' '),
    splitwiseOriginalBreakdown,
    splitwiseConvertedCurrency: primaryCurrency,
    splitwiseConversionNote: uniqueMissingCurrencies.length > 0
      ? `Missing FX for ${uniqueMissingCurrencies.join(', ')} -> ${primaryCurrency}.`
      : undefined,
    sourceType: 'connected',
    sourceManaged: true,
    connectedProvider: 'splitwise',
    connectedHoldingId: holdingId,
    hiddenFromDashboard: false,
  } satisfies Asset];
}
