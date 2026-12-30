import { doc, runTransaction, serverTimestamp, setDoc } from 'firebase/firestore';
import type { Firestore } from 'firebase/firestore';
import { fitRestorePoints } from '../lib/sources';
import type { Asset } from './db';
import { normalizePortfolio } from './portfolioHelpers';
import type { PortfolioDocument } from './portfolioHelpers';
import { mergeRefreshedPrices, withoutSheetPrices } from './priceRefresh';

/** Every write of holdings to the saved portfolio. */
const refOf = (db: Firestore, id: string) => doc(db, 'portfolios', id);

/** Changes holdings as they are on the server now, so another person's edit is never overwritten. Fails offline. */
export function changeSavedPortfolio<T>(db: Firestore, id: string, change: (current: PortfolioDocument) => { portfolio: PortfolioDocument; result: T }): Promise<T> {
  return runTransaction(db, async (transaction) => {
    const saved = (await transaction.get(refOf(db, id))).data() as Partial<PortfolioDocument> | undefined;
    if (!saved || !Array.isArray(saved.assets)) throw new Error('This portfolio could not be read.');
    const { portfolio: next, result } = change(normalizePortfolio(saved));
    const { restorePoints } = fitRestorePoints(next);
    transaction.set(refOf(db, id), {
      ...stripUndefinedDeep({ assets: next.assets, sources: next.sources ?? [], holdingsUpdates: next.holdingsUpdates ?? [], ...(restorePoints ? { restorePoints } : {}) }),
      updatedAt: serverTimestamp(),
    }, { merge: true });
    return result;
  });
}

/** An ordinary edit. Works offline. Old undo data makes room when the portfolio has grown too large for it. */
export function savePortfolio(db: Firestore, id: string, next: PortfolioDocument, shown: PortfolioDocument): Promise<void> {
  const { sources, holdingsUpdates, restorePoints: _points, ...rest } = next;
  const { restorePoints } = fitRestorePoints(next);
  return setDoc(refOf(db, id), {
    ...stripUndefinedDeep({
      ...rest,
      // Lists this edit did not touch are left alone: another person may have added to them since.
      ...(sources !== shown.sources ? { sources } : {}),
      ...(holdingsUpdates !== shown.holdingsUpdates ? { holdingsUpdates } : {}),
      ...(restorePoints !== shown.restorePoints ? { restorePoints } : {}),
      assets: withoutSheetPrices(next.assets, shown.assets),
      memberEmails: next.members.map((member) => member.email.toLowerCase()),
      currencySettingsVersion: 1 as const,
    }),
    updatedAt: serverTimestamp(),
  }, { merge: true });
}

/**
 * Prices are saved by themselves, so they go through a transaction: it works on the rows as they are
 * on the server, and fails offline instead of overwriting newer edits later.
 */
export async function saveRefreshedPrices(db: Firestore, id: string, refreshed: Asset[]): Promise<void> {
  await runTransaction(db, async (transaction) => {
    const saved = (await transaction.get(refOf(db, id))).data() as Partial<PortfolioDocument> | undefined;
    if (!saved || !Array.isArray(saved.assets)) return;
    const assets = mergeRefreshedPrices(saved.assets, refreshed);
    const { restorePoints } = fitRestorePoints({ ...saved, assets });
    transaction.set(refOf(db, id), {
      ...stripUndefinedDeep({ assets, ...(restorePoints !== saved.restorePoints ? { restorePoints } : {}) }),
      updatedAt: serverTimestamp(),
    }, { merge: true });
  });
}

/** Firestore refuses `undefined`. */
export function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)).filter((item) => item !== undefined) as T;
  }

  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).flatMap(([key, nestedValue]) => {
        if (nestedValue === undefined) return [];
        return [[key, stripUndefinedDeep(nestedValue)]];
      })
    ) as T;
  }

  return value;
}
