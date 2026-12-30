/**
 * The exchanges Nexus can price, shared by the browser and the server.
 * A ticker on any other exchange has no price source: it must never be looked up as a bare symbol,
 * because the same letters are usually a different security in the U.S.
 */
interface Exchange {
  yahoo: string;
  /** null: the provider does not cover the exchange, or does not say which currency it quotes. */
  alphavantage: string | null;
  finnhub: string | null;
  /** Currencies the exchange quotes in; the first is the usual one. */
  currencies: string[];
}

const US: Exchange = { yahoo: '', alphavantage: '', finnhub: '', currencies: ['USD'] };

const EXCHANGES: Record<string, Exchange> = {
  NASDAQ: US,
  NYSE: US,
  AMEX: US,
  NYSEARCA: US,
  NYSEAMERICAN: US,
  BATS: US,
  NSE: { yahoo: '.NS', alphavantage: '.NSE', finnhub: '.NS', currencies: ['INR'] },
  BOM: { yahoo: '.BO', alphavantage: '.BSE', finnhub: '.BO', currencies: ['INR'] },
  TSE: { yahoo: '.TO', alphavantage: '.TO', finnhub: '.TO', currencies: ['CAD'] },
  CVE: { yahoo: '.V', alphavantage: '.V', finnhub: '.V', currencies: ['CAD'] },
  NEOE: { yahoo: '.NE', alphavantage: null, finnhub: null, currencies: ['CAD'] },
  CNSX: { yahoo: '.CN', alphavantage: null, finnhub: null, currencies: ['CAD'] },
  LON: { yahoo: '.L', alphavantage: null, finnhub: null, currencies: ['GBP', 'USD', 'EUR'] },
  FRA: { yahoo: '.F', alphavantage: '.FRA', finnhub: '.F', currencies: ['EUR'] },
  TYO: { yahoo: '.T', alphavantage: '.TYO', finnhub: '.T', currencies: ['JPY'] },
};

const EXCHANGE_ALIASES: Record<string, string> = {
  BSE: 'BOM',
  TSX: 'TSE',
  TSXV: 'CVE',
  NEO: 'NEOE',
  CSE: 'CNSX',
};

const CANADIAN_EXCHANGES = new Set(['TSE', 'CVE', 'NEOE', 'CNSX']);

/** Yahoo-style endings (`XIC.TO`) and trailing codes (`XIC:TO`). */
const EXCHANGE_BY_SUFFIX: Record<string, string> = Object.fromEntries(
  Object.entries(EXCHANGES).filter(([, { yahoo }]) => yahoo).map(([code, { yahoo }]) => [yahoo.slice(1), code]),
);

export type QuoteProvider = 'yahoo' | 'alphavantage' | 'finnhub';

export interface Listing {
  /** Canonical code such as `TSE`; an unsupported exchange keeps the code the user typed. */
  exchange: string;
  symbol: string;
  supported: boolean;
}

function resolveExchangeCode(value: string) {
  const code = Object.hasOwn(EXCHANGE_ALIASES, value) ? EXCHANGE_ALIASES[value] : value;
  return Object.hasOwn(EXCHANGES, code) ? code : null;
}

/** The exchange a ticker names (`TSE:XIC`, `XIC:TO` or `XIC.TO`), or null for a bare symbol. */
export function parseListing(ticker: string): Listing | null {
  const value = ticker.trim().toUpperCase();
  if (value.includes(':')) {
    const [left = '', right = ''] = value.split(':').map((part) => part.trim());
    // A known prefix wins, so `NYSE:V` is Visa and not a TSX Venture listing.
    const prefix = resolveExchangeCode(left);
    if (prefix) return { exchange: prefix, symbol: right, supported: Boolean(right) };
    if (left && Object.hasOwn(EXCHANGE_BY_SUFFIX, right)) {
      return { exchange: EXCHANGE_BY_SUFFIX[right], symbol: left, supported: true };
    }
    return { exchange: left, symbol: right, supported: false };
  }

  const dot = value.lastIndexOf('.');
  const suffix = value.slice(dot + 1);
  if (dot > 0 && Object.hasOwn(EXCHANGE_BY_SUFFIX, suffix)) {
    return { exchange: EXCHANGE_BY_SUFFIX[suffix], symbol: value.slice(0, dot), supported: true };
  }
  return null;
}

/** `BOM:500001`: BSE's own number for a stock. Yahoo does not know all of them, so a miss does not mean a typo. */
export function isBseCode(ticker?: string) {
  const listing = parseListing(ticker ?? '');
  return listing?.exchange === 'BOM' && /^\d{6}$/.test(listing.symbol);
}

/** The provider's own symbol for a listing, or null when it cannot price that exchange. */
export function getProviderSymbol(listing: Listing, provider: QuoteProvider): string | null {
  if (!listing.supported) return null;
  const suffix = EXCHANGES[listing.exchange][provider];
  if (suffix == null) return null;
  // Yahoo writes class shares and trust units with a dash (TSE:BIP.UN is BIP-UN.TO).
  const symbol = provider === 'yahoo' ? listing.symbol.replace(/\./g, '-') : listing.symbol;
  return `${symbol}${suffix}`;
}

/** `MUTF_IN:` is Google Finance's prefix for Indian funds; `AMFI:` is a scheme code confirmed in Nexus. */
export function isIndianFundTicker(ticker?: string) {
  return /^(MUTF_IN|AMFI):/i.test(ticker?.trim() ?? '');
}

/** Currencies a quote for this holding may be in, or null when the ticker and country do not settle it. */
export function getExpectedQuoteCurrencies(ticker: string, country?: string): string[] | null {
  if (isIndianFundTicker(ticker)) return ['INR'];
  const listing = parseListing(ticker);
  if (listing) {
    if (!listing.supported) return [];
    // Canadian exchanges mark their U.S.-dollar units with `.U`.
    if (CANADIAN_EXCHANGES.has(listing.exchange) && /[.-]U$/.test(listing.symbol)) return ['USD'];
    return EXCHANGES[listing.exchange].currencies;
  }
  return isBareIndianSymbol(ticker, country) ? ['INR'] : null;
}

/** A plain symbol held in India is an NSE or BSE listing. Futures (`GC=F`) and U.S. share classes (`BRK.B`) are not. */
export function isBareIndianSymbol(ticker: string, country?: string) {
  return country?.trim().toLowerCase() === 'india' && /^[A-Z0-9&-]+$/i.test(ticker.trim());
}

/** Why a quote cannot belong to this holding, or null when it can. */
export function getQuoteMismatch(ticker: string, currency: string | null | undefined, country?: string): string | null {
  const expected = getExpectedQuoteCurrencies(ticker, country);
  if (!expected || (currency && expected.includes(currency.toUpperCase()))) return null;
  if (expected.length === 0) return getUnsupportedExchangeMessage(ticker);
  return `The quote found for ${ticker} is in ${currency || 'an unknown currency'}, not ${expected.join(' or ')}, so it was not used. Check the exchange in the ticker.`;
}

export function getUnsupportedExchangeMessage(ticker: string) {
  return `Nexus has no price source for the exchange in ${ticker}. Enter the price manually, or use a ticker from a supported exchange.`;
}
