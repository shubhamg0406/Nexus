import type { Asset } from '../store/db';
import { parseListing } from './exchanges';
import { getMarket, getMarketDate, getSessionsBehind } from './marketCalendar';
import { getPlatform } from './platforms';
import { convertAmount, getCurrentTotal, getDailyTotalChange, getInvestmentTotal, isDebtAssetClass } from './portfolioMetrics';
import type { DisplayCurrency } from './portfolioMetrics';
import { formatPriceDate, formatPriceTime, getPriceStatus } from './priceStatus';
import type { PriceStatus } from './priceStatus';
import { findPerson, sourceKey } from './sources';
import type { Person, SourceRecord } from './sources';

/** Overview and Holdings both add up these, so their totals cannot differ. Every amount is in the chosen currency. */
export interface Valued {
  asset: Asset;
  person: string;
  className: string;
  platform: string;
  country: string;
  currency: string;
  /** In the holding's own currency. A debt is negative. */
  native: number;
  value: number;
  /** null when nothing was paid that Nexus knows of, or it is a debt. */
  cost: number | null;
  gain: number | null;
  /** Since the last close before the latest one; null without a price of the latest trading day. */
  day: number | null;
  price: PriceStatus;
}

export type Dimension = 'class' | 'country' | 'currency' | 'platform' | 'person';

const CLASS_NAMES: Record<string, string> = {
  equity: 'Stocks', stock: 'Stocks', stocks: 'Stocks', 'mutual fund': 'Mutual funds', 'mutual funds': 'Mutual funds', 'credit card': 'Credit card', 'real estate': 'Real estate',
};
export const nameClass = (assetClass: string) => CLASS_NAMES[assetClass.trim().toLowerCase()] ?? (assetClass.trim() || 'No class');

const isLatest = (asset: Asset, price: PriceStatus, now: number) => {
  if (price.state === 'current') return true;
  const at = asset.priceAsOf ?? asset.lastUpdated;
  return price.state === 'synced' && at != null && getSessionsBehind(getMarket(asset), at, now) === 0;
};

export function valueHoldings(assets: Asset[], { currency, rates, people, now = Date.now() }: { currency: DisplayCurrency; rates: Record<string, number> | null; people: Person[]; now?: number }): Valued[] {
  return assets.map((asset) => {
    const convert = (amount: number) => convertAmount(amount, asset.currency, currency, rates);
    const native = getCurrentTotal(asset);
    const value = convert(native);
    const hasCost = !isDebtAssetClass(asset.assetClass) && asset.costBasis > 0 && asset.currentPrice != null && native > 0;
    const cost = hasCost ? convert(getInvestmentTotal(asset)) : null;
    const price = getPriceStatus(asset, now);
    const day = isLatest(asset, price, now) ? getDailyTotalChange(asset) : null;
    const owner = asset.owner.trim();
    return {
      asset, native, value, cost, price,
      person: findPerson(people, owner)?.name ?? (owner || 'Nobody named'),
      className: nameClass(asset.assetClass),
      platform: getPlatform(asset.holdingPlatform ?? '').name,
      country: asset.country.trim() || 'No country',
      currency: asset.currency,
      gain: cost === null ? null : value - cost,
      day: day === null ? null : convert(day),
    };
  });
}

export interface Totals {
  count: number;
  net: number;
  assets: number;
  /** What is owed, as a positive amount. */
  owed: number;
  cost: number;
  gain: number;
  /** How many of the holdings the gain covers, out of those that are not debts. */
  withCost: number;
  withoutCost: number;
  /** null until nearly everything with a market price has its latest one. */
  day: number | null;
}

/** Below this much of the priced value, a change for the day would mislead. */
const DAY_COVERAGE = 0.9;

export function addUp(holdings: Valued[]): Totals {
  const totals = { count: holdings.length, net: 0, assets: 0, owed: 0, cost: 0, gain: 0, withCost: 0, withoutCost: 0 };
  let day = 0;
  let covered = 0;
  let priced = 0;
  for (const holding of holdings) {
    const { value } = holding;
    // A missing exchange rate makes the total a dash. A part of it would look like all of it.
    totals.net += value;
    if (value < 0) totals.owed -= value;
    else totals.assets += value;
    if (holding.gain !== null && holding.cost !== null) {
      totals.gain += holding.gain;
      totals.cost += holding.cost;
      totals.withCost += 1;
    } else if (value > 0) totals.withoutCost += 1;
    if (holding.day !== null) {
      day += holding.day;
      covered += Math.abs(value);
      priced += Math.abs(value);
    } else if (holding.price.state !== 'manual' && holding.price.state !== 'synced') priced += Math.abs(value);
  }
  return { ...totals, day: covered > 0 && covered / priced >= DAY_COVERAGE ? day : null };
}

export const missingRates = (holdings: Valued[]) => [...new Set(holdings.filter(({ value }) => !Number.isFinite(value)).map(({ currency }) => currency))];

/** Whether any market has already traded today, or the change is from an earlier day. */
export const isFromToday = (holdings: Valued[], now = Date.now()) => holdings.some(({ asset, day }) => {
  const at = asset.priceAsOf ?? asset.lastUpdated;
  if (day === null || at == null) return false;
  const market = getMarket(asset);
  return getMarketDate(market, at) === getMarketDate(market, now);
});

export const labelOf = (holding: Valued, by: Dimension) => (by === 'class' ? holding.className : holding[by]);

/** What is owned, largest first. Debts are left out: a bar cannot be shorter than nothing. */
export function splitBy(holdings: Valued[], by: Dimension) {
  const sums = new Map<string, number>();
  let all = 0;
  for (const holding of holdings) {
    if (!(holding.value > 0)) continue;
    const label = labelOf(holding, by);
    sums.set(label, (sums.get(label) ?? 0) + holding.value);
    all += holding.value;
  }
  return [...sums].map(([label, value]) => ({ label, value, share: value / all })).sort((left, right) => right.value - left.value);
}

const DAY = 86_400_000;
export const OLD_AFTER_DAYS = 30;
/** Smaller values than this part of everything are not worth a warning. */
const IMPORTANT = 0.01;

export interface Freshness {
  text: string;
  isOld: boolean;
  /** Important balances that were last confirmed too long ago, or nobody knows when. */
  oldBalances: Valued[];
}

/** One line on how far the numbers can be trusted, about the values that matter. */
export function describeFreshness(holdings: Valued[], records: SourceRecord[], people: Person[], now = Date.now()): Freshness {
  const size = holdings.reduce((sum, { value }) => sum + (Number.isFinite(value) ? Math.abs(value) : 0), 0);
  const important = holdings.filter(({ value }) => !Number.isFinite(value) || Math.abs(value) >= size * IMPORTANT);
  const parts: string[] = [];
  const count = (many: number, one: string) => `${many} ${one}${many === 1 ? '' : 's'}`;

  const priced = important.filter(({ price }) => price.state !== 'manual' && price.state !== 'synced');
  const behind = priced.filter(({ price }) => price.state !== 'current');
  const dated = behind.filter(({ asset }) => asset.priceAsOf != null).sort((left, right) => left.asset.priceAsOf! - right.asset.priceAsOf!);
  if (priced.length && !behind.length) {
    const checkedAt = Math.max(...priced.filter(({ price }) => price.state === 'current').map(({ asset }) => asset.priceCheckedAt ?? asset.priceAsOf ?? 0));
    parts.push(new Date(checkedAt).toDateString() === new Date(now).toDateString() ? 'Prices today' : `Prices from ${formatPriceTime(checkedAt, now)}`);
  }
  if (dated.length) parts.push(`${count(dated.length, 'price')} out of date, the oldest from ${formatPriceDate(dated[0].asset, now)}`);
  if (behind.length > dated.length) parts.push(`${count(behind.length - dated.length, 'price')} with no date`);

  const confirmedAt = ({ asset }: Valued) => {
    const owner = findPerson(people, asset.owner)?.label ?? asset.owner;
    const key = sourceKey(getPlatform(asset.holdingPlatform ?? '').id, owner);
    const record = asset.sourceManaged ? undefined : records.find((candidate) => sourceKey(candidate.platformId, findPerson(people, candidate.owner)?.label ?? candidate.owner) === key);
    const edited = asset.lastUpdated ?? 0;
    // The platform's own date counts, unless somebody changed the holding here after that update.
    return record?.updatedAt && edited <= record.updatedAt + 60_000 ? Math.min(record.asOf ?? record.updatedAt, record.updatedAt) : edited;
  };
  const balances = important.filter(({ price }) => price.state === 'manual' || price.state === 'synced').map((holding) => ({ holding, at: confirmedAt(holding) }));
  const known = balances.filter(({ at }) => at > 0);
  const old = known.filter(({ at }) => now - at > OLD_AFTER_DAYS * DAY).sort((left, right) => left.at - right.at);
  const unknown = balances.filter(({ at }) => !at);
  if (old.length) parts.push(`${count(old.length, 'balance')} older than ${OLD_AFTER_DAYS} days, the oldest ${Math.floor((now - old[0].at) / DAY)}${unknown.length ? `, and ${unknown.length} with no date` : ''}`);
  else if (unknown.length) parts.push(`${count(unknown.length, 'balance')} with no date`);
  if (known.length && !old.length && !unknown.length) parts.push(`balances from the last ${OLD_AFTER_DAYS} days`);

  const text = parts.join(old.length || unknown.length || behind.length ? '. ' : ', ');
  return { text: text && `${text[0].toUpperCase()}${text.slice(1).replace(/\. ([a-z])/g, (_, letter: string) => `. ${letter.toUpperCase()}`)}`, isOld: behind.length + old.length + unknown.length > 0, oldBalances: [...old, ...unknown].map(({ holding }) => holding) };
}

/** One line of Holdings: a holding, or the same one in several accounts. */
export interface Row {
  key: string;
  items: Valued[];
  /** The largest of them, which gives the row its name. */
  main: Valued;
  /** The one with the newest price. */
  priced: Valued;
  /** null when it is a balance, not a number of units. */
  quantity: number | null;
  native: number;
  value: number;
  cost: number | null;
  gain: number | null;
  dayShare: number | null;
}

const hasUnits = ({ asset }: Valued) => asset.autoUpdate || asset.quantity !== 1;

function toRow(key: string, items: Valued[]): Row {
  const sum = (pick: (holding: Valued) => number | null) => {
    const known = items.map(pick).filter((amount): amount is number => amount !== null);
    return known.length ? known.reduce((total, amount) => total + amount, 0) : null;
  };
  const main = items.reduce((best, item) => (item.value > best.value ? item : best));
  const priced = items.reduce((best, item) => ((item.asset.priceAsOf ?? 0) > (best.asset.priceAsOf ?? 0) ? item : best));
  const { currentPrice, previousClose } = priced.asset;
  return {
    key, items, main, priced,
    quantity: items.some(hasUnits) ? items.reduce((total, { asset }) => total + asset.quantity, 0) : null,
    native: items.reduce((total, { native }) => total + native, 0),
    value: items.reduce((total, { value }) => total + value, 0),
    cost: sum(({ cost }) => cost), gain: sum(({ gain }) => gain),
    dayShare: priced.day !== null && previousClose ? (currentPrice! - previousClose) / previousClose : null,
  };
}

/** The same ticker on the same exchange, in one currency. Without a ticker, two names may be two things. */
function sameHoldingKey({ asset }: Valued) {
  const ticker = asset.ticker?.trim().toUpperCase();
  if (!ticker || isDebtAssetClass(asset.assetClass)) return asset.id;
  const listing = parseListing(ticker);
  return `${listing ? `${listing.exchange}:${listing.symbol}` : `${asset.country}:${ticker}`}|${asset.currency}`;
}

export function toRows(holdings: Valued[], isCombined: boolean): Row[] {
  if (!isCombined) return holdings.map((holding) => toRow(holding.asset.id, [holding]));
  const groups = new Map<string, Valued[]>();
  for (const holding of holdings) {
    const key = sameHoldingKey(holding);
    const group = groups.get(key);
    if (group) group.push(holding);
    else groups.set(key, [holding]);
  }
  return [...groups].map(([key, items]) => toRow(key, items));
}

export type SortKey = 'name' | 'quantity' | 'day' | 'value' | 'gain';
export interface Sort { by: SortKey; isDown: boolean }

export function sortRows(rows: Row[], { by, isDown }: Sort): Row[] {
  const amount = (row: Row) => ({ quantity: row.quantity, day: row.dayShare, value: row.value, gain: row.gain, name: null })[by];
  return [...rows].sort((left, right) => {
    if (by === 'name') return left.main.asset.name.localeCompare(right.main.asset.name) * (isDown ? -1 : 1);
    const [first, second] = [amount(left), amount(right)];
    const [isFirst, isSecond] = [first !== null && Number.isFinite(first), second !== null && Number.isFinite(second)];
    // What is not known goes last, whichever way it is sorted.
    if (!isFirst || !isSecond) return Number(isSecond) - Number(isFirst);
    return (first! - second!) * (isDown ? -1 : 1);
  });
}
