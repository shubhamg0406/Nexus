import type { Asset } from '../store/db';
import { getMarket, getMarketDate, getSessionsBehind } from './marketCalendar';
import { convertAmount, getCurrentTotal } from './portfolioMetrics';
import type { DisplayCurrency } from './portfolioMetrics';
import { getPriceStatus } from './priceStatus';
import { savedSize } from './sources';

/** What the household had at the end of one visit. Never worked out afterwards for a day nobody opened Nexus. */
export interface DailyTotal {
  /** `2026-12-30`, in the country of the portfolio's main currency. */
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
/** Every day for this long, then the last one of each week for two years, then the last one of each month. */
const EVERY_DAY = 100;
const EVERY_WEEK = 2 * 365;
/** A last resort. dailyTotals.test.ts says how many years fit. */
export const MAX_HISTORY_BYTES = 100_000;

const cents = (amount: number) => Math.round(amount * 100) / 100;

/** The same day for everyone, wherever they open Nexus. */
export const dayOf = (now: number, main: DisplayCurrency) => getMarketDate(({ CAD: 'CA', USD: 'US', INR: 'IN' } as const)[main], now);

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
    day: dayOf(now, currency), currency, net: cents(net), owed: cents(owed),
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
  return fitDays([...history.filter(({ day }) => day !== today.day), today]);
}

/** Days since 1970, without the clock changes of a time zone. */
const numberOf = (day: string) => Date.parse(day) / 86_400_000;
/** Weeks run from Monday to Sunday. */
const weekOf = (day: string) => Math.floor((numberOf(day) + 3) / 7);

/** Counted from the newest day, so that a visit after a long break thins out what is old and nothing else. */
function fitDays(unsorted: DailyTotal[]): DailyTotal[] {
  const days = [...unsorted].sort((left, right) => left.day.localeCompare(right.day));
  const newest = days.length ? numberOf(days[days.length - 1].day) : 0;
  const kept = days.filter(({ day }, index) => {
    const age = newest - numberOf(day);
    if (age < EVERY_DAY) return true;
    const next = days[index + 1].day;
    return age < EVERY_DAY + EVERY_WEEK ? weekOf(next) !== weekOf(day) : next.slice(0, 7) !== day.slice(0, 7);
  });
  let room = MAX_HISTORY_BYTES;
  let first = kept.length;
  while (first > 0 && (room -= savedSize(kept[first - 1])) >= 0) first -= 1;
  return kept.slice(first);
}

const isAmount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** From a backup file, which could hold anything. Days that are not complete are left out. */
export function readDays(value: unknown): DailyTotal[] {
  if (!Array.isArray(value)) return [];
  const days = value.flatMap((entry): DailyTotal[] => {
    const { day, currency, net, owed, owners, rates, oldShare } = (entry ?? {}) as Partial<DailyTotal>;
    if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) || !['CAD', 'USD', 'INR'].includes(currency as string)) return [];
    if (![net, owed, rates?.CAD, rates?.INR, oldShare].every(isAmount) || !Array.isArray(owners)) return [];
    if (!owners.every((one) => typeof one?.owner === 'string' && isAmount(one.net) && isAmount(one.owed))) return [];
    return [{ day, currency: currency!, net: net!, owed: owed!, owners: owners.map(({ owner, net: own, owed: debt }) => ({ owner, net: own, owed: debt })), rates: { CAD: rates!.CAD, INR: rates!.INR }, oldShare: oldShare! }];
  });
  return fitDays([...new Map(days.map((entry) => [entry.day, entry])).values()]);
}
