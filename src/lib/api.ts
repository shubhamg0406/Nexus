import {
  getExpectedQuoteCurrencies,
  getProviderSymbol,
  getQuoteMismatch,
  isIndianFundTicker,
  parseListing,
} from './exchanges.js';
import { getCloseOfDate, getMarket } from './marketCalendar.js';
import { fetchWithTimeout } from './fetchWithTimeout.js';
import type { PriceIssue } from './priceStatus.js';

export type PriceProvider = 'yahoo' | 'alphavantage' | 'finnhub';
export type ResolvedPriceProvider = PriceProvider | 'massive' | 'amfi' | 'upstox' | 'gold';

export interface PriceProviderSettings {
  alphaVantageApiKey: string;
  finnhubApiKey: string;
  primaryProvider: PriceProvider;
  secondaryProvider: PriceProvider;
}

export interface PriceFetchResult {
  price: number | null;
  previousClose?: number | null;
  provider: ResolvedPriceProvider;
  normalizedTicker?: string;
  currency?: string;
  sourceUrl?: string;
  /** With a price, it means the price is an earlier one and the lookup itself failed. */
  error?: string;
  /** When this was the market's price (epoch ms); null when the source does not say. */
  asOf?: number | null;
  issue?: PriceIssue;
  /** Indian funds that might be this holding; the user has to pick one before it can be priced. */
  candidates?: FundCandidate[];
}

export interface FundCandidate {
  schemeCode: string;
  name: string;
  nav: number;
  date: string;
  /** `date` as a time; missing when it could not be read. */
  asOf?: number | null;
}

interface CachedPriceResult {
  price: number;
  previousClose?: number | null;
  currency?: string;
  sourceUrl?: string;
  normalizedTicker?: string;
  asOf: number | null;
  savedAt: number;
}

export const DEFAULT_PRICE_PROVIDER_SETTINGS: PriceProviderSettings = {
  alphaVantageApiKey: '',
  finnhubApiKey: '',
  primaryProvider: 'yahoo',
  secondaryProvider: 'alphavantage',
};

const YAHOO_COOLDOWN_MS = 5 * 60 * 1000;

export async function fetchExchangeRates(base: string = 'USD'): Promise<Record<string, number> | null> {
  const normalizedBase = base.trim().toUpperCase();
  const sources = [
    `https://open.er-api.com/v6/latest/${encodeURIComponent(normalizedBase)}`,
    `https://api.frankfurter.dev/v1/latest?base=${encodeURIComponent(normalizedBase)}`,
  ];

  for (const source of sources) {
    try {
      const response = await fetchWithTimeout(source);
      if (response.ok === false) continue;
      const data = await response.json();
      if (data?.result === 'error' || !data?.rates || Object.keys(data.rates).length === 0) continue;
      return { ...data.rates, [normalizedBase]: 1 };
    } catch (error) {
      console.warn('Exchange rate source failed:', error);
    }
  }

  console.error('Failed to fetch exchange rates from every source.');
  return null;
}

export async function fetchHistoricalExchangeRate(date: string, from: string, to: string) {
  const normalizedFrom = from.trim().toUpperCase();
  const normalizedTo = to.trim().toUpperCase();
  const normalizedDate = date.trim();
  const endpoints = [
    `https://api.frankfurter.dev/v2/rate/${encodeURIComponent(normalizedFrom)}/${encodeURIComponent(normalizedTo)}?date=${encodeURIComponent(normalizedDate)}`,
    `https://api.frankfurter.app/${encodeURIComponent(normalizedDate)}?from=${encodeURIComponent(normalizedFrom)}&to=${encodeURIComponent(normalizedTo)}`,
  ];

  try {
    for (const endpoint of endpoints) {
      const response = await fetch(endpoint);
      if (!response.ok) continue;
      const data = await response.json();
      const v2Rate = data?.rate;
      if (typeof v2Rate === 'number' && Number.isFinite(v2Rate)) {
        return v2Rate;
      }
      const legacyRate = data?.rates?.[normalizedTo];
      if (typeof legacyRate === 'number' && Number.isFinite(legacyRate)) {
        return legacyRate;
      }
    }

    return null;
  } catch (error) {
    console.error('Failed to fetch historical exchange rate:', error);
    return null;
  }
}

/** The European Central Bank's rates of every working day in between, for one US dollar. Only the two days are sent. */
export async function fetchDayRates(from: string, to: string): Promise<Map<string, { CAD: number; INR: number }>> {
  const response = await fetch(`https://api.frankfurter.dev/v1/${encodeURIComponent(from)}..${encodeURIComponent(to)}?base=USD&symbols=CAD,INR`, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error('No exchange rates right now.');
  const { rates } = await response.json() as { rates?: Record<string, { CAD?: number; INR?: number }> };
  return new Map(Object.entries(rates ?? {}).flatMap(([day, { CAD, INR }]) => (CAD && INR && CAD > 0 && INR > 0 ? [[day, { CAD, INR }] as const] : [])));
}

/** The Bank of Canada's rate for one US dollar, for every day it set one in between. Only the two days are sent. */
export async function fetchBankRates(from: string, to: string): Promise<Map<string, number>> {
  const response = await fetch(`https://www.bankofcanada.ca/valet/observations/FXUSDCAD/json?start_date=${encodeURIComponent(from)}&end_date=${encodeURIComponent(to)}`, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error('The Bank of Canada gives no exchange rates right now.');
  const { observations = [] } = await response.json() as { observations?: Array<{ d?: string; FXUSDCAD?: { v?: string } }> };
  return new Map(observations.flatMap(({ d, FXUSDCAD }) => (d && Number(FXUSDCAD?.v) > 0 ? [[d, Number(FXUSDCAD!.v)] as const] : [])));
}

export async function searchMutualFunds(query: string) {
  void query;
  return [];
}

export async function getMutualFundNav(ticker: string, settings: PriceProviderSettings = DEFAULT_PRICE_PROVIDER_SETTINGS) {
  const result = await fetchStockPrice(ticker, settings.primaryProvider, settings);
  return result.price;
}

export async function getStockPrice(ticker: string, settings: PriceProviderSettings = DEFAULT_PRICE_PROVIDER_SETTINGS) {
  const result = await fetchStockPrice(ticker, settings.primaryProvider, settings);
  return result.price;
}

export async function fetchPriceWithFallback(ticker: string, settings: PriceProviderSettings = DEFAULT_PRICE_PROVIDER_SETTINGS) {
  return fetchPriceWithProviderOrder(ticker, [settings.primaryProvider, settings.secondaryProvider], settings);
}

interface PricedAsset {
  ticker?: string;
  name: string;
  assetClass: string;
  country: string;
  preferredPriceProvider?: PriceProvider;
}

export async function fetchAutoMatchedPriceForAsset(
  asset: PricedAsset,
  settings: PriceProviderSettings = DEFAULT_PRICE_PROVIDER_SETTINGS,
): Promise<PriceFetchResult> {
  const result = await lookUpPriceForAsset(asset, settings);
  return rejectMismatchedQuote(result, asset.ticker || '', result.provider === 'amfi' ? 'India' : asset.country);
}

/** Drops a quote that cannot belong to the holding, so the saved price stays. */
function rejectMismatchedQuote(result: PriceFetchResult, ticker: string, country?: string): PriceFetchResult {
  if (result.price == null) return result;
  const error = result.price > 0
    ? getQuoteMismatch(ticker, result.currency, country)
    : `No usable price was returned for ${ticker}.`;
  return error ? { ...result, price: null, previousClose: null, asOf: null, error, issue: 'not_found' } : result;
}

function readQuoteState(data: any): Pick<PriceFetchResult, 'asOf' | 'issue'> {
  return {
    asOf: typeof data?.asOf === 'number' ? data.asOf : null,
    ...(typeof data?.issue === 'string' ? { issue: data.issue as PriceIssue } : {}),
  };
}

async function lookUpPriceForAsset(asset: PricedAsset, settings: PriceProviderSettings): Promise<PriceFetchResult> {
  const ticker = asset.ticker?.trim() || '';
  if (!ticker) {
    return {
      price: null,
      provider: asset.preferredPriceProvider || settings.primaryProvider,
      error: 'Ticker is required.',
    } satisfies PriceFetchResult;
  }

  if (shouldAutoMatchWithServer(asset)) {
    const requestUrl = new URL('/api/finance', window.location.origin);
    requestUrl.searchParams.set('ticker', ticker);
    requestUrl.searchParams.set('name', asset.name);
    requestUrl.searchParams.set('assetClass', asset.assetClass);
    requestUrl.searchParams.set('country', asset.country);

    let data: any = null;
    let failure = 'The price service is temporarily unavailable. Please retry later.';
    try {
      const response = await fetchWithTimeout(requestUrl.toString(), {}, 30_000);
      data = await safeJson(response);
      if (!data) failure = `The price service is temporarily unavailable (${response.status}).`;
    } catch {
      // Reported through `failure` below.
    }
    const serverResult = {
      price: typeof data?.price === 'number' ? data.price : null,
      previousClose: typeof data?.previousClose === 'number' ? data.previousClose : null,
      provider: isResolvedPriceProvider(data?.provider) ? data.provider : settings.primaryProvider,
      normalizedTicker: typeof data?.normalizedTicker === 'string' ? data.normalizedTicker : ticker,
      currency: typeof data?.currency === 'string' ? data.currency : undefined,
      sourceUrl: typeof data?.sourceUrl === 'string' ? data.sourceUrl : undefined,
      error: typeof data?.error === 'string' ? data.error : data ? undefined : failure,
      ...readQuoteState(data),
      ...(Array.isArray(data?.candidates) ? { candidates: data.candidates as FundCandidate[] } : {}),
    } satisfies PriceFetchResult;

    // The server already tried Yahoo, so only the user's own keys are left to try.
    const ownProviders = [asset.preferredPriceProvider, settings.primaryProvider, settings.secondaryProvider]
      .filter((provider): provider is PriceProvider => Boolean(provider) && provider !== 'yahoo')
      .filter((provider) => isProviderConfigured(provider, settings));
    if (
      serverResult.price != null
      || ownProviders.length === 0
      || isIndianMutualFundAsset(asset.assetClass, asset.country, ticker)
    ) {
      return serverResult;
    }
    const fallback = await fetchPriceWithProviderOrder(ticker, ownProviders, settings);
    return fallback.price != null ? fallback : serverResult;
  }

  const providerOrder = asset.preferredPriceProvider
    ? [asset.preferredPriceProvider, settings.primaryProvider, settings.secondaryProvider]
    : [settings.primaryProvider, settings.secondaryProvider];

  return fetchPriceWithProviderOrder(ticker, providerOrder, settings);
}

export async function fetchPriceWithProviderOrder(
  ticker: string,
  providers: PriceProvider[],
  settings: PriceProviderSettings = DEFAULT_PRICE_PROVIDER_SETTINGS,
) {
  const uniqueProviders = getEffectiveProviderOrder(providers, settings);
  let lastFailure: PriceFetchResult | null = null;

  for (let index = 0; index < uniqueProviders.length; index += 1) {
    const provider = uniqueProviders[index];
    const result = await fetchStockPrice(ticker, provider, settings);
    if (result.price != null) {
      return result;
    }
    lastFailure = result;
    if (index < uniqueProviders.length - 1) {
      await delay(500);
    }
  }

  return lastFailure ?? {
    price: null,
    provider: settings.primaryProvider,
    error: 'Price lookup failed.',
  };
}

export function getEffectiveProviderOrder(
  providers: PriceProvider[],
  settings: PriceProviderSettings = DEFAULT_PRICE_PROVIDER_SETTINGS,
) {
  const requestedProviders = dedupeProviders(providers.length > 0 ? providers : [settings.primaryProvider, settings.secondaryProvider, 'yahoo']);
  const configuredProviders = requestedProviders.filter((provider) => isProviderConfigured(provider, settings));
  const baseProviders: PriceProvider[] = configuredProviders.length > 0 ? configuredProviders : ['yahoo'];

  return prioritizeAvailableProviders(baseProviders, settings);
}

function isProviderConfigured(provider: PriceProvider, settings: PriceProviderSettings) {
  if (provider === 'yahoo') return true;
  if (provider === 'alphavantage') return Boolean(settings.alphaVantageApiKey?.trim());
  if (provider === 'finnhub') return Boolean(settings.finnhubApiKey?.trim());
  return false;
}

function shouldAutoMatchWithServer(asset: { ticker?: string; assetClass: string; country: string }) {
  const ticker = asset.ticker?.trim() || '';
  return (
    ticker.includes(':') ||
    isIndianMutualFundAsset(asset.assetClass, asset.country, ticker) ||
    isIndianStockAsset(asset.assetClass, asset.country, ticker) ||
    isMassiveCandidateTicker(ticker) ||
    isCanadianAutoMatchTicker(ticker, asset.country)
  );
}

export async function fetchStockPrice(
  ticker: string,
  provider: PriceProvider,
  settings: PriceProviderSettings = DEFAULT_PRICE_PROVIDER_SETTINGS,
): Promise<PriceFetchResult> {
  const result = await fetchQuoteFromProvider(ticker, provider, settings);
  // Alpha Vantage and Finnhub quotes do not state a currency; the exchange decides it.
  const currency = provider === 'yahoo' ? result.currency : getExpectedQuoteCurrencies(ticker)?.[0] ?? result.currency;
  return rejectMismatchedQuote({ ...result, currency }, ticker);
}

async function fetchQuoteFromProvider(
  ticker: string,
  provider: PriceProvider,
  settings: PriceProviderSettings,
): Promise<PriceFetchResult> {
  const normalizedTicker = normalizeTickerForProvider(ticker, provider);
  if (!normalizedTicker) {
    return {
      price: null,
      provider,
      error: getTickerRecommendation(ticker, provider),
    };
  }

  try {
    switch (provider) {
      case 'yahoo':
        return await fetchYahooPrice(ticker, normalizedTicker);
      case 'alphavantage':
        return await fetchAlphaVantagePrice(normalizedTicker, settings.alphaVantageApiKey);
      case 'finnhub':
        return await fetchFinnhubPrice(normalizedTicker, settings.finnhubApiKey);
      default:
        return {
          price: null,
          provider,
          normalizedTicker,
          error: 'Unsupported provider.',
        };
    }
  } catch (error) {
    return {
      price: null,
      provider,
      normalizedTicker,
      error: error instanceof Error ? error.message : 'Unknown provider error',
    };
  }
}

/** The provider's symbol for a ticker, or '' when the provider cannot price that exchange. */
export function normalizeTickerForProvider(ticker: string, provider: PriceProvider) {
  const listing = parseListing(ticker);
  return listing ? getProviderSymbol(listing, provider) ?? '' : ticker.trim();
}

export function inferCurrencyFromTicker(ticker: string) {
  const upperTicker = ticker.trim().toUpperCase();
  if (/\.(NSE|BSE)$/.test(upperTicker)) return 'INR';
  return getExpectedQuoteCurrencies(upperTicker)?.[0] ?? 'USD';
}

export function isIndianMutualFundAsset(assetClass: string, country: string, ticker?: string) {
  const normalizedAssetClass = assetClass.trim().toLowerCase();
  const normalizedCountry = country.trim().toLowerCase();
  const normalizedTicker = ticker?.trim().toUpperCase() || '';

  if (isIndianFundTicker(normalizedTicker)) return true;
  if (normalizedCountry !== 'india' || normalizedAssetClass === 'stocks') return false;

  if (
    normalizedAssetClass === 'mutual fund' ||
    normalizedAssetClass === 'mutual funds' ||
    normalizedAssetClass === 'mf' ||
    normalizedAssetClass === 'mfs' ||
    normalizedAssetClass.includes('mutual') ||
    normalizedAssetClass.includes('fund')
  ) {
    return true;
  }

  return (
    /^\d{5,}$/.test(normalizedTicker) ||
    /^INF[0-9A-Z]{9}$/.test(normalizedTicker) ||
    /^OP[0-9A-Z.]+$/.test(normalizedTicker)
  );
}

export function isIndianStockAsset(assetClass: string, country: string, ticker?: string) {
  const normalizedAssetClass = assetClass.trim().toLowerCase();
  const normalizedCountry = country.trim().toLowerCase();
  const normalizedTicker = ticker?.trim().toUpperCase() || '';

  return (
    (normalizedCountry === 'india' && normalizedAssetClass === 'stocks') ||
    normalizedTicker.startsWith('NSE:') ||
    normalizedTicker.startsWith('BOM:')
  );
}

export function isMassiveCandidateTicker(ticker: string) {
  const trimmed = ticker.trim().toUpperCase();
  if (!trimmed) return false;
  if (trimmed.startsWith('NASDAQ:') || trimmed.startsWith('NYSE:') || trimmed.startsWith('AMEX:')) return true;
  if (trimmed.includes(':')) return false;
  if (trimmed.includes('.')) return false;
  return /^[A-Z0-9.-]+$/.test(trimmed);
}

export function isCanadianAutoMatchTicker(ticker: string, country?: string) {
  const trimmed = ticker.trim().toUpperCase();
  return (
    trimmed.startsWith('TSE:') ||
    trimmed.startsWith('CVE:') ||
    trimmed.endsWith(':TO') ||
    trimmed.endsWith(':V') ||
    trimmed.endsWith('.TO') ||
    trimmed.endsWith('.V')
  );
}

export function getTickerRecommendation(ticker: string, provider: PriceProvider) {
  const normalized = normalizeTickerForProvider(ticker, provider);
  if (!ticker) {
    return 'Add a ticker to enable live price fetching.';
  }
  if (!normalized) {
    return `${provider.toUpperCase()} cannot price the exchange in ${ticker}.`;
  }
  if (normalized === ticker) {
    return `Verify the ticker exists on ${provider}.`;
  }
  return `Try ${normalized} for ${provider.toUpperCase()}.`;
}

export async function getGoldPrice(currency: 'INR' | 'CAD' | 'USD') {
  try {
    const quote = await fetchGoldSystemQuote();
    const usdPerOunce = quote.price;

    if (Number.isFinite(usdPerOunce) && usdPerOunce > 0) {
      const usdPerGram = usdPerOunce / 31.1034768;
      if (currency === 'USD') return usdPerGram;

      const rates = await fetchExchangeRates('USD');
      if (rates) {
        if (currency === 'INR' && rates.INR) return usdPerGram * rates.INR;
        if (currency === 'CAD' && rates.CAD) return usdPerGram * rates.CAD;
      }
    }

    // Fallback to the older XAU exchange-rate route if the gold endpoint is unavailable.
    const rates = await fetchExchangeRates('USD');
    if (rates && rates.XAU) {
      const fallbackUsdPerOunce = 1 / rates.XAU;
      const usdPerGram = fallbackUsdPerOunce / 31.1034768;

      if (currency === 'USD') return usdPerGram;
      if (currency === 'INR') return usdPerGram * rates.INR;
      if (currency === 'CAD') return usdPerGram * rates.CAD;
    }
    return null;
  } catch (error) {
    console.error('Failed to fetch gold price:', error);
    return null;
  }
}

export async function fetchGoldSystemQuote(): Promise<PriceFetchResult> {
  try {
    const response = await fetch('https://api.gold-api.com/price/XAU');
    const data = await safeJson(response);
    const price = Number(data?.price);

    if (response.ok && Number.isFinite(price) && price > 0) {
      return {
        price,
        provider: 'gold',
        normalizedTicker: 'XAU',
        currency: 'USD',
        sourceUrl: 'https://gold-api.com/',
        asOf: Date.parse(data?.updatedAt) || null,
      };
    }

    return {
      price: null,
      provider: 'gold',
      normalizedTicker: 'XAU',
      currency: 'USD',
      sourceUrl: 'https://gold-api.com/',
      error: data?.error || 'Gold API did not return a valid gold quote.',
    };
  } catch (error) {
    return {
      price: null,
      provider: 'gold',
      normalizedTicker: 'XAU',
      currency: 'USD',
      sourceUrl: 'https://gold-api.com/',
      error: error instanceof Error ? error.message : 'Gold quote lookup failed.',
    };
  }
}

async function fetchYahooPrice(originalTicker: string, normalizedTicker: string): Promise<PriceFetchResult> {
  const cachedYahooResult = readCachedPrice(originalTicker, 'yahoo');
  if (isYahooCooldownActive()) {
    if (cachedYahooResult) {
      return {
        ...cachedYahooResult,
        provider: 'yahoo',
        error: 'Yahoo is temporarily rate-limiting requests. Using the last known Yahoo price for now.',
      };
    }

    return {
      price: null,
      provider: 'yahoo',
      normalizedTicker,
      error: 'Yahoo is temporarily rate-limiting requests. Please retry later or use another provider.',
    };
  }

  const response = await fetch(`/api/finance?ticker=${encodeURIComponent(originalTicker)}`);
  if (!response.ok) {
    const data = await safeJson(response);
    const error = data?.error || `Yahoo returned ${response.status}`;

    if (response.status === 429 || isYahooRateLimitMessage(error)) {
      setYahooCooldown();
      if (cachedYahooResult) {
        return {
          ...cachedYahooResult,
          provider: 'yahoo',
          error: 'Yahoo is temporarily rate-limiting requests. Using the last known Yahoo price for now.',
        };
      }
    }

    return {
      price: null,
      provider: 'yahoo',
      normalizedTicker,
      error,
      ...readQuoteState(data),
    };
  }
  const data = await safeJson(response);
  if (!data) {
    return {
      price: null,
      provider: 'yahoo',
      normalizedTicker,
      error: 'Yahoo Finance proxy is unavailable from this app instance. Use the app server route or choose another provider.',
    };
  }
  const result: PriceFetchResult = {
    price: typeof data?.price === 'number' ? data.price : null,
    previousClose: typeof data?.previousClose === 'number' ? data.previousClose : null,
    provider: 'yahoo',
    normalizedTicker,
    currency: typeof data?.currency === 'string' ? data.currency : undefined,
    sourceUrl: typeof data?.sourceUrl === 'string' ? data.sourceUrl : buildProviderQuoteUrl('yahoo', normalizedTicker),
    error: typeof data?.price === 'number' ? (data.error || undefined) : 'Yahoo did not return a usable price.',
    ...readQuoteState(data),
  };

  if (result.price != null && !result.error) {
    clearYahooCooldown();
    writeCachedPrice(originalTicker, result);
  }

  return result;
}

async function fetchAlphaVantagePrice(ticker: string, apiKey: string): Promise<PriceFetchResult> {
  if (!apiKey) {
    return {
      price: null,
      provider: 'alphavantage',
      normalizedTicker: ticker,
      error: 'Missing Alpha Vantage API key.',
    };
  }

  const response = await fetch(`https://www.alphavantage.co/query?function=GLOBAL_QUOTE&symbol=${encodeURIComponent(ticker)}&apikey=${encodeURIComponent(apiKey)}`);
  const data = await safeJson(response);
  if (!data) {
    return {
      price: null,
      provider: 'alphavantage',
      normalizedTicker: ticker,
      error: 'Alpha Vantage returned an unreadable response.',
    };
  }
  const price = Number.parseFloat(data?.['Global Quote']?.['05. price']);
  const previousClose = Number.parseFloat(data?.['Global Quote']?.['08. previous close']);
  const tradingDay = String(data?.['Global Quote']?.['07. latest trading day'] ?? '');

  if (Number.isFinite(price) && price > 0) {
    return {
      price,
      previousClose: Number.isFinite(previousClose) ? previousClose : null,
      provider: 'alphavantage',
      normalizedTicker: ticker,
      currency: inferCurrencyFromTicker(ticker),
      sourceUrl: buildProviderQuoteUrl('alphavantage', ticker),
      asOf: /^\d{4}-\d{2}-\d{2}$/.test(tradingDay) ? getCloseOfDate(getMarket({ ticker, assetClass: '', country: '' }), tradingDay) : null,
    };
  }

  return {
    price: null,
    provider: 'alphavantage',
    normalizedTicker: ticker,
    error: data?.Note || data?.Information || data?.['Error Message'] || 'Alpha Vantage did not return a valid quote.',
  };
}

async function fetchFinnhubPrice(ticker: string, apiKey: string): Promise<PriceFetchResult> {
  if (!apiKey) {
    return {
      price: null,
      provider: 'finnhub',
      normalizedTicker: ticker,
      error: 'Missing Finnhub API key.',
    };
  }

  const response = await fetch(`https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(ticker)}&token=${encodeURIComponent(apiKey)}`);
  const data = await safeJson(response);
  if (!data) {
    return {
      price: null,
      provider: 'finnhub',
      normalizedTicker: ticker,
      error: 'Finnhub returned an unreadable response.',
    };
  }
  const price = Number(data?.c);
  const previousClose = Number(data?.pc);

  if (Number.isFinite(price) && price > 0) {
    return {
      price,
      previousClose: Number.isFinite(previousClose) ? previousClose : null,
      provider: 'finnhub',
      normalizedTicker: ticker,
      currency: inferCurrencyFromTicker(ticker),
      sourceUrl: buildProviderQuoteUrl('finnhub', ticker),
      asOf: Number(data?.t) > 0 ? Number(data.t) * 1000 : null,
    };
  }

  return {
    price: null,
    provider: 'finnhub',
    normalizedTicker: ticker,
    error: data?.error || 'Finnhub did not return a valid quote.',
  };
}

async function safeJson(response: Response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function dedupeProviders(providers: PriceProvider[]) {
  return Array.from(new Set(providers));
}

function prioritizeAvailableProviders(
  providers: PriceProvider[],
  settings: PriceProviderSettings = DEFAULT_PRICE_PROVIDER_SETTINGS,
) {
  const preferNonYahoo = isYahooCooldownActive() || hasConfiguredNonYahooProvider(settings);
  if (!preferNonYahoo) return providers;

  return [...providers].sort((left, right) => {
    if (left === right) return 0;
    if (left === 'yahoo') return 1;
    if (right === 'yahoo') return -1;
    return 0;
  });
}

export function hasConfiguredNonYahooProvider(settings: PriceProviderSettings = DEFAULT_PRICE_PROVIDER_SETTINGS) {
  return Boolean(settings.alphaVantageApiKey?.trim() || settings.finnhubApiKey?.trim());
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getStorage() {
  try {
    const storage = globalThis.localStorage;
    if (typeof storage?.getItem !== 'function') return null;
    return storage;
  } catch {
    return null;
  }
}

function getYahooCooldownKey() {
  return 'nexus-portfolio:yahoo-cooldown-until';
}

function getPriceCacheKey(ticker: string, provider: PriceProvider) {
  return `nexus-portfolio:price-cache:${provider}:${ticker.trim().toUpperCase()}`;
}

function isYahooCooldownActive() {
  const storage = getStorage();
  if (!storage) return false;
  const rawValue = storage.getItem(getYahooCooldownKey());
  const cooldownUntil = rawValue ? Number(rawValue) : 0;
  if (!Number.isFinite(cooldownUntil) || cooldownUntil <= Date.now()) {
    storage.removeItem(getYahooCooldownKey());
    return false;
  }
  return true;
}

function setYahooCooldown() {
  const storage = getStorage();
  if (!storage) return;
  storage.setItem(getYahooCooldownKey(), String(Date.now() + YAHOO_COOLDOWN_MS));
}

function clearYahooCooldown() {
  const storage = getStorage();
  if (!storage) return;
  storage.removeItem(getYahooCooldownKey());
}

function readCachedPrice(ticker: string, provider: PriceProvider): CachedPriceResult | null {
  const storage = getStorage();
  if (!storage) return null;

  const rawValue = storage.getItem(getPriceCacheKey(ticker, provider));
  if (!rawValue) return null;

  try {
    const parsed = JSON.parse(rawValue) as Partial<CachedPriceResult>;
    if (typeof parsed.price !== 'number') return null;
    return {
      price: parsed.price,
      previousClose: typeof parsed.previousClose === 'number' ? parsed.previousClose : null,
      currency: typeof parsed.currency === 'string' ? parsed.currency : undefined,
      sourceUrl: typeof parsed.sourceUrl === 'string' ? parsed.sourceUrl : undefined,
      normalizedTicker: typeof parsed.normalizedTicker === 'string' ? parsed.normalizedTicker : undefined,
      asOf: parsed.asOf ?? null,
      savedAt: parsed.savedAt ?? 0,
    };
  } catch {
    storage.removeItem(getPriceCacheKey(ticker, provider));
    return null;
  }
}

function writeCachedPrice(ticker: string, result: PriceFetchResult) {
  const storage = getStorage();
  if (!storage || result.price == null || !isClientPriceProvider(result.provider)) return;

  const payload: CachedPriceResult = {
    price: result.price,
    previousClose: typeof result.previousClose === 'number' ? result.previousClose : null,
    currency: result.currency,
    sourceUrl: result.sourceUrl,
    normalizedTicker: result.normalizedTicker,
    asOf: result.asOf ?? null,
    savedAt: Date.now(),
  };

  storage.setItem(getPriceCacheKey(ticker, result.provider), JSON.stringify(payload));
}

function isYahooRateLimitMessage(message?: string) {
  if (!message) return false;
  const normalizedMessage = message.toLowerCase();
  return normalizedMessage.includes('429') || normalizedMessage.includes('rate limit');
}

function buildProviderQuoteUrl(provider: ResolvedPriceProvider, ticker: string) {
  switch (provider) {
    case 'yahoo':
      return `https://finance.yahoo.com/quote/${encodeURIComponent(ticker)}`;
    case 'alphavantage':
      return `https://www.alphavantage.co/query?function=GLOBAL_QUOTE&symbol=${encodeURIComponent(ticker)}`;
    case 'finnhub':
      return `https://finnhub.io/quote?symbol=${encodeURIComponent(ticker)}`;
    case 'massive':
      return `https://massive.com/stocks/${encodeURIComponent(ticker)}`;
    case 'amfi':
      return 'https://www.amfiindia.com/net-asset-value/nav-download';
    case 'upstox':
      return 'https://upstox.com/developer/api-documentation/market-quote/';
    case 'gold':
      return 'https://gold-api.com/';
    default:
      return undefined;
  }
}

function isResolvedPriceProvider(value: unknown): value is ResolvedPriceProvider {
  return value === 'yahoo' || value === 'alphavantage' || value === 'finnhub' || value === 'massive' || value === 'amfi' || value === 'upstox' || value === 'gold';
}

function isClientPriceProvider(value: ResolvedPriceProvider): value is PriceProvider {
  return value === 'yahoo' || value === 'alphavantage' || value === 'finnhub';
}
