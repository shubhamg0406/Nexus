import type { Asset } from '../store/db';
import type { HoldingChange } from './holdingsUpdate';
import { planByHand } from './holdingsUpdate';
import type { Platform } from './platforms';
import type { Person } from './sources';
import type { StatementCurrency } from './statements/types';
import { readCurrency } from './statements/types';

/** One holding seen in a picture, as the person left it after checking. */
export interface SeenHolding {
  id: string;
  isWanted: boolean;
  name: string;
  ticker: string;
  assetClass: string;
  quantity: number | null;
  /** For one unit. */
  price: number | null;
  currency: StatementCurrency;
  /** The saved holding it is, or `new`. */
  sameAs: string;
  /** A page of holdings shows the quantity now. A receipt shows what was bought. */
  isPurchase: boolean;
  /** What the reader was unsure of. */
  doubts: string[];
}

export interface ReadHolding { name: string; ticker?: string; quantity: number; price?: number; value?: number; currency?: string; country?: string; assetClass?: string; confidence?: number; warnings?: string[] }

const plain = (text: string | undefined) => (text ?? '').trim().toLowerCase();
const symbol = (ticker: string | undefined) => plain(ticker).split(':').pop()!.replace(/\.(to|ns|bo)$/, '');
const positive = (value: number | undefined) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null);

/** Only the same ticker or the same full name counts as the same holding. Anything less is for the person to say. */
export function toSeen(read: ReadHolding[], holdings: Asset[]): SeenHolding[] {
  return read.map((item, index) => {
    const matches = holdings.filter((asset) => (symbol(item.ticker) !== '' && symbol(asset.ticker) === symbol(item.ticker)) || plain(asset.name) === plain(item.name));
    const quantity = positive(item.quantity);
    const value = positive(item.value);
    return {
      id: `seen-${index}`, isWanted: true, name: item.name.trim(), ticker: item.ticker?.trim() ?? '', assetClass: item.assetClass?.trim() ?? '', quantity,
      price: positive(item.price) ?? (value !== null && quantity !== null ? value / quantity : null),
      currency: readCurrency(item.currency) ?? matches[0]?.currency ?? (item.country === 'India' ? 'INR' : 'CAD'),
      sameAs: matches.length === 1 ? matches[0].id : 'new', isPurchase: false,
      doubts: [...(item.warnings ?? []), ...((item.confidence ?? 1) < 0.7 ? ['This was hard to read.'] : [])],
    };
  });
}

/** What is wrong with the rows, or null when they can be compared. */
export function checkSeen(rows: SeenHolding[]): string | null {
  const wanted = rows.filter((row) => row.isWanted);
  if (wanted.length === 0) return 'Tick at least one holding.';
  const unclear = wanted.find((row) => !row.name.trim() || row.quantity === null || row.quantity <= 0);
  if (unclear) return `Check the name and quantity of ${unclear.name || 'the holding without a name'}.`;
  const used = new Set<string>();
  const double = wanted.find(({ sameAs }) => sameAs !== 'new' && (used.has(sameAs) || !used.add(sameAs)));
  return double ? `Two rows are the same holding in Nexus. Untick ${double.name} or choose another one.` : null;
}

export function planSeen({ rows, holdings, person, platform, now = Date.now() }: { rows: SeenHolding[]; holdings: Asset[]; person: Person; platform: Platform; now?: number }): HoldingChange[] {
  return rows.filter((row) => row.isWanted).flatMap((row): HoldingChange[] => {
    const quantity = row.quantity!;
    const saved = holdings.find((asset) => asset.id === row.sameAs);
    if (saved) {
      const price = row.currency === saved.currency ? row.price : null;
      if (row.isPurchase) {
        const cost = quantity * (price ?? saved.currentPrice ?? (saved.quantity ? saved.costBasis / saved.quantity : 0));
        return [{
          id: row.id, kind: 'quantity', accountLabel: saved.assetClass, name: saved.name, before: saved, costEstimated: price === null, selected: true,
          after: { ...saved, quantity: saved.quantity + quantity, costBasis: saved.costBasis + cost, lastUpdated: now },
        }];
      }
      // A holding with its own price keeps it: the one in a picture is already older.
      const isPriced = saved.autoUpdate && Boolean(saved.ticker?.trim());
      return planByHand([saved], { [saved.id]: { quantity, ...(price !== null && !isPriced ? { value: quantity * price } : {}) } }, now);
    }
    const ticker = row.ticker.trim();
    const assetClass = row.assetClass.trim() || 'Other';
    return [{
      id: row.id, kind: 'added', accountLabel: assetClass, name: row.name.trim(), before: null, costEstimated: true, selected: true,
      after: {
        id: crypto.randomUUID(), name: row.name.trim(), ...(ticker ? { ticker } : {}), quantity, costBasis: quantity * (row.price ?? 0), currency: row.currency,
        owner: person.label, country: row.currency === 'INR' ? 'India' : 'Canada', assetClass, autoUpdate: Boolean(ticker),
        ...(row.price !== null ? { currentPrice: row.price, priceAsOf: now } : {}), ...(platform.id ? { holdingPlatform: platform.name } : {}), lastUpdated: now,
      },
    }];
  });
}
