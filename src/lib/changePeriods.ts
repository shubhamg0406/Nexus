import type { Asset } from '../store/db';
import { addMonth, readBase, SPLIT_CURRENCIES, splitChange, takeBase } from './changeParts';
import type { ChangeBase, MonthParts, OwnerParts, Unknown } from './changeParts';
import type { DisplayCurrency } from './portfolioMetrics';
import type { HoldingsUpdateRecord } from './sources';

export type Period = 'month' | 'year' | 'twelve' | 'all';

export interface PeriodParts {
  /** The last day before the period on which Nexus was opened, or the first day it knows. */
  since: string;
  change: number;
  money: number;
  growth: number;
  exchange: number;
  /** Dividends that are in a balance in Nexus. */
  paid: number;
  /** Largest first. */
  unknown: Array<{ reason: Unknown; value: number }>;
  /** `early`: a gap that began before the period is in it. `late`: Nexus knows nothing about its first days. */
  start: 'fits' | 'early' | 'late';
}

const cents = (amount: number) => Math.round(amount * 100) / 100;
const addDay = (day: string, days: number) => new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10);

/** The saved months, and what has changed since the last saved day. Null until there is a day to compare with. */
export function upToNow({ changeBase, changeMonths = [], holdingsUpdates }: { changeBase?: ChangeBase | null; changeMonths?: MonthParts[]; holdingsUpdates?: HoldingsUpdateRecord[] }, assets: Asset[], rates: Record<string, number> | null, main: DisplayCurrency, now = Date.now()): MonthParts[] | null {
  const base = readBase(changeBase);
  if (!base || !(rates?.CAD! > 0) || !(rates?.INR! > 0)) return null;
  const next = takeBase(assets, rates!, main, holdingsUpdates, now);
  if (next.groups.some(({ worth }) => !Number.isFinite(worth))) return null;
  return addMonth(changeMonths, base.day, next.day < base.day ? base.day : next.day, splitChange(base, next, assets, holdingsUpdates));
}

/** The months of a period, without anything from before a break in the days. */
function monthsOf(months: MonthParts[], period: Period): { list: MonthParts[]; from: string } {
  const today = months[months.length - 1].until;
  const [year, month] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  const from = period === 'month' ? today.slice(0, 7) : period === 'year' ? `${year}-01` : period === 'twelve' ? `${month === 12 ? year : year - 1}-${String((month % 12) + 1).padStart(2, '0')}` : '';
  const isIn = (entry: MonthParts) => (entry.month.length === 7 ? entry.month >= from : period === 'all');
  let first = months.length - 1;
  while (first > 0 && isIn(months[first - 1]) && months[first - 1].until === months[first].since) first -= 1;
  return { list: months.slice(first), from: from && `${from}-01` };
}

export function addUpPeriod(months: MonthParts[], period: Period, currency: DisplayCurrency, isCounted: (owner: string) => boolean): PeriodParts {
  const { list, from } = monthsOf(months, period);
  const at = SPLIT_CURRENCIES.indexOf(currency);
  const owners = list.flatMap((month) => month.owners).filter(({ owner }) => isCounted(owner));
  const sum = (part: (owner: OwnerParts) => number[] | undefined) => cents(owners.reduce((total, owner) => total + (part(owner)?.[at] ?? 0), 0));
  const reasons = [...new Set(owners.flatMap(({ unknown }) => Object.keys(unknown) as Unknown[]))];
  const unknown = reasons.map((reason) => ({ reason, value: sum((owner) => owner.unknown[reason]) })).filter(({ value }) => value !== 0).sort((left, right) => Math.abs(right.value) - Math.abs(left.value));
  const [money, growth, exchange, paid] = [sum((owner) => owner.money), sum((owner) => owner.growth), sum((owner) => owner.exchange), sum((owner) => owner.paid)];
  const { since } = list[0];
  return {
    since, money, growth, exchange, paid, unknown,
    change: cents([money, growth, exchange, paid, ...unknown.map(({ value }) => value)].reduce((total, value) => total + value, 0)),
    start: !from || since === addDay(from, -1) ? 'fits' : since < from ? 'early' : 'late',
  };
}
