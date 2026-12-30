import { dayOf } from './dailyTotals';
import type { DailyTotal } from './dailyTotals';
import { convertAmount } from './portfolioMetrics';
import type { DisplayCurrency } from './portfolioMetrics';

export interface Point { at: number; value: number }
/** Fewer saved days than this say nothing about a direction. */
export const DAYS_FOR_CHART = 3;

/** Only days that were saved, each at that day's own exchange rate. Today is the total on screen. */
export function listPoints(history: DailyTotal[], { currency, main, isCounted, today, now = Date.now() }: { currency: DisplayCurrency; main: DisplayCurrency; isCounted: (owner: string) => boolean; today: number; now?: number }): Point[] {
  const thisDay = dayOf(now, main);
  const saved = history.filter(({ day }) => day < thisDay).flatMap(({ day, owners, rates, currency: from }) => {
    const value = convertAmount(owners.filter(({ owner }) => isCounted(owner)).reduce((sum, { net }) => sum + net, 0), from, currency, { ...rates, USD: 1 });
    return Number.isFinite(value) ? [{ at: new Date(`${day}T12:00:00`).getTime(), value }] : [];
  });
  return Number.isFinite(today) ? [...saved, { at: new Date(`${thisDay}T12:00:00`).getTime(), value: today }] : saved;
}
