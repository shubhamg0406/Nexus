import type { Asset } from '../store/db';
import { isBseCode } from './exchanges';
import { getLastSession, getMarket, getMarketDate, getSessionsBehind, isMarketOpen } from './marketCalendar';

/** Asking again will not help until somebody changes the row. */
export function isForPerson(asset: Asset) {
  return asset.priceIssue != null && asset.priceIssue !== 'temporary';
}

/** Why the last lookup did not give a price. Only `temporary` can fix itself. */
export type PriceIssue = 'temporary' | 'not_found' | 'unsupported' | 'confirm_fund';

/**
 * manual:    the person types the value
 * synced:    a connected account supplies it
 * current:   priced at or after its market's last close
 * older:     a price from before that, or of unknown date; Nexus keeps trying
 * attention: only a person can fix it
 */
export type PriceState = 'manual' | 'synced' | 'current' | 'older' | 'attention';

export interface PriceStatus {
  state: PriceState;
  /** What is wrong and what to do, for `attention` rows. */
  problem?: { title: string; fix: string };
}

/** Beyond this many missed trading days, a price that keeps failing to update needs a person. */
const MAX_SESSIONS_BEHIND = 5;
const OPEN_MARKET_REFRESH_MS = 15 * 60 * 1000;

const PROBLEMS: Record<Exclude<PriceIssue, 'temporary'> | 'no_ticker' | 'no_bse_source' | 'stuck', { title: string; fix: string }> = {
  no_ticker: { title: 'No ticker, so it cannot be priced', fix: 'Add ticker' },
  not_found: { title: 'No price was found for this ticker', fix: 'Check ticker' },
  no_bse_source: { title: 'Nexus has no price source for this BSE code yet', fix: 'Enter price' },
  unsupported: { title: 'Nexus has no price source for this exchange', fix: 'Change ticker' },
  confirm_fund: { title: 'More than one fund matches', fix: 'Choose fund' },
  stuck: { title: 'No new price for more than a week', fix: 'Check ticker' },
};

export function getPriceStatus(asset: Asset, now: number = Date.now()): PriceStatus {
  if (asset.sourceManaged) return { state: 'synced' };
  if (!asset.autoUpdate) return { state: 'manual' };
  if (!asset.ticker?.trim() && asset.assetClass !== 'Gold') return { state: 'attention', problem: PROBLEMS.no_ticker };
  if (asset.priceIssue === 'not_found' && isBseCode(asset.ticker)) return { state: 'attention', problem: PROBLEMS.no_bse_source };
  if (asset.priceIssue && asset.priceIssue !== 'temporary') return { state: 'attention', problem: PROBLEMS[asset.priceIssue] };
  if (asset.currentPrice == null || asset.priceAsOf == null) return { state: 'older' };

  const market = getMarket(asset);
  const lastSession = getLastSession(market, now);
  const behind = getSessionsBehind(market, asset.priceAsOf, now);
  const askedAfterClose = (asset.priceCheckedAt ?? 0) >= lastSession.close;
  if (behind > MAX_SESSIONS_BEHIND && (askedAfterClose || asset.priceFetchStatus === 'failed')) {
    return { state: 'attention', problem: PROBLEMS.stuck };
  }

  // A source asked after the close may still answer with the day before: a local holiday, or a fund that reports late.
  const isPriceOfLastDay = behind === 0
    && (asset.priceAsOf >= lastSession.close || getMarketDate(market, asset.priceAsOf) > lastSession.date);
  return { state: isPriceOfLastDay || (askedAfterClose && behind <= 1) ? 'current' : 'older' };
}

/** Whether opening the app should look this price up again. */
export function needsPriceRefresh(asset: Asset, now: number = Date.now()) {
  if (asset.sourceManaged || !asset.autoUpdate) return false;
  if (!asset.ticker?.trim() && asset.assetClass !== 'Gold') return false;
  if (getPriceStatus(asset, now).state !== 'current') return true;
  return isMarketOpen(getMarket(asset), now) && now - (asset.priceCheckedAt ?? 0) > OPEN_MARKET_REFRESH_MS;
}

export interface PriceSummary {
  /** When the up-to-date prices were last checked. */
  checkedAt: number | null;
  current: Asset[];
  older: Asset[];
  attention: Asset[];
  manual: Asset[];
}

export function summarizePrices(assets: Asset[], now: number = Date.now()): PriceSummary {
  const summary: PriceSummary = { checkedAt: null, current: [], older: [], attention: [], manual: [] };
  for (const asset of assets) {
    const { state } = getPriceStatus(asset, now);
    if (state === 'synced') continue;
    summary[state].push(asset);
    if (state === 'current') summary.checkedAt = Math.max(summary.checkedAt ?? 0, asset.priceCheckedAt ?? asset.priceAsOf ?? 0);
  }
  return summary;
}

/** "1:05 PM" today, otherwise "Dec 23" or "Dec 23, 2025". */
export function formatPriceTime(time: number, now: number = Date.now()) {
  const date = new Date(time);
  const today = new Date(now);
  if (date.toDateString() === today.toDateString()) return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return date.toLocaleDateString([], {
    month: 'short', day: 'numeric', ...(date.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }),
  });
}

/** The day of a price in its own market, so a close in Mumbai keeps its date in Toronto. */
export function formatPriceDate(asset: Asset, now: number = Date.now()) {
  if (asset.priceAsOf == null) return null;
  const market = getMarket(asset);
  const date = getMarketDate(market, asset.priceAsOf);
  if (date === getMarketDate(market, now)) return formatPriceTime(asset.priceAsOf, now);
  return new Date(`${date}T12:00:00Z`).toLocaleDateString([], {
    timeZone: 'UTC', month: 'short', day: 'numeric', ...(date.slice(0, 4) === String(new Date(now).getFullYear()) ? {} : { year: 'numeric' }),
  });
}
