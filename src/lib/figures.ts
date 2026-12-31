import type { Asset } from '../store/db';
import { resolveAssetClassBranding } from './assetClassBranding';
import { parseListing } from './exchanges';
import { getMarket, getMarketDate, getSessionsBehind } from './marketCalendar';
import { getPlatform, INDIAN_STATEMENT_DAYS, INDIAN_STATEMENT_ID } from './platforms';
import { convertAmount, getCurrentTotal, getDailyTotalChange, getInvestmentTotal, isDebtAssetClass } from './portfolioMetrics';
import type { DisplayCurrency } from './portfolioMetrics';
import { getPriceStatus } from './priceStatus';
import type { PriceStatus } from './priceStatus';
import { daysUntilOld, daysUntilTypedIsOld, findPerson, sourceKey } from './sources';
import type { Person, SourceRecord } from './sources';

/** Home and Holdings both add up these, so their totals cannot differ. Every amount is in the chosen currency. */
export interface Valued {
  asset: Asset;
  person: string;
  className: string;
  /** Such as TFSA. */
  account: string;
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
  /** When the quantity or the balance was last confirmed; null when nobody knows. A price check does not count. */
  updatedAt: number | null;
  /** That was too long ago for this kind of holding. */
  isOld: boolean;
}

export type Dimension = 'class' | 'account' | 'country' | 'currency' | 'platform' | 'person';

const CLASS_NAMES: Record<string, string> = {
  equity: 'Stocks', stock: 'Stocks', stocks: 'Stocks', 'mutual fund': 'Mutual funds', 'mutual funds': 'Mutual funds', 'credit card': 'Credit card', 'real estate': 'Real estate',
};
export const nameClass = (assetClass: string) => CLASS_NAMES[assetClass.trim().toLowerCase()] ?? (assetClass.trim() || 'No class');

const DAY = 86_400_000;

/** A home or gold is not kept at a bank or broker. */
const VALUABLES = 'Property and valuables';
const isValuable = (assetClass: string) => ['gold', 'silver', 'commodity', 'real-estate'].includes(resolveAssetClassBranding(assetClass));
/** Labels for what nobody filled in. They come last, however large. */
export const isUnnamed = (label: string) => /^(No (class|account type|country|place named)|Nobody named)$/.test(label);

/** The platform's own date counts, unless somebody changed the holding here after that update. */
function confirmedAt(asset: Asset, record: SourceRecord | undefined, statement: SourceRecord | undefined): number | null {
  if (asset.sourceManaged) return asset.lastUpdated ?? null;
  // A price check moves `lastUpdated` of a priced holding, so it says nothing about the quantity.
  const edited = asset.autoUpdate ? null : asset.lastUpdated ?? null;
  const isAfterEdit = (update: SourceRecord | undefined) => Boolean(update?.updatedAt) && (edited === null || edited <= update!.updatedAt! + 60_000);
  const reported = isAfterEdit(record) ? Math.min(record!.asOf ?? record!.updatedAt!, record!.updatedAt!) : null;
  // A statement over several places is not the record of this place, but it says on which day the units were true.
  const stated = asset.unitsAsOf != null && isAfterEdit(statement) ? asset.unitsAsOf : null;
  if (stated !== null && statement!.asOf === stated && statement!.updatedAt! >= (record?.updatedAt ?? 0)) return stated;
  return reported !== null || stated !== null ? Math.max(reported ?? 0, stated ?? 0) : edited;
}

const isLatest = (asset: Asset, price: PriceStatus, now: number) => {
  if (price.state === 'current') return true;
  const at = asset.priceAsOf ?? asset.lastUpdated;
  return price.state === 'synced' && at != null && getSessionsBehind(getMarket(asset), at, now) === 0;
};

export function valueHoldings(assets: Asset[], { currency, rates, people, records = [], now = Date.now() }: { currency: DisplayCurrency; rates: Record<string, number> | null; people: Person[]; records?: SourceRecord[]; now?: number }): Valued[] {
  const labels = (owner: string) => findPerson(people, owner)?.label ?? owner;
  const recordOf = new Map(records.map((record) => [sourceKey(record.platformId, labels(record.owner)), record]));
  return assets.map((asset) => {
    const convert = (amount: number) => convertAmount(amount, asset.currency, currency, rates);
    const native = getCurrentTotal(asset);
    const value = convert(native);
    const hasCost = !isDebtAssetClass(asset.assetClass) && asset.costBasis > 0 && asset.currentPrice != null && native > 0;
    const cost = hasCost ? convert(getInvestmentTotal(asset)) : null;
    const price = getPriceStatus(asset, now);
    const day = isLatest(asset, price, now) ? getDailyTotalChange(asset) : null;
    const owner = asset.owner.trim();
    const person = findPerson(people, owner);
    const platform = getPlatform(asset.holdingPlatform ?? '');
    const record = recordOf.get(sourceKey(platform.id, person?.label ?? owner));
    const updatedAt = confirmedAt(asset, record, recordOf.get(sourceKey(INDIAN_STATEMENT_ID, person?.label ?? owner)));
    const limit = updatedAt !== null && updatedAt === asset.unitsAsOf ? INDIAN_STATEMENT_DAYS : asset.autoUpdate || asset.sourceManaged || (record?.updatedAt && updatedAt !== asset.lastUpdated)
      ? daysUntilOld(asset.sourceManaged ? 'direct' : record?.method ?? platform.method, platform) : daysUntilTypedIsOld(asset);
    return {
      asset, native, value, cost, price, updatedAt,
      isOld: updatedAt !== null && now - updatedAt > limit * DAY,
      person: person?.name ?? (owner || 'Nobody named'),
      account: asset.accountType?.trim() || (isDebtAssetClass(asset.assetClass) ? 'Credit card' : 'No account type'),
      className: nameClass(asset.assetClass),
      platform: !platform.id && isValuable(asset.assetClass) ? VALUABLES : platform.name,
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

/** Something was paid for it, and nobody has said how much. Money in a bank has no purchase price. */
export const hasUnknownCost = ({ asset, gain, value }: Valued) => gain === null && value > 0 && asset.connectedProvider !== 'splitwise' && !/^(cash|savings|chequing|checking)\b/i.test(asset.assetClass.trim());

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
    } else if (hasUnknownCost(holding)) totals.withoutCost += 1;
    if (holding.day !== null) {
      day += holding.day;
      covered += Math.abs(value);
      priced += Math.abs(value);
    } else if (holding.price.state !== 'manual' && holding.price.state !== 'synced') priced += Math.abs(value);
  }
  return { ...totals, day: covered > 0 && covered / priced >= DAY_COVERAGE ? day : null };
}

/** For one purchase date only: with several, one rate would mislead. */
export function yearlyReturn(holdings: Valued[], now = Date.now()): number | null {
  const dates = new Set(holdings.map(({ asset, cost }) => (cost === null ? '' : asset.purchaseDate ?? '')));
  const [date] = dates;
  const days = date ? (now - new Date(date).getTime()) / DAY : 0;
  if (dates.size !== 1 || !(days > 0)) return null;
  const { net, cost } = addUp(holdings);
  return net > 0 && cost > 0 ? (net / cost) ** (365.25 / days) - 1 : null;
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
  /** For one unit, in the chosen currency, so that prices can be compared. */
  unitPrice: number | null;
  native: number;
  value: number;
  cost: number | null;
  gain: number | null;
  /** Part of the cost is an estimate, so the gain is one too. */
  isEstimate: boolean;
  dayShare: number | null;
  /** The oldest of its accounts; null when nobody knows for one of them. */
  updatedAt: number | null;
  isOld: boolean;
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
    unitPrice: priced.asset.quantity && items.some(hasUnits) && currentPrice != null ? Math.abs(priced.value / priced.asset.quantity) : null,
    native: items.reduce((total, { native }) => total + native, 0),
    value: items.reduce((total, { value }) => total + value, 0),
    cost: sum(({ cost }) => cost), gain: sum(({ gain }) => gain),
    isEstimate: items.some(({ asset, cost }) => cost !== null && asset.costIsEstimate),
    updatedAt: items.some(({ updatedAt }) => updatedAt === null) ? null : Math.min(...items.map(({ updatedAt }) => updatedAt!)),
    isOld: items.some(({ isOld }) => isOld),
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

export type SortKey = 'name' | 'quantity' | 'price' | 'value' | 'gain' | 'updated';
export interface Sort { by: SortKey; isDown: boolean }

export function sortRows(rows: Row[], { by, isDown }: Sort): Row[] {
  const amount = (row: Row) => ({ quantity: row.quantity, price: row.unitPrice, value: row.value, gain: row.gain, updated: row.updatedAt, name: null })[by];
  return [...rows].sort((left, right) => {
    if (by === 'name') return left.main.asset.name.localeCompare(right.main.asset.name) * (isDown ? -1 : 1);
    const [first, second] = [amount(left), amount(right)];
    const [isFirst, isSecond] = [first !== null && Number.isFinite(first), second !== null && Number.isFinite(second)];
    // What is not known goes last, whichever way it is sorted.
    if (!isFirst || !isSecond) return Number(isSecond) - Number(isFirst);
    return (first! - second!) * (isDown ? -1 : 1);
  });
}
