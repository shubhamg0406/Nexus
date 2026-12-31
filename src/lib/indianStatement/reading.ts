import type { CasHolding } from './types';

const ISIN = /^IN[A-Z0-9]{9}\d$/;

/** Twelve characters with a check digit that fits, so a misread one is never taken for another security. */
export function readIsin(text: string): string | null {
  const code = text.trim().toUpperCase();
  if (!ISIN.test(code)) return null;
  const digits = [...code].map((character) => String(parseInt(character, 36))).join('');
  const sum = [...digits].reverse().reduce((total, digit, index) => {
    const value = Number(digit) * (index % 2 ? 2 : 1);
    return total + (value > 9 ? value - 9 : value);
  }, 0);
  return sum % 10 === 0 ? code : null;
}

/** What looks like an ISIN, right or wrong, so that a row Nexus cannot read is noticed. */
export const looksLikeIsin = (text: string) => ISIN.test(text.trim().toUpperCase());

/** `undefined` for text that is no number, `null` where the statement prints a dash or "N.A.". */
export function readAmount(text: string): number | null | undefined {
  const value = text.trim();
  if (/^(-+|n\.?a\.?|not available)$/i.test(value)) return null;
  const isNegative = /^\(.+\)$/.test(value) || value.startsWith('-');
  const digits = value.replace(/^\(|\)$/g, '').replace(/^-/, '');
  if (!/^(\d[\d,]*(\.\d+)?|\.\d+)$/.test(digits)) return undefined;
  const number = Number(digits.replace(/,/g, ''));
  return isNegative ? -number : number;
}

/** Units × price gives the value, as far as the printed decimals allow. */
export const closes = (units: number, price: number, value: number) => value > 0 && Math.abs(units * price - value) <= Math.max(0.05, value * 0.002);

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** `30-Nov-2026` or `30-11-2026`, as the end of that day in India. */
export function readDay(text: string): number | null {
  const [, day, month, year] = /^(\d{1,2})[-/ ]([A-Za-z]{3}|\d{1,2})[-/ ](\d{4})$/.exec(text.trim()) ?? [];
  if (!day) return null;
  const index = /^\d/.test(month) ? Number(month) - 1 : MONTHS.indexOf(month.toLowerCase());
  const at = Date.UTC(Number(year), index, Number(day), 10);
  return index >= 0 && index < 12 && new Date(at).getUTCDate() === Number(day) ? at : null;
}

/** An Indian ISIN says what it is: `INF` is a fund, `INE` a company, whose next number tells shares from debt. */
export function kindOf(isin: string): CasHolding['kind'] {
  if (isin.startsWith('INF')) return 'fund';
  if (isin.startsWith('IN9')) return 'stock';
  return isin.startsWith('INE') && ['01', '03', '04', '13', '20'].includes(isin.slice(7, 9)) ? 'stock' : 'bond';
}

export const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();
export const lastFour = (text: string) => `ending ${text.replace(/[^A-Z0-9]/gi, '').slice(-4)}`;

/** `ZERODHA BROKING LIMITED` reads better as `Zerodha Broking`. */
export const readableName = (name: string) => oneLine(name).replace(/[,.]?\s*\b(private|pvt|limited|ltd)\b\.?/gi, '').toLowerCase().replace(/\b[a-z]/g, (letter) => letter.toUpperCase()).trim();
