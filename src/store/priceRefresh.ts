import { fetchAutoMatchedPriceForAsset, fetchGoldSystemQuote, type PriceFetchResult, type PriceProviderSettings } from '../lib/api';
import { getFxRate } from '../lib/fx';
import { getMarket, getMarketDate } from '../lib/marketCalendar';
import { parseListing } from '../lib/exchanges';
import { applyPriceFormula } from '../lib/priceFormula';
import { getSheetQuoteMismatch, getSheetSymbol, type SheetQuotes } from '../lib/priceSheet';
import { notePrice } from '../lib/numberChecks';
import type { Asset } from './db';

type Rates = Record<string, number> | null;

/** `priceProvider` of a price that came from the Google Sheet. Such a price is shown but never saved. */
export const SHEET_PROVIDER = 'google';

const GRAMS_PER_OUNCE = 31.1035;

export const PRICE_FIELDS = [
  'currentPrice', 'previousClose', 'priceAsOf', 'priceCheckedAt', 'priceIssue', 'priceFetchStatus', 'priceFetchMessage', 'priceProvider', 'lastUpdated', 'priceSince', 'priceJump',
] as const satisfies ReadonlyArray<keyof Asset>;

function copyPriceFields(target: Asset, source: Partial<Asset>): Asset {
  const next = { ...target } as Record<string, unknown>;
  for (const field of PRICE_FIELDS) next[field] = source[field];
  return next as unknown as Asset;
}

/** Refreshes rows from the ordinary price sources. A failed lookup leaves the price and its date as they were. */
export async function refreshAssetPrices(
  sourceAssets: Asset[],
  rates: Rates,
  settings: PriceProviderSettings,
  forceTickerRefresh: boolean = false,
) {
  const inFlight = new Map<string, Promise<PriceFetchResult>>();
  const lookUp = (asset: Asset) => {
    if (!asset.ticker) return fetchGoldSystemQuote();
    const key = [asset.ticker, asset.name, asset.assetClass, asset.country, asset.preferredPriceProvider ?? '']
      .map((part) => part.trim().toUpperCase()).join('::');
    const request = inFlight.get(key) ?? fetchAutoMatchedPriceForAsset(asset, settings).then((result) => tryNeo(asset, result, settings));
    inFlight.set(key, request);
    return request;
  };

  return mapWithConcurrency(sourceAssets, 3, async (asset) => {
    if (!asset.autoUpdate && !(forceTickerRefresh && asset.ticker)) return asset;
    if (!asset.ticker && asset.assetClass !== 'Gold') return asset;
    try {
      return applyQuote(asset, await lookUp(asset), rates);
    } catch (error) {
      return failLookup(asset, 'temporary', error instanceof Error ? error.message : `Price refresh failed for ${asset.ticker}.`);
    }
  });
}

/** How far a price on the other exchange may be from the last known one. */
const NEO_TOLERANCE = 0.25;

/**
 * Canadian receipts of U.S. companies are often written as Toronto listings (`TSE:GOOG`) but trade on NEO.
 * The price there counts only in Canadian dollars and near the known one; the U.S. share is never used.
 */
async function tryNeo(asset: Asset, result: PriceFetchResult, settings: PriceProviderSettings): Promise<PriceFetchResult> {
  const listing = parseListing(asset.ticker ?? '');
  if (result.price != null || result.issue !== 'not_found' || listing?.exchange !== 'TSE' || asset.currency !== 'CAD' || !asset.currentPrice) return result;
  const other = await fetchAutoMatchedPriceForAsset({ ...asset, ticker: `NEOE:${listing.symbol}` }, settings).catch(() => null);
  const isClose = other?.price != null && Math.abs(other.price / asset.currentPrice - 1) <= NEO_TOLERANCE;
  return isClose && other.currency === 'CAD' ? other : result;
}

function failLookup(asset: Asset, issue: Asset['priceIssue'], message: string | undefined): Asset {
  return { ...asset, priceFetchStatus: 'failed', priceIssue: issue, priceFetchMessage: message };
}

function applyQuote(asset: Asset, result: PriceFetchResult, rates: Rates): Asset {
  const failed = result.price == null || Boolean(result.error);
  if (result.price == null) return failLookup(asset, result.issue ?? 'temporary', result.error);

  const converted = convertQuote(asset, result.price, result.previousClose, result.currency, rates);
  if (!converted) {
    return failLookup(asset, 'temporary', `No exchange rate to ${asset.priceTargetCurrency || asset.currency} is available right now.`);
  }
  const now = Date.now();
  if (failed) {
    // An earlier price that a source kept: worth having only when it is newer than ours, and never as a fresh one.
    const isNewer = asset.currentPrice == null || (result.asOf ?? 0) > (asset.priceAsOf ?? 0);
    const kept = isNewer ? { ...asset, ...converted, priceAsOf: result.asOf ?? undefined, priceProvider: result.provider } : asset;
    return failLookup(kept, result.issue ?? 'temporary', result.error);
  }
  return {
    ...asset,
    ...converted,
    ...notePrice(asset, converted.currentPrice, result.asOf),
    // A source that does not say when leaves the date unknown: it may have answered with an old price.
    priceAsOf: result.asOf ?? undefined,
    priceCheckedAt: now,
    lastUpdated: now,
    priceFetchStatus: 'success',
    priceFetchMessage: undefined,
    priceIssue: undefined,
    priceProvider: result.provider,
  };
}

/** A quote in the holding's own currency and unit, or null when the exchange rate is missing. */
function convertQuote(asset: Asset, price: number, previousClose: number | null | undefined, currency: string | undefined, rates: Rates) {
  const unit = asset.priceUnitConversionFactor && asset.priceUnitConversionFactor > 0
    ? asset.priceUnitConversionFactor
    : !asset.ticker && asset.assetClass === 'Gold' ? GRAMS_PER_OUNCE : 1;
  const hasLegacyFactor = Boolean(asset.ticker && asset.priceConversionFactor && asset.priceConversionFactor > 0)
    && !(asset.priceSourceCurrency || asset.priceTargetCurrency || asset.priceUnitConversionFactor);
  // The quote's own currency wins over the saved one, which may come from an earlier wrong listing.
  const from = currency || asset.priceSourceCurrency || asset.originalCurrency || asset.currency;
  const fxRate = getFxRate(from, asset.priceTargetCurrency || asset.currency, rates);
  if (fxRate == null && (!hasLegacyFactor || asset.priceFormula)) return null;

  const fx = fxRate ?? 1;
  const factor = hasLegacyFactor ? asset.priceConversionFactor! : fx / unit;
  const convert = (value: number) => (
    (asset.priceFormula ? applyPriceFormula(asset.priceFormula, { price: value, fx, unit }).value : null) ?? value * factor
  );
  return {
    currentPrice: convert(price),
    // Without a previous close there is no daily change; an old one would show a wrong change.
    previousClose: previousClose != null ? convert(previousClose) : undefined,
  };
}

/** Shows Google's prices over the saved ones where they are at least as recent. */
export function applySheetQuotes(assets: Asset[], quotes: SheetQuotes, rates: Rates): Asset[] {
  if (Object.keys(quotes).length === 0) return assets;
  return assets.map((asset) => {
    const symbol = getSheetSymbol(asset);
    const quote = symbol && Object.hasOwn(quotes, symbol) ? quotes[symbol] : null;
    if (!quote || getSheetQuoteMismatch(asset, quote)) return asset;

    if (quote.asOf == null) {
      // Nobody knows how old this one is, so it only fills a gap and the row keeps its problem.
      if (asset.currentPrice != null) return asset;
    } else if (asset.priceAsOf != null) {
      const market = getMarket(asset);
      const quoteDay = getMarketDate(market, quote.asOf);
      const savedDay = getMarketDate(market, asset.priceAsOf);
      if (quoteDay < savedDay || (quoteDay === savedDay && quote.checkedAt < (asset.priceCheckedAt ?? 0))) return asset;
    }

    const converted = convertQuote(asset, quote.price, quote.previousClose, quote.currency, rates);
    if (!converted) return asset;
    if (quote.asOf == null) return { ...asset, ...converted, priceAsOf: undefined, priceProvider: SHEET_PROVIDER };
    return {
      ...asset,
      ...converted,
      priceAsOf: quote.asOf,
      priceCheckedAt: quote.checkedAt,
      priceIssue: undefined,
      priceFetchStatus: 'success',
      priceFetchMessage: undefined,
      priceProvider: SHEET_PROVIDER,
    };
  });
}

/** Puts the saved price back on any row that still shows Google's, right before a save. */
export function withoutSheetPrices(assets: Asset[], saved: Asset[]): Asset[] {
  if (!assets.some((asset) => asset.priceProvider === SHEET_PROVIDER)) return assets;
  const savedById = new Map(saved.map((asset) => [asset.id, asset]));
  return assets.map((asset) => asset.priceProvider === SHEET_PROVIDER ? copyPriceFields(asset, savedById.get(asset.id) ?? {}) : asset);
}

/**
 * What an edited row should save. `shown` is the row as it was on screen, `saved` as it is stored.
 * The edit form leaves out the price of an auto-priced row; that means "unchanged", not "no price".
 */
export function settleEditedPrice(edited: Asset, shown: Asset | undefined, saved: Asset | undefined): Asset {
  if (!shown || !saved) return edited;
  const priceChanged = edited.currentPrice !== shown.currentPrice && !(edited.currentPrice == null && edited.autoUpdate);
  const tickerChanged = (edited.ticker ?? '').trim() !== (saved.ticker ?? '').trim();

  if (priceChanged) {
    const now = Date.now();
    const isChecked = edited.priceCheckedAt !== shown.priceCheckedAt;
    return {
      ...edited,
      priceSince: undefined,
      priceJump: undefined,
      // A price the person typed counts as today's.
      priceAsOf: isChecked ? edited.priceAsOf : now,
      priceCheckedAt: now,
      previousClose: edited.previousClose === shown.previousClose ? undefined : edited.previousClose,
      priceProvider: edited.priceProvider === SHEET_PROVIDER ? undefined : edited.priceProvider,
      ...(tickerChanged ? { priceIssue: undefined, priceFetchMessage: undefined, priceFetchStatus: 'success' as const } : {}),
    };
  }
  if (tickerChanged) {
    // The old price stays visible until the new ticker is looked up, but nobody can say it belongs to it.
    return { ...copyPriceFields(edited, { currentPrice: saved.currentPrice }), priceFetchStatus: 'idle' };
  }
  // The checked flags of the ticker editor count even when the price came back the same.
  return edited.priceCheckedAt !== shown.priceCheckedAt ? edited : copyPriceFields(edited, saved);
}

/** Writes refreshed prices onto the rows as they are now, so edits made during a refresh survive. */
export function mergeRefreshedPrices(current: Asset[], refreshed: Asset[]): Asset[] {
  const refreshedById = new Map(refreshed.map((asset) => [asset.id, asset]));
  return current.map((asset) => {
    const update = refreshedById.get(asset.id);
    const isSameHolding = update && update.ticker === asset.ticker && update.currency === asset.currency && update.autoUpdate === asset.autoUpdate;
    return isSameHolding ? copyPriceFields(asset, update) : asset;
  });
}

async function mapWithConcurrency<T, R>(items: T[], concurrency: number, mapper: (item: T) => Promise<R>) {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await mapper(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}
