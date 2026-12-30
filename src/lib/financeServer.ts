import { getCloseOfDate, getMarketDate } from './marketCalendar.js';
import type { PriceIssue } from './priceStatus.js';
import { isBseCode,
  getExpectedQuoteCurrencies,
  getProviderSymbol,
  getQuoteMismatch,
  getUnsupportedExchangeMessage,
  isBareIndianSymbol,
  isIndianFundTicker,
  parseListing,
} from './exchanges.js';
import { fetchWithTimeout } from './fetchWithTimeout.js';

/** `XIC:TO` and `TSX:XIC` are the same listing as `TSE:XIC`; everything else is returned unchanged. */
function normalizeExchangeTicker(ticker: string) {
  const listing = ticker.includes(':') ? parseListing(ticker) : null;
  return listing?.supported ? `${listing.exchange}:${listing.symbol}` : ticker.trim();
}

/** Yahoo's symbol, or null for an exchange it does not cover. */
export function getYahooTicker(ticker: string): string | null {
  const listing = parseListing(ticker);
  if (listing) return getProviderSymbol(listing, 'yahoo');
  // Yahoo writes U.S. share classes with a dash (BRK.B is BRK-B).
  return ticker.trim().replace(/^([A-Za-z]+)\.([A-Ca-c])$/, '$1-$2');
}

export interface FundCandidate {
  schemeCode: string;
  name: string;
  nav: number;
  date: string;
  asOf?: number | null;
}

export interface ServerPriceResult {
  price: number | null;
  previousClose: number | null;
  currency: string | null;
  sourceUrl: string | null;
  normalizedTicker: string;
  provider: 'yahoo' | 'massive' | 'amfi' | 'alphavantage' | 'upstox';
  error: string | null;
  /** When this was the market's price (epoch ms), when the source says so. */
  asOf?: number | null;
  issue?: PriceIssue;
  /** Funds that might be this holding, when the match needs the user's confirmation. */
  candidates?: FundCandidate[];
}

// Yahoo answers 429 to a server that claims to be a desktop browser, so say what this is.
const YAHOO_HEADERS = {
  accept: 'application/json',
  'user-agent': 'portfolio-tracker/1.0',
};

const SERVER_YAHOO_COOLDOWN_MS = 5 * 60 * 1000;
const SERVER_YAHOO_CACHE_TTL_MS = 15 * 60 * 1000;
const SERVER_AMFI_CACHE_TTL_MS = 3 * 60 * 60 * 1000;
const SERVER_CACHE_MAX_ENTRIES = 2000;
const SERVER_CLOSE_CACHE_MAX_STALE_MS = 7 * 24 * 60 * 60 * 1000;
const serverYahooCache = new Map<string, {
  price: number;
  previousClose: number | null;
  currency: string | null;
  asOf: number | null;
  savedAt: number;
}>();
const serverMarketCloseCache = new Map<string, {
  price: number;
  previousClose: number | null;
  currency: string | null;
  sourceUrl: string | null;
  normalizedTicker: string;
  provider: 'massive' | 'alphavantage';
  asOf: number | null;
  savedAt: number;
  dayKey: string;
}>();
const inFlightYahooRequests = new Map<string, Promise<ReturnType<typeof buildYahooResult>>>();
const inFlightCloseRequests = new Map<string, Promise<ServerPriceResult>>();
let amfiCache:
  | {
      entries: AmfiNavEntry[];
      savedAt: number;
    }
  | null = null;
let inFlightAmfiEntriesRequest: Promise<AmfiNavEntry[]> | null = null;
let serverYahooCooldownUntil = 0;

interface AmfiNavEntry {
  schemeCode: string;
  isinGrowth: string;
  isinDividend: string;
  schemeName: string;
  nav: number;
  date: string;
}

interface UpstoxInstrumentSearchEntry {
  exchange?: string;
  segment?: string;
  instrument_type?: string;
  instrument_key?: string;
  trading_symbol?: string;
  tradingsymbol?: string;
  short_name?: string;
  exchange_token?: string;
}

/** The price routes are public, so the per-ticker caches must not grow without limit. */
function setBounded<T>(cache: Map<string, T>, key: string, value: T) {
  cache.delete(key);
  cache.set(key, value);
  if (cache.size > SERVER_CACHE_MAX_ENTRIES) {
    cache.delete(cache.keys().next().value as string);
  }
}

async function safeJson(response: Response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function buildYahooResult(
  yahooTicker: string,
  price: unknown,
  previousClose: unknown,
  currency: unknown,
  error: string | null,
  asOf: number | null = null,
  issue?: PriceIssue,
) {
  return {
    price: typeof price === 'number' ? price : null,
    previousClose: typeof previousClose === 'number' ? previousClose : null,
    yahooTicker,
    currency: typeof currency === 'string' ? currency : null,
    sourceUrl: `https://finance.yahoo.com/quote/${encodeURIComponent(yahooTicker)}`,
    error,
    asOf,
    ...(issue ? { issue } : {}),
  };
}

function readServerYahooCache(yahooTicker: string) {
  return serverYahooCache.get(yahooTicker) ?? null;
}

function isFreshServerYahooCache(
  cachedResult: ReturnType<typeof readServerYahooCache>,
  maxAgeMs: number = SERVER_YAHOO_CACHE_TTL_MS,
) {
  if (!cachedResult) return false;
  return cachedResult.savedAt + maxAgeMs > Date.now();
}

function writeServerYahooCache(yahooTicker: string, price: number, previousClose: number | null, currency: string | null, asOf: number | null) {
  setBounded(serverYahooCache, yahooTicker, { price, previousClose, currency, asOf, savedAt: Date.now() });
}

function isServerYahooCooldownActive() {
  return serverYahooCooldownUntil > Date.now();
}

function setServerYahooCooldown() {
  serverYahooCooldownUntil = Date.now() + SERVER_YAHOO_COOLDOWN_MS;
}

function clearServerYahooCooldown() {
  serverYahooCooldownUntil = 0;
}

function getServerDayKey(value: Date = new Date()) {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function readServerMarketCloseCache(provider: 'massive' | 'alphavantage', normalizedTicker: string) {
  return serverMarketCloseCache.get(`${provider}:${normalizedTicker}`) ?? null;
}

function writeServerMarketCloseCache(result: ServerPriceResult) {
  if ((result.provider !== 'massive' && result.provider !== 'alphavantage') || result.price == null) {
    return;
  }

  setBounded(serverMarketCloseCache, `${result.provider}:${result.normalizedTicker}`, {
    price: result.price,
    previousClose: result.previousClose,
    currency: result.currency,
    sourceUrl: result.sourceUrl,
    normalizedTicker: result.normalizedTicker,
    provider: result.provider,
    asOf: result.asOf ?? null,
    savedAt: Date.now(),
    dayKey: getServerDayKey(),
  });
}

function buildCachedServerPriceResult(
  cached: NonNullable<ReturnType<typeof readServerMarketCloseCache>>,
  error: string | null = null,
): ServerPriceResult {
  return {
    price: cached.price,
    previousClose: cached.previousClose,
    currency: cached.currency,
    sourceUrl: cached.sourceUrl,
    normalizedTicker: cached.normalizedTicker,
    provider: cached.provider,
    error,
    asOf: cached.asOf,
  };
}

function isFreshServerMarketCloseCache(cached: ReturnType<typeof readServerMarketCloseCache>) {
  if (!cached) return false;
  return cached.dayKey === getServerDayKey();
}

function isUsableServerMarketCloseCache(cached: ReturnType<typeof readServerMarketCloseCache>) {
  if (!cached) return false;
  return cached.savedAt + SERVER_CLOSE_CACHE_MAX_STALE_MS > Date.now();
}

/** London quotes come in pence (GBp); report pounds. */
function toMajorCurrencyUnit(price: unknown, previousClose: unknown, currency: unknown) {
  const priceValue = typeof price === 'number' && Number.isFinite(price) && price > 0 ? price : null;
  const previousValue = typeof previousClose === 'number' && Number.isFinite(previousClose) ? previousClose : null;
  if (currency === 'GBp' || currency === 'GBX') {
    return {
      price: priceValue == null ? null : priceValue / 100,
      previousClose: previousValue == null ? null : previousValue / 100,
      currency: 'GBP',
    };
  }
  return { price: priceValue, previousClose: previousValue, currency: typeof currency === 'string' ? currency : null };
}

export async function fetchYahooFinancePrice(ticker: string) {
  const yahooTicker = getYahooTicker(ticker);
  if (!yahooTicker) {
    return { ...buildYahooResult(ticker, null, null, null, getUnsupportedExchangeMessage(ticker), null, 'unsupported'), sourceUrl: null };
  }
  const cachedResult = readServerYahooCache(yahooTicker);
  const fromCache = (error: string | null) => buildYahooResult(
    yahooTicker,
    cachedResult?.price,
    cachedResult?.previousClose,
    cachedResult?.currency,
    error,
    cachedResult?.asOf ?? null,
    error ? 'temporary' : undefined,
  );

  if (isFreshServerYahooCache(cachedResult)) return fromCache(null);

  if (isServerYahooCooldownActive()) {
    return fromCache(
      cachedResult
        ? 'Yahoo is temporarily rate-limiting requests. Using the last known server-side Yahoo price for now.'
        : 'Yahoo is temporarily rate-limiting requests (429). Please retry in a few minutes.',
    );
  }

  const inFlightRequest = inFlightYahooRequests.get(yahooTicker);
  if (inFlightRequest) return inFlightRequest;

  const request: Promise<ReturnType<typeof buildYahooResult>> = (async () => {
    let status = 0;
    // The v7 quote endpoint now needs a signed-in session (401), so use the chart endpoint.
    // With range=1d, chartPreviousClose is the previous trading day's close.
    for (const host of ['query1', 'query2']) {
      const response = await fetchWithTimeout(
        `https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooTicker)}?range=1d&interval=1d`,
        { headers: YAHOO_HEADERS },
      ).catch(() => null);
      if (!response) continue;
      status = response.status;

      const meta = (await safeJson(response))?.chart?.result?.[0]?.meta;
      const quote = toMajorCurrencyUnit(
        meta?.regularMarketPrice,
        meta?.previousClose ?? meta?.chartPreviousClose,
        meta?.currency,
      );
      if (response.ok && quote.price != null) {
        clearServerYahooCooldown();
        const asOf = typeof meta.regularMarketTime === 'number' ? meta.regularMarketTime * 1000 : null;
        writeServerYahooCache(yahooTicker, quote.price, quote.previousClose, quote.currency, asOf);
        return buildYahooResult(yahooTicker, quote.price, quote.previousClose, quote.currency, null, asOf);
      }
      if (response.status === 429) {
        setServerYahooCooldown();
        break;
      }
      if (response.status === 404) break;
    }

    if (cachedResult && status !== 404) {
      return fromCache('Yahoo is temporarily unavailable. Using the last known server-side Yahoo price for now.');
    }
    return buildYahooResult(
      yahooTicker,
      null,
      null,
      null,
      status === 404 && isBseCode(ticker)
        ? `Nexus has no price source for ${ticker} yet. The code can still be right; enter the price by hand for now.`
        : status
        ? `Yahoo lookup failed (${status}) for ${yahooTicker}. Try another provider or a different ticker format.`
        : `Yahoo lookup failed for ${yahooTicker}. Try another provider or a different ticker format.`,
      null,
      status === 404 ? 'not_found' : 'temporary',
    );
  })().finally(() => {
    inFlightYahooRequests.delete(yahooTicker);
  });

  inFlightYahooRequests.set(yahooTicker, request);
  return request;
}

async function fetchYahooServerPrice(ticker: string): Promise<ServerPriceResult> {
  const result = await fetchYahooFinancePrice(ticker);
  return {
    price: result.price,
    previousClose: result.previousClose,
    currency: result.currency,
    sourceUrl: result.sourceUrl,
    normalizedTicker: result.yahooTicker,
    provider: 'yahoo',
    error: result.error,
    asOf: result.asOf,
    ...('issue' in result ? { issue: result.issue } : {}),
  };
}

/** Prefer a live quote, then the preferred provider's own (possibly stale) answer, then both errors. */
async function withYahooFallback(preferred: ServerPriceResult | null, yahooTickers: string[]): Promise<ServerPriceResult> {
  if (preferred?.price != null) return preferred;

  let last: ServerPriceResult | null = null;
  let issue: PriceIssue | undefined;
  for (const yahooTicker of yahooTickers) {
    last = await fetchYahooServerPrice(yahooTicker);
    if (last.price != null) return last;
    // The ticker is wrong only when every listing said so.
    if (issue !== 'temporary') issue = last.issue;
  }

  const failure = last ?? preferred!;
  const errors = [preferred?.error, last?.error].filter(Boolean);
  return { ...failure, error: errors.join(' ') || 'Price lookup failed.', issue: issue ?? 'temporary' };
}

interface PriceLookupParams {
  ticker: string;
  name?: string;
  assetClass?: string;
  country?: string;
}

export async function fetchAutoMatchedPrice(params: PriceLookupParams): Promise<ServerPriceResult> {
  const result = await lookUpPrice(params);
  if (result.price == null) return result;

  const problem = result.price > 0
    ? getQuoteMismatch(params.ticker, result.currency, result.provider === 'amfi' ? 'India' : params.country)
    : `No usable price was returned for ${params.ticker}.`;
  return problem ? { ...result, price: null, previousClose: null, asOf: null, error: problem, issue: 'not_found' } : result;
}

async function lookUpPrice(params: PriceLookupParams): Promise<ServerPriceResult> {
  const ticker = params.ticker.trim();
  if (!ticker) {
    return {
      price: null,
      previousClose: null,
      currency: null,
      sourceUrl: null,
      normalizedTicker: '',
      provider: 'yahoo',
      error: 'Ticker is required.',
    };
  }

  if (isIndianMutualFund(params)) {
    return fetchAmfiNavPrice({
      ticker,
      name: params.name || '',
    });
  }

  if (parseListing(ticker)?.supported === false) {
    return {
      price: null,
      previousClose: null,
      currency: null,
      sourceUrl: null,
      normalizedTicker: ticker,
      provider: 'yahoo',
      error: getUnsupportedExchangeMessage(ticker),
      issue: 'unsupported',
    };
  }

  const listing = normalizeExchangeTicker(ticker);

  if (isIndianStock({ ...params, ticker: listing })) {
    const upstoxResult = process.env.UPSTOX_ACCESS_TOKEN?.trim() ? await fetchUpstoxIndiaStockPrice(listing) : null;
    const isBareSymbol = !/[:.]/.test(listing);
    return withYahooFallback(upstoxResult, isBareSymbol ? [`NSE:${listing}`, `BOM:${listing}`] : [listing]);
  }

  if (normalizeTickerForAlphaVantageCanada(listing)) {
    const alphaVantageResult = process.env.ALPHA_VANTAGE_API_KEY?.trim()
      ? await fetchAlphaVantageCanadaClosePrice(listing)
      : null;
    return withYahooFallback(alphaVantageResult, [listing]);
  }

  if (isMassiveCandidate(listing)) {
    const massiveResult = process.env.MASSIVE_API_KEY?.trim() ? await fetchMassivePreviousClosePrice(listing) : null;
    // A bare symbol held in Canada is usually a U.S. listing (VTI); try Toronto only when there is none (XEQT).
    const isCanadianHolding = params.country?.trim().toLowerCase() === 'canada' && !listing.includes(':');
    return withYahooFallback(massiveResult, isCanadianHolding ? [listing, `TSE:${listing}`] : [listing]);
  }

  return fetchYahooServerPrice(listing);
}

async function fetchAlphaVantageCanadaClosePrice(ticker: string): Promise<ServerPriceResult> {
  const apiKey = process.env.ALPHA_VANTAGE_API_KEY?.trim();
  const normalizedTicker = normalizeTickerForAlphaVantageCanada(ticker);
  const cachedResult = normalizedTicker ? readServerMarketCloseCache('alphavantage', normalizedTicker) : null;
  const inFlightKey = normalizedTicker ? `alphavantage:${normalizedTicker}` : null;

  if (!normalizedTicker) {
    return {
      price: null,
      previousClose: null,
      currency: 'CAD',
      sourceUrl: null,
      normalizedTicker: ticker,
      provider: 'alphavantage',
      error: 'Ticker is not a supported Canadian stock symbol for Alpha Vantage auto-matching.',
    };
  }

  if (isFreshServerMarketCloseCache(cachedResult)) {
    return buildCachedServerPriceResult(cachedResult);
  }

  if (inFlightKey) {
    const existingRequest = inFlightCloseRequests.get(inFlightKey);
    if (existingRequest) {
      return existingRequest;
    }
  }

  if (!apiKey) {
    return {
      price: null,
      previousClose: null,
      currency: 'CAD',
      sourceUrl: null,
      normalizedTicker,
      provider: 'alphavantage',
      error: 'Alpha Vantage API key is missing.',
    };
  }

  const url =
    `https://www.alphavantage.co/query?function=TIME_SERIES_DAILY&symbol=${encodeURIComponent(normalizedTicker)}` +
    `&outputsize=compact&apikey=${encodeURIComponent(apiKey)}`;

  const request: Promise<ServerPriceResult> = (async () => {
    const response = await fetchWithTimeout(url);
    const data = await safeJson(response);
    const timeSeries = data?.['Time Series (Daily)'];
    const sortedDates = timeSeries ? Object.keys(timeSeries).sort((left, right) => right.localeCompare(left)) : [];
    const latestEntry = sortedDates[0] ? timeSeries?.[sortedDates[0]] : null;
    const previousEntry = sortedDates[1] ? timeSeries?.[sortedDates[1]] : null;
    const closePrice = Number.parseFloat(latestEntry?.['4. close'] || '');
    const previousClose = Number.parseFloat(previousEntry?.['4. close'] || '');

    if (response.ok && Number.isFinite(closePrice) && closePrice > 0) {
      const result = {
        price: closePrice,
        previousClose: Number.isFinite(previousClose) ? previousClose : null,
        currency: 'CAD',
        sourceUrl: buildAlphaVantageQuoteUrl(normalizedTicker),
        normalizedTicker,
        provider: 'alphavantage',
        error: null,
        asOf: getCloseOfDate('CA', sortedDates[0]),
      } satisfies ServerPriceResult;
      writeServerMarketCloseCache(result);
      return result;
    }

    if (isUsableServerMarketCloseCache(cachedResult)) {
      return buildCachedServerPriceResult(
        cachedResult,
        'Alpha Vantage did not return a fresh close price today. Using the last cached Canada close for now.',
      );
    }

    return {
      price: null,
      previousClose: null,
      currency: 'CAD',
      sourceUrl: buildAlphaVantageQuoteUrl(normalizedTicker),
      normalizedTicker,
      provider: 'alphavantage',
      error: data?.Note || data?.Information || data?.['Error Message'] || `Alpha Vantage did not return a usable close price for ${normalizedTicker}.`,
    } satisfies ServerPriceResult;
  })().catch(() => {
    if (isUsableServerMarketCloseCache(cachedResult)) {
      return buildCachedServerPriceResult(
        cachedResult,
        'Alpha Vantage is temporarily unavailable. Using the last cached Canada close for now.',
      );
    }
    return {
      price: null,
      previousClose: null,
      currency: 'CAD',
      sourceUrl: buildAlphaVantageQuoteUrl(normalizedTicker),
      normalizedTicker,
      provider: 'alphavantage',
      error: `Alpha Vantage lookup failed for ${normalizedTicker}.`,
    } satisfies ServerPriceResult;
  }).finally(() => {
    if (inFlightKey) {
      inFlightCloseRequests.delete(inFlightKey);
    }
  });

  if (inFlightKey) {
    inFlightCloseRequests.set(inFlightKey, request);
  }

  return request;
}

async function fetchMassivePreviousClosePrice(ticker: string): Promise<ServerPriceResult> {
  const apiKey = process.env.MASSIVE_API_KEY?.trim();
  const normalizedTicker = normalizeTickerForMassive(ticker);
  const cachedResult = normalizedTicker ? readServerMarketCloseCache('massive', normalizedTicker) : null;
  const inFlightKey = normalizedTicker ? `massive:${normalizedTicker}` : null;

  if (!normalizedTicker) {
    return {
      price: null,
      previousClose: null,
      currency: null,
      sourceUrl: null,
      normalizedTicker: ticker,
      provider: 'massive',
      error: 'Ticker is not a supported U.S. symbol for Massive auto-matching.',
    };
  }

  if (isFreshServerMarketCloseCache(cachedResult)) {
    return buildCachedServerPriceResult(cachedResult);
  }

  if (inFlightKey) {
    const existingRequest = inFlightCloseRequests.get(inFlightKey);
    if (existingRequest) {
      return existingRequest;
    }
  }

  if (!apiKey) {
    return {
      price: null,
      previousClose: null,
      currency: null,
      sourceUrl: null,
      normalizedTicker,
      provider: 'massive',
      error: 'Massive API key is missing.',
    };
  }

  const now = new Date();
  const toDate = formatDateForApi(now);
  const fromDate = formatDateForApi(new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000));
  const url =
    `https://api.massive.com/v2/aggs/ticker/${encodeURIComponent(normalizedTicker)}` +
    `/range/1/day/${fromDate}/${toDate}?adjusted=true&sort=asc&limit=10&apiKey=${encodeURIComponent(apiKey)}`;

  const request = (async () => {
    const response = await fetchWithTimeout(url);
    const data = await safeJson(response);
    const results = Array.isArray(data?.results) ? data.results : [];
    const latestBar = results.at(-1);
    const priorBar = results.length > 1 ? results.at(-2) : null;
    const closePrice = Number(latestBar?.c);
    const previousClose = Number(priorBar?.c);

    if (response.ok && Number.isFinite(closePrice) && closePrice > 0) {
      const result = {
        price: closePrice,
        previousClose: Number.isFinite(previousClose) ? previousClose : null,
        currency: inferServerCurrencyFromTicker(normalizedTicker),
        sourceUrl: `https://massive.com/stocks/${encodeURIComponent(normalizedTicker)}`,
        normalizedTicker,
        provider: 'massive',
        error: null,
        // A daily bar carries the start of its trading day.
        asOf: typeof latestBar.t === 'number' ? getCloseOfDate('US', getMarketDate('US', latestBar.t)) : null,
      } satisfies ServerPriceResult;
      writeServerMarketCloseCache(result);
      return result;
    }

    if (isUsableServerMarketCloseCache(cachedResult)) {
      return buildCachedServerPriceResult(
        cachedResult,
        'Massive did not return a fresh close price today. Using the last cached U.S. close for now.',
      );
    }

    return {
      price: null,
      previousClose: null,
      currency: inferServerCurrencyFromTicker(normalizedTicker),
      sourceUrl: `https://massive.com/stocks/${encodeURIComponent(normalizedTicker)}`,
      normalizedTicker,
      provider: 'massive',
      error: data?.error || data?.message || `Massive did not return a usable close price for ${normalizedTicker}.`,
    } satisfies ServerPriceResult;
  })().catch(() => {
    if (isUsableServerMarketCloseCache(cachedResult)) {
      return buildCachedServerPriceResult(
        cachedResult,
        'Massive is temporarily unavailable. Using the last cached U.S. close for now.',
      );
    }
    return {
      price: null,
      previousClose: null,
      currency: inferServerCurrencyFromTicker(normalizedTicker),
      sourceUrl: `https://massive.com/stocks/${encodeURIComponent(normalizedTicker)}`,
      normalizedTicker,
      provider: 'massive',
      error: `Massive lookup failed for ${normalizedTicker}.`,
    } satisfies ServerPriceResult;
  }).finally(() => {
    if (inFlightKey) {
      inFlightCloseRequests.delete(inFlightKey);
    }
  });

  if (inFlightKey) {
    inFlightCloseRequests.set(inFlightKey, request);
  }

  return request;
}

async function fetchAmfiNavPrice(params: { ticker: string; name: string }): Promise<ServerPriceResult> {
  const entries = await getAmfiNavEntries().catch(() => null);
  const match = entries ? matchAmfiScheme(entries, params) : null;
  const base = {
    previousClose: null,
    currency: 'INR',
    sourceUrl: 'https://www.amfiindia.com/net-asset-value/nav-download',
    provider: 'amfi' as const,
  };

  if (match?.scheme) {
    return { ...base, price: match.scheme.nav, normalizedTicker: match.scheme.schemeCode, error: null, asOf: parseNavDate(match.scheme.date) };
  }

  const candidates = match?.candidates ?? [];
  return {
    ...base,
    price: null,
    normalizedTicker: params.ticker,
    error: !match
      ? 'AMFI is temporarily unavailable. Please retry later.'
      : match.outdated
        ? `AMFI last published a NAV for this scheme on ${match.outdated.date}, so it was not used.`
        : candidates.length > 0
          ? 'Confirm which fund this is: open Edit Ticker, check the quote and pick the exact plan and option.'
          : 'No AMFI scheme matches this fund. Edit the ticker and enter its AMFI scheme code or ISIN.',
    issue: !match ? 'temporary' : candidates.length > 0 ? 'confirm_fund' : 'not_found',
    ...(candidates.length > 0 ? { candidates } : {}),
  };
}

/** AMFI dates look like 28-Dec-2026. */
function parseNavDate(date: string) {
  const time = Date.parse(`${date.replace(/-/g, ' ')} UTC`);
  return Number.isNaN(time) ? null : getCloseOfDate('IN_FUND', new Date(time).toISOString().slice(0, 10));
}

async function getAmfiNavEntries() {
  if (amfiCache && amfiCache.savedAt + SERVER_AMFI_CACHE_TTL_MS > Date.now()) {
    return amfiCache.entries;
  }

  if (inFlightAmfiEntriesRequest) {
    return inFlightAmfiEntriesRequest;
  }

  const request = (async () => {
    try {
      const response = await fetchWithTimeout('https://portal.amfiindia.com/spages/NAVAll.txt', {}, 25_000);
      if (response.ok === false) throw new Error(`AMFI returned ${response.status}.`);
      const entries = parseAmfiNavText(await response.text());
      if (entries.length === 0) throw new Error('AMFI returned no readable NAV rows.');
      amfiCache = { entries, savedAt: Date.now() };
      return entries;
    } catch (error) {
      if (amfiCache) return amfiCache.entries;
      throw error;
    }
  })().finally(() => {
    inFlightAmfiEntriesRequest = null;
  });

  inFlightAmfiEntriesRequest = request;
  return request;
}

/**
 * AMFI's NAVAll.txt. Columns are located from the header row because the file has changed shape:
 * older files end `Scheme Name;Net Asset Value;Date`, newer ones `Scheme Name;Plan;Option;Net Asset Value;Date`.
 */
export function parseAmfiNavText(text: string): AmfiNavEntry[] {
  let columns: { name: number; plan: number; option: number; nav: number; date: number } | null = null;
  const entries: AmfiNavEntry[] = [];

  for (const line of text.split('\n')) {
    if (!line.includes(';')) continue;
    const parts = line.split(';').map((part) => part.trim());

    if (/^scheme code$/i.test(parts[0])) {
      const find = (label: string) => parts.findIndex((part) => part.toLowerCase() === label);
      columns = {
        name: find('scheme name'),
        plan: find('plan'),
        option: find('option'),
        nav: find('net asset value'),
        date: find('date'),
      };
      continue;
    }
    if (!/^\d+$/.test(parts[0])) continue;

    const { name, plan, option, nav, date } = columns && columns.name >= 0 && columns.nav >= 0
      ? columns
      : parts.length >= 8
        ? { name: 3, plan: 4, option: 5, nav: 6, date: 7 }
        : { name: 3, plan: -1, option: -1, nav: 4, date: 5 };
    const navValue = Number(parts[nav]);
    if (!parts[name] || !parts[nav] || !Number.isFinite(navValue) || navValue <= 0) continue;

    entries.push({
      schemeCode: parts[0],
      isinGrowth: parts[1] ?? '',
      isinDividend: parts[2] ?? '',
      schemeName: [parts[name], parts[plan], parts[option]].filter(Boolean).join(' - '),
      nav: navValue,
      date: parts[date] ?? '',
    });
  }

  return entries;
}

const AMFI_OUTDATED_NAV_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_FUND_CANDIDATES = 8;

/** AMFI keeps closed and merged schemes in the file with their last NAV, sometimes years old. */
function getCurrentAmfiEntries(entries: AmfiNavEntry[]) {
  const times = entries.map((entry) => Date.parse(`${entry.date.replace(/-/g, ' ')} UTC`));
  const newest = times.reduce((latest, time) => (time > latest ? time : latest), 0);
  return new Set(entries.filter((_, index) => !(newest - times[index] > AMFI_OUTDATED_NAV_MS)));
}

/**
 * A scheme code or ISIN names one scheme. A name does so only when it states the plan and the option and
 * every word agrees with exactly one scheme; Direct and Regular plans, and Growth and IDCW options, have
 * different NAVs, so anything less comes back as candidates for the user to confirm.
 */
export function matchAmfiScheme(
  entries: AmfiNavEntry[],
  params: { ticker: string; name: string },
): { scheme?: AmfiNavEntry; outdated?: AmfiNavEntry; candidates: FundCandidate[] } {
  const current = getCurrentAmfiEntries(entries);
  const code = params.ticker.trim().toUpperCase().replace(/^(MUTF_IN|AMFI):/, '').trim();

  const exact = entries.find((entry) => entry.schemeCode === code)
    ?? (/^INF[0-9A-Z]{9}$/.test(code)
      ? entries.find((entry) => entry.isinGrowth === code || entry.isinDividend === code)
      : undefined);
  if (exact) return current.has(exact) ? { scheme: exact, candidates: [] } : { outdated: exact, candidates: [] };
  // A code that AMFI does not list is a mistake to correct, not a reason to guess from the name.
  if (/^AMFI:/i.test(params.ticker.trim())) return { candidates: [] };

  const nameKey = getFundNameKey(params.name);
  if (nameKey) {
    const sameName = [...current].filter((entry) => getFundNameKey(entry.schemeName) === nameKey);
    if (sameName.length === 1) return { scheme: sameName[0], candidates: [] };
  }

  const byName = rankFundCandidates(current, params.name);
  if (byName.length > 0) return { candidates: byName };
  // Google's fund codes abbreviate the name and end in an id: SAMP_FUND_FLEX_1ABCDE.
  const codeWords = code.includes('_') ? code.split('_').slice(0, -1).join(' ') : '';
  return { candidates: rankFundCandidates(current, codeWords) };
}

/** Every word of a fund name in a fixed order, or null unless it states both the plan and the option. */
function getFundNameKey(value: string) {
  const words = normalizeFundName(value)
    .replace(/\bincome distribution cum capital withdrawal\b|\bdividend\b/g, 'idcw')
    .split(' ')
    .filter((word) => word && !['fund', 'plan', 'option', 'the'].includes(word));
  const count = (...options: string[]) => options.filter((option) => words.includes(option)).length;
  if (count('direct', 'regular') !== 1 || count('growth', 'idcw', 'bonus') === 0) return null;
  return words.sort().join(' ');
}

function rankFundCandidates(entries: Iterable<AmfiNavEntry>, query: string): FundCandidate[] {
  const queryWords = tokenizeFundName(query);
  if (queryWords.length === 0) return [];
  const queryFlags = extractFundFlags(query);

  const ranked: Array<{ entry: AmfiNavEntry; score: number }> = [];
  for (const entry of entries) {
    const entryWords = tokenizeFundName(entry.schemeName);
    const shared = queryWords.filter((word) => (
      entryWords.some((entryWord) => entryWord === word || (word.length >= 3 && entryWord.startsWith(word)))
    )).length;
    if (shared / queryWords.length < 0.6) continue;

    const entryFlags = extractFundFlags(entry.schemeName);
    const sameFlags = (['direct', 'regular', 'growth', 'idcw'] as const)
      .filter((flag) => queryFlags[flag] && entryFlags[flag]).length;
    ranked.push({ entry, score: (shared / Math.max(queryWords.length, entryWords.length)) * 10 + sameFlags });
  }

  return ranked
    .sort((left, right) => right.score - left.score)
    .slice(0, MAX_FUND_CANDIDATES)
    .map(({ entry }) => ({ schemeCode: entry.schemeCode, name: entry.schemeName, nav: entry.nav, date: entry.date, asOf: parseNavDate(entry.date) }));
}

function tokenizeFundName(value: string) {
  return normalizeFundName(value)
    .split(' ')
    .filter(Boolean)
    .filter((token) => !AMFI_STOPWORDS.has(token));
}

function normalizeFundName(value: string) {
  return value
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractFundFlags(value: string) {
  const normalized = normalizeFundName(value);
  return {
    direct: normalized.includes('direct'),
    regular: normalized.includes('regular'),
    growth: normalized.includes('growth'),
    idcw: normalized.includes('idcw') || normalized.includes('dividend'),
  };
}

function countCommonTokens(left: string[], right: string[]) {
  const rightSet = new Set(right);
  return left.filter((token) => rightSet.has(token)).length;
}

function isIndianMutualFund(params: { ticker?: string; assetClass?: string; country?: string }) {
  const assetClass = params.assetClass?.trim().toLowerCase();
  const country = params.country?.trim().toLowerCase();
  const ticker = params.ticker?.trim().toUpperCase() || '';

  if (isIndianFundTicker(ticker)) return true;
  if (country !== 'india' || assetClass === 'stocks') return false;

  if (
    assetClass === 'mutual fund' ||
    assetClass === 'mutual funds' ||
    assetClass === 'mf' ||
    assetClass === 'mfs' ||
    assetClass?.includes('mutual') ||
    assetClass?.includes('fund')
  ) {
    return true;
  }

  return /^\d{5,}$/.test(ticker) || /^INF[0-9A-Z]{9}$/.test(ticker) || /^OP[0-9A-Z.]+$/.test(ticker);
}

function isIndianStock(params: { ticker?: string; assetClass?: string; country?: string }) {
  const ticker = params.ticker?.trim().toUpperCase() || '';
  const assetClass = params.assetClass?.trim().toLowerCase();
  const country = params.country?.trim().toLowerCase();
  return (
    (country === 'india' && assetClass === 'stocks') ||
    isBareIndianSymbol(ticker, country) ||
    ticker.startsWith('NSE:') ||
    ticker.startsWith('BOM:')
  );
}

function normalizeTickerForUpstoxSearch(ticker: string) {
  const rawTicker = ticker.trim().toUpperCase();
  if (!rawTicker) return null;
  if (!rawTicker.includes(':')) {
    return {
      query: rawTicker,
      exchange: undefined as 'NSE' | 'BSE' | undefined,
    };
  }

  const [exchange, symbol] = rawTicker.split(':');
  if (!symbol) return null;
  if (exchange === 'NSE') return { query: symbol.trim(), exchange: 'NSE' as const };
  if (exchange === 'BOM') return { query: symbol.trim(), exchange: 'BSE' as const };
  return null;
}

function getUpstoxHeaders(accessToken: string) {
  return {
    Accept: 'application/json',
    Authorization: `Bearer ${accessToken}`,
  };
}

function buildUpstoxSearchUrl(query: string, exchange?: 'NSE' | 'BSE') {
  const url = new URL('https://api.upstox.com/v2/instruments/search');
  url.searchParams.set('query', query.slice(0, 50));
  url.searchParams.set('segments', 'EQ');
  url.searchParams.set('records', '30');
  if (exchange) url.searchParams.set('exchanges', exchange);
  return url;
}

function extractUpstoxSearchResults(payload: any): UpstoxInstrumentSearchEntry[] {
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.data?.results)) return payload.data.results;
  if (Array.isArray(payload?.results)) return payload.results;
  return [];
}

function selectUpstoxInstrumentMatch(
  results: UpstoxInstrumentSearchEntry[],
  query: string,
  exchange?: 'NSE' | 'BSE',
) {
  const normalizedQuery = query.trim().toUpperCase();
  const filtered = results.filter((entry) => {
    if (exchange && String(entry.exchange || '').toUpperCase() !== exchange) return false;
    const segment = String(entry.segment || '').toUpperCase();
    // BSE rows carry a series code (A, X…) as instrument_type, so the segment is what marks equity.
    return segment.includes('_EQ') || segment === 'EQ' || segment === '';
  });

  return (
    filtered.find((entry) =>
      String(entry.trading_symbol || entry.tradingsymbol || '').toUpperCase() === normalizedQuery ||
      String(entry.exchange_token || '').toUpperCase() === normalizedQuery ||
      String(entry.short_name || '').toUpperCase() === normalizedQuery
    ) ||
    // Never price a holding from a merely similar instrument.
    null
  );
}

async function fetchUpstoxIndiaStockPrice(ticker: string): Promise<ServerPriceResult> {
  const target = normalizeTickerForUpstoxSearch(ticker);
  if (!target) {
    return {
      price: null,
      previousClose: null,
      currency: 'INR',
      sourceUrl: null,
      normalizedTicker: ticker,
      provider: 'upstox',
      error: 'Ticker is not a supported India stock symbol for Upstox.',
    };
  }

  const accessToken = process.env.UPSTOX_ACCESS_TOKEN?.trim();
  if (!accessToken) {
    return {
      price: null,
      previousClose: null,
      currency: 'INR',
      sourceUrl: null,
      normalizedTicker: ticker,
      provider: 'upstox',
      error: 'Upstox is configured for system India stock pricing, but the server access token is missing or expired.',
    };
  }

  try {
    const searchUrl = buildUpstoxSearchUrl(target.query, target.exchange);

    const searchResponse = await fetchWithTimeout(searchUrl.toString(), {
      headers: getUpstoxHeaders(accessToken),
    });
    const searchData = await safeJson(searchResponse);

    if (searchResponse.status === 401) {
      return {
        price: null,
        previousClose: null,
        currency: 'INR',
        sourceUrl: null,
        normalizedTicker: ticker,
        provider: 'upstox',
        error: 'The Upstox access token has expired. Upstox system pricing must be re-authorized daily.',
      };
    }

    const match = selectUpstoxInstrumentMatch(extractUpstoxSearchResults(searchData), target.query, target.exchange);
    if (!searchResponse.ok || !match?.instrument_key) {
      return {
        price: null,
        previousClose: null,
        currency: 'INR',
        sourceUrl: null,
        normalizedTicker: ticker,
        provider: 'upstox',
        error: `Upstox could not resolve an India stock instrument for ${ticker}.`,
      };
    }

    const quoteUrl = new URL('https://api.upstox.com/v2/market-quote/quotes');
    quoteUrl.searchParams.set('instrument_key', match.instrument_key);
    const quoteResponse = await fetchWithTimeout(quoteUrl.toString(), {
      headers: getUpstoxHeaders(accessToken),
    });
    const quoteData = await safeJson(quoteResponse);

    if (quoteResponse.status === 401) {
      return {
        price: null,
        previousClose: null,
        currency: 'INR',
        sourceUrl: null,
        normalizedTicker: match.instrument_key,
        provider: 'upstox',
        error: 'The Upstox access token has expired. Upstox system pricing must be re-authorized daily.',
      };
    }

    const quoteRecord = quoteData?.data?.[match.instrument_key] || Object.values(quoteData?.data || {})[0];
    const lastPrice = typeof quoteRecord?.last_price === 'number' ? quoteRecord.last_price : null;
    const previousClose = typeof quoteRecord?.ohlc?.close === 'number' ? quoteRecord.ohlc.close : null;

    return {
      price: lastPrice,
      previousClose,
      currency: 'INR',
      sourceUrl: `https://upstox.com/stocks/${encodeURIComponent(String(match.trading_symbol || match.tradingsymbol || target.query))}-share-price/`,
      normalizedTicker: match.instrument_key,
      provider: 'upstox',
      asOf: Number(quoteRecord?.last_trade_time) > 0 ? Number(quoteRecord.last_trade_time) : null,
      error: lastPrice == null ? `Upstox did not return a usable quote for ${ticker}.` : null,
    };
  } catch {
    return {
      price: null,
      previousClose: null,
      currency: 'INR',
      sourceUrl: null,
      normalizedTicker: ticker,
      provider: 'upstox',
      error: `Upstox lookup failed for ${ticker}.`,
    };
  }
}

function isMassiveCandidate(ticker: string) {
  return Boolean(normalizeTickerForMassive(ticker));
}

function normalizeTickerForMassive(ticker: string) {
  const rawTicker = ticker.trim().toUpperCase();
  if (!rawTicker) return '';
  if (rawTicker.includes(':')) {
    const listing = parseListing(rawTicker);
    // An empty Yahoo suffix marks the U.S. exchanges.
    return listing && getProviderSymbol(listing, 'yahoo') === listing.symbol.replace(/\./g, '-') ? listing.symbol : '';
  }
  if (rawTicker.includes('.')) return '';
  return /^[A-Z0-9.-]+$/.test(rawTicker) ? rawTicker : '';
}

function normalizeTickerForAlphaVantageCanada(ticker: string) {
  const rawTicker = ticker.trim().toUpperCase();
  if (!rawTicker) return '';
  if (rawTicker.startsWith('TSE:')) {
    const symbol = rawTicker.split(':')[1] || '';
    return symbol ? `${symbol}.TRT` : '';
  }
  if (rawTicker.startsWith('CVE:')) {
    const symbol = rawTicker.split(':')[1] || '';
    return symbol ? `${symbol}.TRV` : '';
  }
  if (rawTicker.endsWith('.TO')) {
    return `${rawTicker.slice(0, -3)}.TRT`;
  }
  if (rawTicker.endsWith('.V')) {
    return `${rawTicker.slice(0, -2)}.TRV`;
  }
  return '';
}

function inferServerCurrencyFromTicker(ticker: string) {
  return getExpectedQuoteCurrencies(ticker)?.[0] ?? 'USD';
}

function formatDateForApi(value: Date) {
  return value.toISOString().slice(0, 10);
}

function buildAlphaVantageQuoteUrl(ticker: string) {
  return `https://www.alphavantage.co/query?function=TIME_SERIES_DAILY&symbol=${encodeURIComponent(ticker)}`;
}

const AMFI_STOPWORDS = new Set([
  'fund',
  'plan',
  'option',
  'mutual',
  'direct',
  'regular',
  'growth',
  'idcw',
  'dividend',
  'payout',
  'reinvestment',
  'reinvest',
  'monthly',
  'weekly',
  'daily',
  'quarterly',
  'annual',
  'bonus',
  'income',
]);

export interface InstrumentSuggestion {
  displayName: string;
  ticker: string;
  exchange: string;
  instrumentType: string;
  currency: string;
  source: 'yahoo' | 'upstox' | 'amfi';
  confidence: number;
}

async function searchYahooInstruments(query: string): Promise<InstrumentSuggestion[]> {
  if (!query.trim()) return [];
  try {
    const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(query.trim())}&lang=en-US&region=US`;
    const response = await fetchWithTimeout(url, { headers: YAHOO_HEADERS });
    const data: any = await safeJson(response);
    const quotes = Array.isArray(data?.quotes) ? data.quotes : [];
    return quotes
      .filter((q: any) => q?.symbol && ['EQUITY', 'ETF', 'MUTUALFUND'].includes(q.quoteType))
      .map((q: any) => ({
        displayName: q.shortname || q.longname || q.symbol,
        ticker: q.symbol,
        exchange: (q.exchange || '').toUpperCase(),
        instrumentType: q.quoteType === 'ETF' ? 'ETF' : q.quoteType === 'MUTUALFUND' ? 'MUTUAL_FUND' : 'STOCK',
        currency: (q.currency || inferServerCurrencyFromTicker(String(q.symbol).toUpperCase())).toUpperCase(),
        source: 'yahoo' as const,
        confidence: 0.8,
      }));
  } catch {
    return [];
  }
}

async function searchUpstoxInstruments(query: string): Promise<InstrumentSuggestion[]> {
  const accessToken = process.env.UPSTOX_ACCESS_TOKEN?.trim();
  if (!accessToken || !query.trim()) return [];

  try {
    const searchUrl = buildUpstoxSearchUrl(query.trim().toUpperCase());

    const response = await fetchWithTimeout(searchUrl.toString(), { headers: getUpstoxHeaders(accessToken) });
    if (response.status === 401) return [];
    const data: any = await safeJson(response);
    const results = extractUpstoxSearchResults(data);
    return results
      .filter((r: any) => r.trading_symbol || r.tradingsymbol)
      .map((r: any) => ({
        displayName: r.short_name || r.trading_symbol || r.tradingsymbol,
        ticker: `${String(r.exchange).toUpperCase() === 'BSE' ? 'BOM' : 'NSE'}:${r.trading_symbol || r.tradingsymbol}`,
        exchange: String(r.exchange || 'NSE').toUpperCase(),
        instrumentType: 'STOCK',
        currency: 'INR',
        source: 'upstox' as const,
        confidence: 0.85,
      }));
  } catch {
    return [];
  }
}

async function searchAmfiInstruments(query: string): Promise<InstrumentSuggestion[]> {
  if (!query.trim()) return [];
  try {
    const entries = await getAmfiNavEntries();
    const q = query.trim().toLowerCase();
    const qTokens = tokenizeFundName(q);
    const scored: Array<InstrumentSuggestion & { score: number }> = [];

    for (const entry of entries) {
      const entryTokens = tokenizeFundName(entry.schemeName);
      const common = countCommonTokens(qTokens, entryTokens);
      if (common === 0) continue;
      const nameContains = normalizeFundName(entry.schemeName).includes(normalizeFundName(q));
      const totalTokens = Math.max(qTokens.length, entryTokens.length);
      const score = totalTokens > 0 ? common / totalTokens : 0;

      if (score >= 0.3 || nameContains) {
        scored.push({
          displayName: entry.schemeName,
          ticker: entry.schemeCode,
          exchange: 'AMFI',
          instrumentType: 'MUTUAL_FUND',
          currency: 'INR',
          source: 'amfi',
          confidence: nameContains ? 0.92 : Math.min(0.5 + score * 0.5, 0.85),
          score: nameContains ? 1 : score,
        });
      }
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, 15).map(({ score: _s, ...rest }) => rest);
  } catch {
    return [];
  }
}

export async function searchInstruments(params: {
  q: string;
  country?: string;
  assetClass?: string;
}): Promise<InstrumentSuggestion[]> {
  const q = params.q?.trim() || '';
  if (!q || q.length < 2) return [];

  const country = (params.country || '').trim().toLowerCase();
  const assetClass = (params.assetClass || '').trim().toLowerCase();

  const all: InstrumentSuggestion[] = [];
  const sources = new Set<string>();

  if (country === 'india' && (assetClass.includes('mutual') || assetClass.includes('fund') || assetClass === '')) {
    const amfi = await searchAmfiInstruments(q);
    for (const s of amfi) {
      const key = `${s.source}:${s.ticker}`;
      if (!sources.has(key)) { sources.add(key); all.push(s); }
    }
  }

  if (country === 'india' && (assetClass === 'stocks' || assetClass === '')) {
    const upstox = await searchUpstoxInstruments(q);
    for (const s of upstox) {
      const key = `${s.source}:${s.ticker}`;
      if (!sources.has(key)) { sources.add(key); all.push(s); }
    }
  }

  if (country !== 'india' || !(assetClass.includes('mutual') || assetClass.includes('fund'))) {
    const yahoo = (await searchYahooInstruments(q))
      .filter((s) => country !== 'india' || s.currency === 'INR' || assetClass === '');
    for (const s of yahoo) {
      const key = `${s.source}:${s.ticker}`;
      if (!sources.has(key)) { sources.add(key); all.push(s); }
    }
  }

  all.sort((a, b) => b.confidence - a.confidence);
  return all.slice(0, 20);
}
