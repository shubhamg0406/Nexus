import type { Dividend, DividendPeriod } from './dividends';
import { isTyped, netOf, placeOf } from './dividends';
import { convertAmount } from './portfolioMetrics';
import type { DisplayCurrency } from './portfolioMetrics';

export interface DividendLine { label: string; value: number; items: Dividend[] }

export interface DividendYear {
  year: string;
  /** After tax withheld, like every other amount here. */
  total: number;
  tax: number;
  reinvested: number;
  /** January to December. */
  months: number[];
  holdings: DividendLine[];
  people: DividendLine[];
  /** Counted in this year. */
  count: number;
  /** Not in any number, because the rate of their day is missing. */
  leftOut: Dividend[];
}

const toCents = (amount: number) => Math.round(amount * 100);

/** In cents, so that months, holdings and people always add up to the total. Null without the rate of that day. */
export function centsOf(dividend: Dividend, currency: DisplayCurrency): { net: number; tax: number } | null {
  const rates = dividend.rates ? { USD: 1, ...dividend.rates } : null;
  const [amount, tax] = [dividend.amount, dividend.tax ?? 0].map((value) => (dividend.currency === currency ? value : convertAmount(value, dividend.currency, currency, rates)));
  return Number.isFinite(amount) && Number.isFinite(tax) ? { net: toCents(amount) - toCents(tax), tax: toCents(tax) } : null;
}

export const listYears = (dividends: Dividend[]) => [...new Set(dividends.map(({ day }) => day.slice(0, 4)))].sort().reverse();

export function addUpYear(dividends: Dividend[], year: string, currency: DisplayCurrency, nameOf: (dividend: Dividend) => string, personOf: (owner: string) => string): DividendYear {
  const months = Array.from({ length: 12 }, () => 0);
  const holdings = new Map<string, DividendLine>();
  const people = new Map<string, DividendLine>();
  const leftOut: Dividend[] = [];
  let [total, tax, reinvested, count] = [0, 0, 0, 0];
  const put = (lines: Map<string, DividendLine>, label: string, value: number, dividend: Dividend) => {
    const key = label.trim().toLowerCase();
    const line = lines.get(key) ?? { label, value: 0, items: [] };
    line.value += value;
    line.items.push(dividend);
    lines.set(key, line);
  };
  for (const dividend of dividends.filter(({ day }) => day.startsWith(year))) {
    const cents = centsOf(dividend, currency);
    if (!cents) { leftOut.push(dividend); continue; }
    count += 1;
    total += cents.net;
    tax += cents.tax;
    if (dividend.reinvested) reinvested += cents.net;
    months[Number(dividend.day.slice(5, 7)) - 1] += cents.net;
    put(holdings, nameOf(dividend), cents.net, dividend);
    put(people, personOf(dividend.owner), cents.net, dividend);
  }
  const list = (lines: Map<string, DividendLine>) => [...lines.values()].map((line) => ({ ...line, value: line.value / 100, items: [...line.items].sort((left, right) => right.day.localeCompare(left.day)) })).sort((left, right) => right.value - left.value || left.label.localeCompare(right.label));
  return { year, total: total / 100, tax: tax / 100, reinvested: reinvested / 100, months: months.map((value) => value / 100), holdings: list(holdings), people: list(people), count, leftOut };
}

export interface YearChange { value: number; rate: number | null; until: string }

/**
 * The same days of two years, up to the last day the files of this year cover.
 * Null unless files cover both for every account that paid something: a missing file is not a fall.
 */
export function compareYears(dividends: Dividend[], periods: DividendPeriod[], year: string, currency: DisplayCurrency): YearChange | null {
  const before = String(Number(year) - 1);
  const recent = dividends.filter(({ day }) => day.startsWith(year) || day.startsWith(before));
  if (!recent.some(({ day }) => day.startsWith(before)) || recent.some(isTyped)) return null;
  const covers = new Map<string, DividendPeriod[]>();
  const keyOf = (platformId: string, account: string) => `${platformId}|${account}`;
  for (const period of periods) covers.set(keyOf(period.platformId, period.account), [...(covers.get(keyOf(period.platformId, period.account)) ?? []), period]);
  const accounts = [...new Set(recent.map((dividend) => { const { platformId, account } = placeOf(dividend); return keyOf(platformId, account); }))];
  const start = `${year}-01-01`;
  const ends = accounts.map((key) => covers.get(key)?.find(({ from, to }) => from <= start && to >= start)?.to);
  if (ends.some((end) => !end)) return null;
  const until = [...ends as string[], `${year}-12-31`].sort()[0].slice(5);
  const last = `${before}-${until}`;
  if (!accounts.every((key) => covers.get(key)!.some(({ from, to }) => from <= `${before}-01-01` && to >= (until === '02-29' ? `${before}-02-28` : last)))) return null;
  const cents = [year, before].map((each) => recent.filter(({ day }) => day.startsWith(each) && day.slice(5) <= until).map((dividend) => centsOf(dividend, currency)));
  if (cents.flat().some((each) => !each)) return null;
  const [now, then] = cents.map((each) => each.reduce((sum, one) => sum + one!.net, 0));
  if (then <= 0) return null;
  return { value: (now - then) / 100, rate: (now - then) / then, until: `${year}-${until}` };
}

/** By currency, as they were paid. For a list before anything is saved. */
export function sumPaid(dividends: Dividend[]): Array<[Dividend['currency'], number]> {
  const sums = new Map<Dividend['currency'], number>();
  for (const dividend of dividends) sums.set(dividend.currency, (sums.get(dividend.currency) ?? 0) + netOf(dividend));
  return [...sums];
}
