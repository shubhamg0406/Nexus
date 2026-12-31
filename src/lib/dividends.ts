import type { Asset } from '../store/db';
import type { PortfolioDocument } from '../store/portfolioHelpers';
import { MAX_SAVED_BYTES, savedSize, SPREADSHEET_ID } from './sources';

type Currency = Asset['currency'];

/** One payment. Saved with the portfolio, so a holding that is sold keeps its history. */
export interface Dividend {
  /** Worked out from the payment itself, so the same file twice adds nothing. A typed one starts with `hand:`. */
  id: string;
  holdingId?: string;
  /** What the holding was called then. */
  name: string;
  /** Whose it was, as far as Nexus knows. */
  owner: string;
  /** `2026-12-30`, exactly as the file gives it. */
  day: string;
  currency: Currency;
  /** Before tax. Below zero for one that was taken back. */
  amount: number;
  /** Withheld, as a positive amount. */
  tax?: number;
  reinvested?: boolean;
  /** Ids of its tax lines, and of the same payment in another file. */
  otherIds?: string[];
  /** For one US dollar, on that day. */
  rates?: DayRates;
}

export interface DayRates { CAD: number; INR: number }

/** Days for which a file listed every payment of one account. `account` is a short code, never its number. */
export interface DividendPeriod { platformId: string; owner: string; account: string; from: string; to: string }

/** What one update does to the saved dividends. */
export interface DividendChange {
  add?: Dividend[];
  /** New versions of saved ones, by id. */
  replace?: Dividend[];
  remove?: string[];
  periods?: DividendPeriod[];
}

/** Kept with the other undo data. */
export interface DividendUndo {
  addedDividends?: string[];
  /** Saved ones as they were before they were changed or removed. */
  replacedDividends?: Dividend[];
  /** The days of the accounts this update touched, as they were. */
  dividendPeriods?: { accounts: string[]; before: DividendPeriod[] };
}

/** All dividends together. The portfolio as a whole has a limit too. */
export const MAX_DIVIDEND_BYTES = 200_000;
/** Said while there is still this much room. */
const LOW_ROOM_BYTES = 40_000;

const DAY = 86_400_000;
export const isDay = (text: unknown): text is string => typeof text === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(text) && new Date(`${text}T00:00:00Z`).toJSON()?.slice(0, 10) === text;
export const addDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
export const daysApart = (left: string, right: string) => Math.abs(Date.parse(left) - Date.parse(right)) / DAY;

export const isTyped = ({ id }: Dividend) => id.startsWith('hand:');
/** `ibkr` and the account's code, out of the id. */
export const placeOf = ({ id }: Dividend) => { const [platformId, account] = id.split(':'); return { platformId, account }; };
export const idsOf = ({ id, otherIds = [] }: Dividend) => [id, ...otherIds];
export const netOf = ({ amount, tax = 0 }: Dividend) => Math.round((amount - tax) * 100) / 100;

const byDay = (left: Dividend, right: Dividend) => left.day.localeCompare(right.day) || left.id.localeCompare(right.id);
const accountOf = ({ platformId, owner, account }: DividendPeriod) => `${platformId}|${owner.trim().toLowerCase()}|${account}`;

/** Joins days that touch or overlap. */
export function mergePeriods(periods: DividendPeriod[]): DividendPeriod[] {
  const merged: DividendPeriod[] = [];
  for (const period of [...periods].sort((left, right) => accountOf(left).localeCompare(accountOf(right)) || left.from.localeCompare(right.from))) {
    const last = merged[merged.length - 1];
    if (last && accountOf(last) === accountOf(period) && period.from <= addDays(last.to, 1)) merged[merged.length - 1] = { ...period, ...last, to: period.to > last.to ? period.to : last.to };
    else merged.push(period);
  }
  return merged;
}

export class DividendsFullError extends Error {
  constructor(count: number) {
    super(`There is no room for ${count === 1 ? 'this dividend' : `these ${count} dividends`}. Nothing was changed, and no older one was removed.`);
    this.name = 'DividendsFullError';
  }
}

/** Bytes left for dividends: their own limit, or what the rest of the portfolio leaves. Undo data makes room, so it does not count. */
export function dividendRoom(portfolio: PortfolioDocument) {
  return Math.min(MAX_DIVIDEND_BYTES - savedSize(portfolio.dividends ?? []), MAX_SAVED_BYTES - savedSize({ ...portfolio, restorePoints: [] }));
}

/** About how many more fit, once that is worth saying. */
export function describeRoom(room: number, saved: Dividend[], added: Dividend[] = []): string {
  const left = room - savedSize(added);
  const all = [...saved, ...added];
  if (left >= LOW_ROOM_BYTES || all.length === 0) return '';
  const count = Math.max(0, Math.floor(left / (savedSize(all) / all.length)));
  return count === 0 ? 'There is no room for more dividends.' : `Space is running low: about ${count} more ${count === 1 ? 'dividend fits' : 'dividends fit'}.`;
}

export const hasDividendChange = (change?: DividendChange) => Boolean(change && (change.add?.length || change.replace?.length || change.remove?.length || change.periods?.length));

const count = (size: number, one: string, many = `${one}s`) => `${size} ${size === 1 ? one : many}`;

/** "14 dividends added, 1 tax line added" */
export function describeDividends({ add = [], replace = [], remove = [] }: DividendChange = {}): string {
  const taxOnly = add.filter(({ amount }) => amount === 0).length;
  return [
    add.length > taxOnly && `${count(add.length - taxOnly, 'dividend')} added`, taxOnly > 0 && `${count(taxOnly, 'tax line')} added`,
    replace.length > 0 && `${count(replace.length, 'dividend')} matched`, remove.length > add.length && `${count(remove.length - add.length, 'dividend')} removed`,
  ].filter(Boolean).join(', ');
}

/** Works on what is saved now, so a payment another device has added meanwhile is not added again. */
export function applyDividends(portfolio: PortfolioDocument, { add = [], replace = [], remove = [], periods = [] }: DividendChange): { portfolio: PortfolioDocument; undo: DividendUndo; added: Dividend[]; removed: Dividend[] } {
  const saved = portfolio.dividends ?? [];
  const known = new Set(saved.flatMap(idsOf));
  const added = add.filter(({ id }) => !known.has(id));
  const newer = new Map(replace.map((dividend) => [dividend.id, dividend]));
  const removed = saved.filter(({ id }) => remove.includes(id));
  const replaced = saved.filter((dividend) => newer.has(dividend.id) || removed.includes(dividend));
  const dividends = [...saved.filter((dividend) => !removed.includes(dividend)).map((dividend) => newer.get(dividend.id) ?? dividend), ...added].sort(byDay);
  const accounts = [...new Set(periods.map(accountOf))];
  const own = portfolio.dividendPeriods ?? [];
  const next: PortfolioDocument = {
    ...portfolio, ...(dividends.length || saved.length ? { dividends } : {}),
    ...(periods.length ? { dividendPeriods: mergePeriods([...own, ...periods]) } : {}),
  };
  if (added.length && dividendRoom(next) < 0) throw new DividendsFullError(added.length);
  return {
    portfolio: next, added, removed,
    undo: {
      ...(added.length ? { addedDividends: added.map(({ id }) => id) } : {}), ...(replaced.length ? { replacedDividends: replaced } : {}),
      ...(accounts.length ? { dividendPeriods: { accounts, before: own.filter((period) => accounts.includes(accountOf(period))) } } : {}),
    },
  };
}

export function undoDividends(portfolio: PortfolioDocument, { addedDividends = [], replacedDividends = [], dividendPeriods }: DividendUndo): Pick<PortfolioDocument, 'dividends' | 'dividendPeriods'> {
  const gone = new Set([...addedDividends, ...replacedDividends.map(({ id }) => id)]);
  return {
    ...(gone.size ? { dividends: [...(portfolio.dividends ?? []).filter(({ id }) => !gone.has(id)), ...replacedDividends].sort(byDay) } : {}),
    ...(dividendPeriods ? { dividendPeriods: [...(portfolio.dividendPeriods ?? []).filter((period) => !dividendPeriods.accounts.includes(accountOf(period))), ...dividendPeriods.before] } : {}),
  };
}

type Money = Partial<Record<Currency, number>>;

/**
 * Units bought with a reinvested dividend look like new money when the holdings are updated. This is what to take off again.
 * Only payments after the first update of that place count: the units of earlier ones were there from the start.
 */
export function reinvestedMoney({ holdingsUpdates = [] }: Pick<PortfolioDocument, 'holdingsUpdates'>, place: { platformId: string; owner: string }, dividends: Dividend[]): Money {
  const first = Math.min(...holdingsUpdates.filter(({ platformId, owner }) => platformId === SPREADSHEET_ID || (platformId === place.platformId && owner.trim().toLowerCase() === place.owner.trim().toLowerCase())).map(({ at }) => at));
  const money: Money = {};
  if (!Number.isFinite(first)) return money;
  const start = new Date(first).toISOString().slice(0, 10);
  for (const dividend of dividends) {
    if (dividend.reinvested && dividend.day > start) money[dividend.currency] = Math.round(((money[dividend.currency] ?? 0) + netOf(dividend)) * 100) / 100;
  }
  return money;
}

const isRate = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;
const isAmount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Out of a backup, where anything could be. What is not a dividend is left out. */
export function readDividends(value: unknown): Dividend[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): Dividend[] => {
    const { id, holdingId, name, owner, day, currency, amount, tax, reinvested, otherIds, rates } = (item ?? {}) as Partial<Dividend>;
    if (typeof id !== 'string' || !id || typeof name !== 'string' || typeof owner !== 'string' || !isDay(day) || !['CAD', 'INR', 'USD'].includes(currency as string) || !isAmount(amount)) return [];
    return [{
      id, ...(typeof holdingId === 'string' ? { holdingId } : {}), name, owner, day, currency: currency!, amount, ...(isAmount(tax) && tax !== 0 ? { tax } : {}), ...(reinvested === true ? { reinvested } : {}),
      ...(Array.isArray(otherIds) && otherIds.length ? { otherIds: otherIds.filter((other) => typeof other === 'string') } : {}),
      ...(isRate(rates?.CAD) && isRate(rates?.INR) ? { rates: { CAD: rates.CAD, INR: rates.INR } } : {}),
    }];
  });
}

export function readPeriods(value: unknown): DividendPeriod[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): DividendPeriod[] => {
    const { platformId, owner, account, from, to } = (item ?? {}) as Partial<DividendPeriod>;
    return typeof platformId === 'string' && typeof owner === 'string' && typeof account === 'string' && isDay(from) && isDay(to) && from <= to ? [{ platformId, owner, account, from, to }] : [];
  });
}

/** The payments of a copy that are not here. */
export function missingDividends(saved: Dividend[] = [], copy: unknown): Dividend[] {
  const known = new Set(saved.flatMap(idsOf));
  return [...new Map(readDividends(copy).filter((dividend) => !idsOf(dividend).some((id) => known.has(id))).map((dividend) => [dividend.id, dividend])).values()];
}

/** Payments without the rates of their day get them, where that day is known. */
export const withRates = (dividends: Dividend[], rates: Map<string, DayRates>) => dividends.map((dividend) => {
  const found = dividend.rates ?? rates.get(dividend.day);
  return found ? { ...dividend, rates: found } : dividend;
});

/** The rates of each day that are not saved yet. One request with the first and the last day, and nothing about the payments. */
export async function findDayRates(dividends: Dividend[], saved: Dividend[], fetchRates: (from: string, to: string) => Promise<Map<string, DayRates>>): Promise<Map<string, DayRates>> {
  const known = new Map(saved.flatMap(({ day, rates }) => (rates ? [[day, rates] as const] : [])));
  const days = [...new Set(dividends.filter(({ rates, day }) => !rates && !known.has(day)).map(({ day }) => day))].sort();
  if (days.length === 0) return known;
  const found = await fetchRates(addDays(days[0], -7), days[days.length - 1]);
  for (const day of days) {
    // Banks set no rate at a weekend or on a holiday, so the last one before it applies.
    const at = Array.from({ length: 8 }, (_, ago) => addDays(day, -ago)).find((other) => found.has(other));
    if (at) known.set(day, found.get(at)!);
  }
  return known;
}
