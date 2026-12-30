/**
 * Units of `to` per one unit of `from`, from USD-based `rates`.
 * Returns null when a rate is missing: a wrong valuation is worse than none.
 */
export function getFxRate(from: string, to: string, rates: Record<string, number> | null | undefined): number | null {
  const source = from.trim().toUpperCase();
  const target = to.trim().toUpperCase();
  if (source === target) return 1;
  const sourceRate = source === 'USD' ? 1 : rates?.[source];
  const targetRate = target === 'USD' ? 1 : rates?.[target];
  if (!sourceRate || !targetRate || !(sourceRate > 0) || !(targetRate > 0)) return null;
  return targetRate / sourceRate;
}

const SAVED_RATES_KEY = 'nexus.exchangeRates.v1';

/** The last rates that loaded, so totals still work when every rate source is down. */
export function readSavedRates(): Record<string, number> | null {
  try {
    const rates = JSON.parse(window.localStorage.getItem(SAVED_RATES_KEY) || 'null');
    return rates && typeof rates === 'object' && rates.CAD > 0 && rates.INR > 0 ? rates : null;
  } catch {
    return null;
  }
}

export function saveRates(rates: Record<string, number>) {
  try {
    window.localStorage.setItem(SAVED_RATES_KEY, JSON.stringify(rates));
  } catch {
    // Storage can be full or blocked; the rates still work for this visit.
  }
}
