import { getQuoteMismatch, isBareIndianSymbol, isIndianFundTicker, parseListing } from './exchanges';
import { isIndianMutualFundAsset } from './api';

/**
 * The optional "Nexus Prices" Google Sheet: ticker symbols and GOOGLEFINANCE formulas, nothing else.
 * This file decides what goes in and what may come out; `priceSheetClient` talks to Google.
 */
export interface SheetQuote {
  price: number;
  previousClose: number | null;
  currency: string;
  /** Google's time of the last trade; null when it gave none. */
  asOf: number | null;
  checkedAt: number;
}

export type SheetQuotes = Record<string, SheetQuote>;

interface SheetAsset {
  ticker?: string;
  country: string;
  assetClass: string;
  autoUpdate: boolean;
  sourceManaged?: boolean;
}

/** Exchanges on Google's own coverage list. London is left out: Google does not make clear when it quotes pence. */
const GOOGLE_EXCHANGES: Record<string, string> = {
  NASDAQ: 'NASDAQ', NYSE: 'NYSE', AMEX: 'NYSEAMERICAN', NYSEAMERICAN: 'NYSEAMERICAN', NYSEARCA: 'NYSEARCA', BATS: 'BATS',
  TSE: 'TSE', CVE: 'CVE', CNSX: 'CNSX', NSE: 'NSE', BOM: 'BOM', FRA: 'FRA', TYO: 'TYO',
};
const DOTTED_EXCHANGES = new Set(['NASDAQ', 'NYSE', 'NYSEAMERICAN', 'NYSEARCA', 'BATS', 'TSE', 'CVE', 'CNSX']);
/** Only plain symbols are ever written, so a ticker can never become a formula. */
const SAFE_SYMBOL = /^(?:[A-Z_]+:)?[A-Z0-9][A-Z0-9.&_-]*$/;

/** The symbol to ask Google for, or null when this holding stays with the other price sources. */
export function getSheetSymbol(asset: SheetAsset): string | null {
  const ticker = asset.ticker?.trim().toUpperCase() ?? '';
  if (!asset.autoUpdate || asset.sourceManaged || !ticker) return null;
  const symbol = toGoogleSymbol(ticker, asset);
  return symbol && SAFE_SYMBOL.test(symbol) ? symbol : null;
}

function toGoogleSymbol(ticker: string, asset: SheetAsset) {
  // A fund with a confirmed scheme code (`AMFI:`) is priced by AMFI itself.
  if (isIndianFundTicker(ticker)) return ticker.startsWith('MUTF_IN:') ? ticker : null;
  if (isIndianMutualFundAsset(asset.assetClass, asset.country, ticker)) return null;
  const listing = parseListing(ticker);
  if (listing) {
    const exchange = listing.supported ? GOOGLE_EXCHANGES[listing.exchange] : undefined;
    if (!exchange) return null;
    // Yahoo writes BRK-B and BIP-UN; Google writes BRK.B and BIP.UN.
    return `${exchange}:${DOTTED_EXCHANGES.has(exchange) ? listing.symbol.replace(/-/g, '.') : listing.symbol}`;
  }
  if (isBareIndianSymbol(ticker, asset.country)) return `NSE:${ticker}`;
  return /^[A-Z][A-Z0-9.-]*$/.test(ticker) ? ticker.replace(/-/g, '.') : null;
}

/** Why Google's quote cannot be this holding, or null when it can. */
export function getSheetQuoteMismatch(asset: SheetAsset, quote: SheetQuote): string | null {
  const ticker = asset.ticker ?? '';
  const mismatch = getQuoteMismatch(ticker, quote.currency, asset.country);
  if (mismatch) return mismatch;
  // A bare symbol leaves the exchange to Google, so only the U.S. listing it stands for is accepted.
  const isBare = !parseListing(ticker) && !isIndianFundTicker(ticker) && !isBareIndianSymbol(ticker, asset.country);
  return isBare && quote.currency !== 'USD' ? `Google found ${ticker} in ${quote.currency}, not USD.` : null;
}

const RATE_PREFIX = 'CURRENCY:USD';

/** Every symbol once, exchange rates first. */
export function listSheetSymbols(assets: SheetAsset[], currencies: string[]): string[] {
  const rates = currencies.map((currency) => currency.toUpperCase()).filter((currency) => currency !== 'USD');
  const symbols = assets.map(getSheetSymbol).filter((symbol): symbol is string => symbol !== null);
  return Array.from(new Set([...rates.map((currency) => `${RATE_PREFIX}${currency}`), ...symbols]));
}

/** One sheet row: symbol, price, previous close, currency, time of the price. */
export function buildSheetRow(symbol: string, row: number): string[] {
  const formula = (attribute: string) => `=GOOGLEFINANCE(A${row},"${attribute}")`;
  // Currency pairs reject every attribute, and Indian funds the `price` and `tradetime` ones.
  if (symbol.startsWith(RATE_PREFIX)) return [symbol, `=GOOGLEFINANCE(A${row})`, '', '', ''];
  if (symbol.startsWith('MUTF_IN:')) return [symbol, `=GOOGLEFINANCE(A${row})`, formula('closeyest'), '', formula('date')];
  return [symbol, formula('price'), formula('closeyest'), formula('currency'), formula('tradetime')];
}

/** Sheets counts days from 30 December 1899. */
function readSerialTime(value: unknown, now: number) {
  if (typeof value !== 'number' || value < 36526) return null;
  return Math.min(Math.round((value - 25569) * 86_400_000), now);
}

const isPositive = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;

/** Reads one row back. Null while the cells are still loading, or when Google has no such symbol (#N/A). */
export function parseSheetRow(symbol: string, cells: unknown[] | undefined, now: number): SheetQuote | null {
  // Another device may have rewritten the sheet in between; its prices belong to other rows.
  if (!cells || cells[0] !== symbol || !isPositive(cells[1])) return null;
  const [, price, previousClose, currencyCell, time] = cells;
  if (symbol.startsWith(RATE_PREFIX)) {
    return { price, previousClose: null, currency: symbol.slice(RATE_PREFIX.length), asOf: now, checkedAt: now };
  }
  const currency = symbol.startsWith('MUTF_IN:') ? 'INR' : currencyCell;
  if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) return null;
  return {
    price, previousClose: isPositive(previousClose) ? previousClose : null, currency, asOf: readSerialTime(time, now), checkedAt: now,
  };
}

const MAX_RATE_AGE_MS = 24 * 60 * 60 * 1000;

/** Google's exchange rates over the ordinary ones, while they are less than a day old. */
export function mergeSheetRates(rates: Record<string, number> | null, quotes: SheetQuotes, now: number = Date.now()) {
  const fresh = Object.entries(quotes)
    .filter(([symbol, quote]) => symbol.startsWith(RATE_PREFIX) && now - quote.checkedAt < MAX_RATE_AGE_MS)
    .map(([symbol, quote]) => [symbol.slice(RATE_PREFIX.length), quote.price] as const);
  return fresh.length > 0 ? { ...rates, USD: 1, ...Object.fromEntries(fresh) } : rates;
}
