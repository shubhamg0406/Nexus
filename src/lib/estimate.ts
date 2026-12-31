import { hasUnknownCost } from './figures';
import type { Valued } from './figures';
import { convertAmount } from './portfolioMetrics';
import type { DisplayCurrency } from './portfolioMetrics';

export interface Estimate { paid: number; prices: number; exchange: number; unknown: number; cash: number; owed: number; total: number; withoutCost: number }

/** Splits today's total by where it came from. The parts always add up to the total. */
export function estimateChange(holdings: Valued[], currency: DisplayCurrency, rates: Record<string, number> | null): Estimate {
  const parts: Estimate = { paid: 0, prices: 0, exchange: 0, unknown: 0, cash: 0, owed: 0, total: 0, withoutCost: 0 };
  for (const holding of holdings) {
    const { asset, value, cost, gain } = holding;
    parts.total += value;
    if (value < 0) parts.owed += value;
    else if (cost === null || gain === null) {
      if (hasUnknownCost(holding)) { parts.unknown += value; parts.withoutCost += 1; } else parts.cash += value;
    } else {
      const { originalCurrency, exchangeRate } = asset;
      const then = rates && originalCurrency && exchangeRate && originalCurrency !== asset.currency ? exchangeRate : null;
      const now = then && rates ? convertAmount(1, originalCurrency!, asset.currency, rates) : 0;
      const exchange = then && rates ? convertAmount((asset.costBasis / then) * (now - then), asset.currency, currency, rates) : 0;
      parts.paid += cost;
      parts.exchange += exchange;
      parts.prices += gain - exchange;
    }
  }
  return parts;
}
