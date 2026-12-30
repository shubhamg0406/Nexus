import { useEffect, useRef } from 'react';
import type { Firestore } from 'firebase/firestore';
import { isWorthSaving, totalOfToday } from '../lib/dailyTotals';
import type { DailyTotal } from '../lib/dailyTotals';
import type { DisplayCurrency } from '../lib/portfolioMetrics';
import type { Asset } from './db';
import { saveDailyTotal } from './portfolioSaves';

/** Long enough for a price check that is due to start, short enough for a quick look. */
const SETTLE_MS = 3000;
const RETRY_MS = 5 * 60 * 1000;

/** Saves the household's totals once a day, after the prices of this visit have come in. */
export function useDailyTotal(options: {
  db: Firestore;
  portfolioId: string | null;
  /** False while anything the total needs is still loading, and for a portfolio that is not the real one. */
  ready: boolean;
  history: DailyTotal[] | undefined;
  currency: DisplayCurrency;
  /** The saved rows as this device shows them. */
  shownAssets: Asset[];
  connectedAssets: Asset[];
  /** Turns the rows on the server into what this device shows. */
  withDevicePrices: (assets: Asset[]) => Asset[];
  rates: Record<string, number> | null;
  loadRates: () => Promise<Record<string, number> | null>;
}) {
  const { db, portfolioId, ready, history, currency, shownAssets, connectedAssets, rates } = options;
  const latest = useRef(options);
  latest.current = options;
  const lastTry = useRef({ portfolioId: '', at: 0 });
  // Only whether there are any: a try loads new ones, and must not start the next try.
  const hasRates = rates !== null;

  useEffect(() => {
    if (!ready || !portfolioId || !hasRates) return;
    const isDue = () => lastTry.current.portfolioId !== portfolioId || Date.now() - lastTry.current.at > RETRY_MS;
    const guess = totalOfToday([...shownAssets, ...connectedAssets], currency, latest.current.rates);
    if (!isDue() || !guess || !isWorthSaving(history, guess)) return;
    const timer = window.setTimeout(async () => {
      if (!isDue()) return;
      lastTry.current = { portfolioId, at: Date.now() };
      try {
        // Saved rates may be from an earlier visit.
        const todaysRates = await latest.current.loadRates();
        const now = latest.current;
        if (now.portfolioId !== portfolioId || !now.ready) {
          // A price check began or another portfolio was opened. This one is due again once it settles.
          lastTry.current = { portfolioId: '', at: 0 };
          return;
        }
        if (todaysRates) await saveDailyTotal(db, portfolioId, (saved) => totalOfToday([...now.withDevicePrices(saved), ...now.connectedAssets], currency, todaysRates));
      } catch {
        // Offline or refused. A later price check tries again.
      }
    }, SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [db, portfolioId, ready, history, currency, shownAssets, connectedAssets, hasRates]);
}
