import type { Asset } from '../store/db';
import { getMarket, getSessionsBehind } from './marketCalendar';
import { convertAmount, getCurrentTotal } from './portfolioMetrics';
import type { DisplayCurrency } from './portfolioMetrics';
import { getPriceStatus } from './priceStatus';
import { savedSize } from './sources';

/** What the household had at the end of one visit. Never worked out afterwards for a day nobody opened Nexus. */
export interface DailyTotal {
  /** `2026-12-30`, where the person who opened Nexus was. */
  day: string;
  currency: DisplayCurrency;
  /** Everything owned, less what is owed. */
  net: number;
  /** As a positive amount. */
  owed: number;
  /** By the name on the holdings, so that a person linked or renamed later keeps their history. */
  owners: Array<{ owner: string; net: number; owed: number }>;
  /** For one US dollar. */
  rates: { CAD: number; INR: number };
  /** The part of the value, 0 to 1, whose market price was not the latest one. */
  oldShare: number;
}

/** A day counts only when most of its value had the latest price. */
const MAX_OLD_SHARE = 0.5;
/** The same day is saved again only when this much more of it has the latest price. */
const WORTH_REPLACING = 0.05;
/** Each day for a little over a year, then the last one of each month. */
const DAYS_KEPT = 400;
export const MAX_HISTORY_BYTES = 100_000;

const cents = (amount: number) => Math.round(amount * 100) / 100;

export function dayOf(now: number) {
  const date = new Date(now);
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

function hasOldPrice(asset: Asset, now: number) {
  const { state } = getPriceStatus(asset, now);
  // A balance has no market price that could be old.
  if (state === 'manual' || asset.connectedProvider === 'splitwise') return false;
  if (state !== 'synced') return state !== 'current';
  const at = asset.priceAsOf ?? asset.lastUpdated;
  return at == null || getSessionsBehind(getMarket(asset), at, now) > 0;
}

/** null when the day would mislead: an amount or a rate is missing, or most prices are old. */
export function totalOfToday(assets: Asset[], currency: DisplayCurrency, rates: Record<string, number> | null, now = Date.now()): DailyTotal | null {
  const counted = assets.filter((asset) => !asset.hiddenFromDashboard);
  if (!counted.length || !rates || !(rates.CAD > 0) || !(rates.INR > 0)) return null;
  const owners = new Map<string, { net: number; owed: number }>();
  let net = 0;
  let owed = 0;
  let size = 0;
  let old = 0;
  for (const asset of counted) {
    const value = convertAmount(getCurrentTotal(asset), asset.currency, currency, rates);
    if (!Number.isFinite(value)) return null;
    const owner = asset.owner.trim();
    const own = owners.get(owner) ?? { net: 0, owed: 0 };
    const debt = value < 0 ? -value : 0;
    owners.set(owner, { net: own.net + value, owed: own.owed + debt });
    net += value;
    owed += debt;
    size += Math.abs(value);
    if (hasOldPrice(asset, now)) old += Math.abs(value);
  }
  const oldShare = size > 0 ? old / size : 0;
  if (size === 0 || oldShare > MAX_OLD_SHARE) return null;
  return {
    day: dayOf(now), currency, net: cents(net), owed: cents(owed),
    owners: [...owners].map(([owner, own]) => ({ owner, net: cents(own.net), owed: cents(own.owed) })),
    rates: { CAD: rates.CAD, INR: rates.INR },
    oldShare: cents(oldShare),
  };
}

export function isWorthSaving(history: DailyTotal[] = [], today: DailyTotal) {
  const saved = history.find(({ day }) => day === today.day);
  return !saved || saved.oldShare - today.oldShare >= WORTH_REPLACING;
}

export function addDay(history: DailyTotal[] = [], today: DailyTotal): DailyTotal[] {
  const days = [...history.filter(({ day }) => day !== today.day), today].sort((left, right) => left.day.localeCompare(right.day));
  const recent = Math.max(0, days.length - DAYS_KEPT);
  const kept = days.filter(({ day }, index) => index >= recent || days[index + 1].day.slice(0, 7) !== day.slice(0, 7));
  let room = MAX_HISTORY_BYTES;
  let first = kept.length;
  while (first > 0 && (room -= savedSize(kept[first - 1])) >= 0) first -= 1;
  return kept.slice(first);
}
