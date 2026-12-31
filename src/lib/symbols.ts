import type { Asset } from '../store/db';
import { parseListing } from './exchanges';
import type { HoldingChange } from './holdingsUpdate';
import { isIndianStock } from './isin';

/** A stock Nexus knows only by its ISIN, which no price can be looked up with. */
export interface MissingSymbol {
  isin: string;
  name: string;
  holdings: Asset[];
}

export interface KnownSymbol { isin: string; ticker: string; name: string }

export const isinOf = (asset: Asset) => asset.statementIds?.find((id) => id.startsWith('isin:'))?.slice(5).toUpperCase();

/** The same stock in several places is one line, because it has one symbol. */
export function listMissingSymbols(assets: Asset[]): MissingSymbol[] {
  const missing = new Map<string, MissingSymbol>();
  for (const asset of assets) {
    const isin = isinOf(asset);
    if (asset.sourceManaged || asset.ticker?.trim() || !isin || !isIndianStock(isin)) continue;
    const line = missing.get(isin) ?? { isin, name: asset.name, holdings: [] };
    line.holdings.push(asset);
    missing.set(isin, line);
  }
  return [...missing.values()].sort((left, right) => left.name.localeCompare(right.name));
}

/** Symbols the household already has: on another holding, or in its own Upstox. */
export function findOwnSymbols(missing: MissingSymbol[], assets: Asset[], connected: Array<{ isin?: string; ticker?: string; remoteHoldingId?: string; securityName: string }>): Map<string, KnownSymbol> {
  const wanted = new Set(missing.map(({ isin }) => isin));
  const found = new Map<string, KnownSymbol>();
  const add = (isin: string | undefined, ticker: string | null, name: string) => {
    if (isin && ticker && wanted.has(isin) && !found.has(isin)) found.set(isin, { isin, ticker, name });
  };
  for (const asset of assets) if (!asset.sourceManaged) add(isinOf(asset), asset.ticker ? readSymbol(asset.ticker) : null, asset.name);
  // Its symbol is only as good as its exchange, which the key names.
  for (const { isin, ticker, remoteHoldingId, securityName } of connected) if (remoteHoldingId?.startsWith('NSE_EQ')) add(isin?.toUpperCase(), readSymbol(ticker ?? ''), securityName);
  return found;
}

/** `INFY`, `NSE:INFY` or a six-digit BSE number, as Nexus writes it. Null when it is none of these. */
export function readSymbol(text: string): string | null {
  const value = text.trim().toUpperCase();
  if (/^\d{6}$/.test(value)) return `BOM:${value}`;
  const listing = parseListing(value);
  if (listing && listing.exchange !== 'NSE' && listing.exchange !== 'BOM') return null;
  const symbol = listing?.symbol ?? value;
  if (listing?.exchange === 'BOM') return /^[A-Z0-9&-]+$/.test(symbol) ? `BOM:${symbol}` : null;
  return /^[A-Z0-9][A-Z0-9&-]*$/.test(symbol) && /[A-Z]/.test(symbol) ? `NSE:${symbol}` : null;
}

export function planSymbols(missing: MissingSymbol[], chosen: Record<string, string>): HoldingChange[] {
  return missing.flatMap(({ isin, holdings }) => (chosen[isin] ? holdings.map((asset): HoldingChange => ({
    id: `symbol:${asset.id}`, kind: 'details', accountLabel: asset.assetClass, name: asset.name, before: asset,
    after: { ...asset, ticker: chosen[isin], autoUpdate: true }, costEstimated: false, selected: true, detail: chosen[isin],
  })) : []));
}
