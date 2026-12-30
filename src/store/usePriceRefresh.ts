import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PriceProviderSettings } from '../lib/api';
import { applySheetQuotes, refreshAssetPrices, SHEET_PROVIDER } from './priceRefresh';
import { getPriceStatus, isForPerson, needsPriceRefresh } from '../lib/priceStatus';
import { listSheetSymbols, mergeSheetRates, type SheetQuotes } from '../lib/priceSheet';
import {
  PriceSheetError, forgetGoogleToken, getGoogleClientId, getPriceSheetUrl, hasGoogleToken, openPriceSheet, preloadGoogleSignIn, readPriceSheet,
  requestGoogleToken,
} from '../lib/priceSheetClient';
import { readPriceSheetConnection, savePriceSheetConnection, type PriceSheetConnection } from '../lib/priceSheetStorage';
import { isWaiting, readPriceTries, savePriceTries, type PriceTries } from './priceTries';
import type { Asset } from './db';

type Rates = Record<string, number> | null;

export interface PriceSheetState {
  /** unavailable: this copy of Nexus has no Google client ID. */
  status: 'unavailable' | 'off' | 'connected';
  url: string | null;
  connect: () => Promise<void>;
  disconnect: () => void;
}

const NO_QUOTES: SheetQuotes = {};
const AUTO_CHECK_MS = 5 * 60 * 1000;

export function usePriceRefresh(options: {
  uid: string | undefined;
  /** The saved rows. */
  assets: Asset[];
  baseRates: Rates;
  loadRates: () => Promise<Rates>;
  settings: PriceProviderSettings;
  savePrices: (refreshed: Asset[]) => Promise<void>;
  /** False until the portfolio has loaded. */
  ready: boolean;
}) {
  const { uid, assets, baseRates, ready } = options;
  const [connection, setConnection] = useState<PriceSheetConnection | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const latest = useRef(options);
  latest.current = options;
  const connectionRef = useRef(connection);
  const runs = useRef<Promise<void>>(Promise.resolve());
  const pendingRuns = useRef(0);
  const tries = useRef<PriceTries>({});

  const storeConnection = useCallback((next: PriceSheetConnection | null) => {
    connectionRef.current = next;
    setConnection(next);
    if (latest.current.uid) savePriceSheetConnection(latest.current.uid, next);
  }, []);

  useEffect(() => {
    const saved = uid && getGoogleClientId() ? readPriceSheetConnection(uid) : null;
    connectionRef.current = saved;
    setConnection(saved);
    tries.current = uid ? readPriceTries(uid) : {};
    if (saved) preloadGoogleSignIn().catch(() => {});
    // The next person to sign in on this device must not inherit the Google session.
    return forgetGoogleToken;
  }, [uid]);

  const quotes = connection?.quotes ?? NO_QUOTES;
  const rates = useMemo(() => mergeSheetRates(baseRates, quotes), [baseRates, quotes]);
  const withDevicePrices = useCallback((rows: Asset[]) => applySheetQuotes(rows, quotes, rates), [quotes, rates]);
  const shownAssets = useMemo(() => withDevicePrices(assets), [assets, withDevicePrices]);

  const storeTries = useCallback((change: (current: PriceTries) => PriceTries) => {
    const { uid: currentUid } = latest.current;
    // Another tab may have looked some prices up since this one last read the list.
    tries.current = change(currentUid ? { ...tries.current, ...readPriceTries(currentUid) } : tries.current);
    if (currentUid) savePriceTries(currentUid, tries.current);
  }, []);

  /** Runs one refresh after another, so two never write the sheet or the portfolio at once. */
  const enqueue = useCallback((run: () => Promise<void>) => {
    pendingRuns.current += 1;
    setIsRefreshing(true);
    const uidAtStart = latest.current.uid;
    runs.current = runs.current
      .then(() => (latest.current.uid === uidAtStart ? run() : undefined))
      .catch((error) => {
        console.error('Price refresh failed:', error);
        setNote('Prices could not be saved. Nexus will try again.');
      })
      .finally(() => {
        pendingRuns.current -= 1;
        if (pendingRuns.current === 0) setIsRefreshing(false);
      });
    return runs.current;
  }, []);

  const readSheet = useCallback(async (tokenRequest: Promise<string>) => {
    if (!connectionRef.current) return;
    try {
      const token = await tokenRequest;
      const { fileId } = connectionRef.current;
      const symbols = listSheetSymbols(latest.current.assets, ['CAD', 'INR']);
      await readPriceSheet(token, fileId, symbols, (received) => {
        const current = connectionRef.current;
        if (current?.fileId === fileId) storeConnection({ fileId, quotes: { ...current.quotes, ...received } });
      });
    } catch (error) {
      const problem = error instanceof PriceSheetError ? error : new PriceSheetError('unavailable');
      setNote(problem.message);
      if (problem.problem === 'missing') storeConnection(null);
    }
  }, [storeConnection]);

  /** Google first when connected, then the ordinary sources for every row Google did not price. */
  const refreshRows = useCallback((ids: Set<string>, tokenRequest: Promise<string> | null, { force = false, isAutomatic = false } = {}) => {
    const startedAt = Date.now();
    // Counted as a miss until a good price arrives, so a visit that ends midway still waits next time.
    storeTries((current) => ({
      ...Object.fromEntries(latest.current.assets.filter((asset) => current[asset.id]).map((asset) => [asset.id, current[asset.id]])),
      ...Object.fromEntries([...ids].map((id) => [id, { at: startedAt, misses: (current[id]?.misses ?? 0) + 1 }])),
    }));
    const forgetMisses = (priced: Set<string>) => storeTries((current) => {
      const next = { ...current };
      for (const id of priced) if (next[id]) next[id] = { ...next[id], misses: 0 };
      return next;
    });
    // Handled in `readSheet`; without this, a refusal while another run is going would be reported as unhandled.
    tokenRequest?.catch(() => {});
    return enqueue(async () => {
      setNote(null);
      if (tokenRequest) await readSheet(tokenRequest);

      const { assets: saved, settings, loadRates, savePrices, baseRates: savedRates } = latest.current;
      const currentQuotes = connectionRef.current?.quotes ?? NO_QUOTES;
      const isPricedByGoogle = new Set(tokenRequest
        ? applySheetQuotes(saved, currentQuotes, mergeSheetRates(savedRates, currentQuotes))
          .filter((asset) => asset.priceProvider === SHEET_PROVIDER && (asset.priceCheckedAt ?? 0) >= startedAt && getPriceStatus(asset).state === 'current')
          .map((asset) => asset.id)
        : []);
      if (isPricedByGoogle.size > 0) forgetMisses(isPricedByGoogle);
      const currentRates = await loadRates() ?? savedRates;
      const rows = saved.filter((asset) => ids.has(asset.id) && !isPricedByGoogle.has(asset.id));
      if (rows.length === 0) return;
      // A person's own keys have small free limits, so only a tap may use them.
      const usable = isAutomatic ? { ...settings, alphaVantageApiKey: '', finnhubApiKey: '' } : settings;
      const refreshed = await refreshAssetPrices(rows, currentRates, usable, force);
      forgetMisses(new Set(refreshed.filter((asset) => !needsPriceRefresh(asset)).map((asset) => asset.id)));
      await savePrices(refreshed);
    });
  }, [enqueue, readSheet, storeTries]);

  /** From a tap, so that Google may show its sign-in window when the last session ended. */
  const refreshPrices = useCallback(() => {
    const tokenRequest = connectionRef.current ? requestGoogleToken() : null;
    return refreshRows(new Set(latest.current.assets.filter((asset) => asset.autoUpdate).map((asset) => asset.id)), tokenRequest);
  }, [refreshRows]);

  const refreshRow = useCallback((id: string) => refreshRows(new Set([id]), null, { force: true }), [refreshRows]);

  const connect = useCallback(async () => {
    setNote(null);
    try {
      const token = await requestGoogleToken();
      storeConnection({ fileId: await openPriceSheet(token), quotes: {} });
    } catch (error) {
      setNote((error instanceof PriceSheetError ? error : new PriceSheetError('unavailable')).message);
      return;
    }
    await refreshPrices();
  }, [refreshPrices, storeConnection]);

  const disconnect = useCallback(() => {
    forgetGoogleToken();
    storeConnection(null);
    setNote(null);
    // The saved prices show again, so look the old ones up now.
    storeTries(() => ({}));
    setTick((value) => value + 1);
  }, [storeConnection, storeTries]);

  useEffect(() => {
    if (!ready) return;
    const check = () => setTick((value) => value + 1);
    const timer = window.setInterval(check, AUTO_CHECK_MS);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [ready]);

  useEffect(() => {
    if (!ready || document.hidden || pendingRuns.current > 0) return;
    const now = Date.now();
    if (latest.current.uid) tries.current = { ...tries.current, ...readPriceTries(latest.current.uid) };
    const due = shownAssets.filter((asset) => needsPriceRefresh(asset, now) && !isWaiting(tries.current, asset.id, now, isForPerson(asset)));
    if (due.length === 0) return;
    void refreshRows(
      new Set(due.map((asset) => asset.id)),
      connectionRef.current && hasGoogleToken() ? requestGoogleToken() : null,
      { isAutomatic: true },
    );
  }, [ready, refreshRows, shownAssets, tick, isRefreshing]);

  /** Lets an edited row be looked up at once instead of at the next check. */
  const retrySoon = useCallback((id: string) => {
    storeTries(({ [id]: _tried, ...others }) => others);
  }, [storeTries]);

  const priceSheet = useMemo<PriceSheetState>(() => ({
    status: !getGoogleClientId() ? 'unavailable' : connection ? 'connected' : 'off',
    url: connection ? getPriceSheetUrl(connection.fileId) : null,
    connect,
    disconnect,
  }), [connect, connection, disconnect]);

  return { shownAssets, withDevicePrices, rates, isRefreshing, priceNote: note, refreshPrices, refreshRow, retrySoon, priceSheet };
}
