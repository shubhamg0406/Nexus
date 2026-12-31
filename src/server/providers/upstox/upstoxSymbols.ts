import { createGunzip } from 'node:zlib';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { isIndianStock } from '../../../lib/isin.js';
import { UserFacingError } from '../../http/userFacingError.js';

/**
 * Upstox publishes the shares of both Indian exchanges with their ISIN. The list is read only when somebody asks,
 * stays in memory for a day at most, and leaves the server only as the matches asked for. docs/sources.md says why.
 */
const LISTS = [
  { exchange: 'NSE', url: 'https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz' },
  { exchange: 'BSE', url: 'https://assets.upstox.com/market-quote/instruments/exchange/BSE.json.gz' },
] as const;
const KEEP_MS = 24 * 60 * 60_000;
const MAX_TEXT = 250_000_000;
const MAX_ASKED = 300;

export interface ListedSymbol { isin: string; ticker: string; name: string }

let kept: { symbols: Map<string, ListedSymbol>; until: number } | null = null;
let reading: Promise<Map<string, ListedSymbol>> | null = null;

/** One switch: INDIAN_SYMBOL_LIST=off. */
export const isSymbolListOn = (env: Record<string, string | undefined> = process.env) => env.INDIAN_SYMBOL_LIST?.trim().toLowerCase() !== 'off';

export function forgetSymbols() {
  kept = null;
}

export async function findSymbols(asked: unknown): Promise<ListedSymbol[]> {
  const isins = Array.isArray(asked) ? [...new Set(asked.filter((isin): isin is string => typeof isin === 'string').map((isin) => isin.trim().toUpperCase()).filter(isIndianStock))] : [];
  if (isins.length === 0) throw new UserFacingError('No stock to look up.', 400);
  if (isins.length > MAX_ASKED) throw new UserFacingError(`At most ${MAX_ASKED} stocks can be looked up at once.`, 400);
  if (kept && kept.until <= Date.now()) kept = null;
  if (!kept) {
    reading ??= readLists().finally(() => { reading = null; });
    const symbols = await reading;
    kept ??= { symbols, until: Date.now() + KEEP_MS };
    setTimeout(() => { if (kept && kept.until <= Date.now()) kept = null; }, KEEP_MS + 1000).unref();
  }
  const { symbols } = kept;
  return isins.flatMap((isin) => symbols.get(isin) ?? []);
}

async function readLists() {
  const symbols = new Map<string, ListedSymbol>();
  // NSE comes first, and a share on both keeps its NSE symbol.
  for (const { exchange, url } of LISTS) {
    const response = await fetch(url, { signal: AbortSignal.timeout(25_000) });
    if (!response.ok || !response.body) throw new Error(`${exchange} list returned ${response.status}.`);
    const found = await readShares(Readable.fromWeb(response.body as ReadableStream), exchange);
    if (found.length === 0) throw new Error(`${exchange} list had no shares in it.`);
    for (const share of found) if (!symbols.has(share.isin)) symbols.set(share.isin, share);
  }
  return symbols;
}

/** Reads the packed list piece by piece: unpacked it is over 40 MB, nearly all of it options. */
export async function readShares(packed: Readable, exchange: 'NSE' | 'BSE'): Promise<ListedSymbol[]> {
  const shares: ListedSymbol[] = [];
  const unpacked = createGunzip();
  packed.on('error', (error) => unpacked.destroy(error));
  const decoder = new TextDecoder();
  let rest = '';
  let read = 0;
  for await (const piece of packed.pipe(unpacked)) {
    rest += decoder.decode(piece as Buffer, { stream: true });
    read += (piece as Buffer).length;
    if (read > MAX_TEXT) throw new Error(`${exchange} list is larger than expected.`);
    const end = rest.lastIndexOf('}');
    if (end < 0) continue;
    for (const [row] of rest.slice(0, end + 1).matchAll(/\{[^{}]*\}/g)) {
      if (row.includes(`"${exchange}_EQ"`)) shares.push(...toShare(row, exchange));
    }
    rest = rest.slice(end + 1);
  }
  return shares;
}

function toShare(row: string, exchange: 'NSE' | 'BSE'): ListedSymbol[] {
  const { segment, isin, trading_symbol: symbol, exchange_token: number, name } = JSON.parse(row) as Record<string, unknown>;
  if (segment !== `${exchange}_EQ` || typeof isin !== 'string' || !isIndianStock(isin)) return [];
  // Nexus prices a BSE share by its number.
  const ticker = exchange === 'NSE' ? `NSE:${String(symbol ?? '').trim().toUpperCase()}` : `BOM:${String(number ?? '').trim()}`;
  return /^(NSE:[A-Z0-9&-]+|BOM:\d{6})$/.test(ticker) ? [{ isin, ticker, name: String(name ?? '').trim() }] : [];
}
