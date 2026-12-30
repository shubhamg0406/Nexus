import type { SheetCell } from "./types";

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_NAMES = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

export const clean = (value: unknown) => String(value ?? "").replace(/[\u00a0\u200b\ufeff]/g, " ").replace(/\s+/g, " ").trim();
export const key = (value: unknown) => clean(value).toLowerCase();
export const cellText = (cell?: SheetCell) => clean(cell?.text || (cell?.value === null ? "" : cell?.value));
export const isBlank = (cell?: SheetCell) => cellText(cell) === "";

/** 1 to 12 for "Apr", "April" and "Sept", otherwise 0. */
export const monthNumber = (word: string) => {
  const name = word.toLowerCase().replace(/\.$/, "");
  if (name === "sept") return 9;
  return (MONTHS.indexOf(name) + 1) || (MONTH_NAMES.indexOf(name) + 1);
};

export const toDay = (year: number, month: number, day: number) => {
  if (year < 100) year += 2000;
  if (year < 1970 || year > 2100 || month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate()) return "";
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
};

/** Sheets and Excel count days from 30 Dec 1899. */
export const serialToDay = (serial: number) => {
  const date = new Date(Math.floor(serial) * 86_400_000 - 2_209_161_600_000);
  return Number.isNaN(date.getTime()) ? "" : toDay(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
};

const NUMERIC_DATE = /^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4}|\d{2})(?:[ ,T].*)?$/;

/** "day" or "month" when the text settles which comes first, "either" when it does not, "" when it is no such date. */
export const dateOrder = (text: string): "day" | "month" | "either" | "" => {
  const match = NUMERIC_DATE.exec(text);
  if (!match) return "";
  const [first, second] = [Number(match[1]), Number(match[2])];
  if (first > 12 && second <= 12) return "day";
  if (second > 12 && first <= 12) return "month";
  return first <= 12 && first !== second ? "either" : "";
};

export interface DateHints { dayFirst: boolean; year?: number }

export const readDate = (cell: SheetCell | undefined, hints: DateHints, allowSerial = false): string => {
  if (!cell) return "";
  if (cell.date) return cell.date;
  if (typeof cell.value === "number") return allowSerial && cell.value > 25_569 && cell.value < 73_415 ? serialToDay(cell.value) : "";
  const text = cellText(cell).replace(/^(mon|tue|wed|thu|fri|sat|sun)[a-z]*[,. ]+/i, "").replace(/(\d)(st|nd|rd|th)\b/i, "$1");
  let match = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T].*)?$/.exec(text);
  if (match) return toDay(Number(match[1]), Number(match[2]), Number(match[3]));
  match = NUMERIC_DATE.exec(text);
  if (match) {
    const [first, second, year] = [Number(match[1]), Number(match[2]), Number(match[3])];
    const order = dateOrder(text);
    const dayFirst = order === "day" || (order !== "month" && hints.dayFirst);
    return dayFirst ? toDay(year, second, first) : toDay(year, first, second);
  }
  match = /^(\d{1,2})[-/. ]+([a-z]{3,9})\.?(?:[-/., ]+(\d{4}|\d{2}))?$/i.exec(text);
  if (match && monthNumber(match[2])) return match[3] || hints.year ? toDay(Number(match[3] || hints.year), monthNumber(match[2]), Number(match[1])) : "";
  match = /^([a-z]{3,9})\.?[-/. ]+(\d{1,2})(?:(?:,\s*|[-/. ]+)(\d{4}|\d{2}))?$/i.exec(text);
  if (match && monthNumber(match[1])) return match[3] || hints.year ? toDay(Number(match[3] || hints.year), monthNumber(match[1]), Number(match[2])) : "";
  return "";
};

/** Reads "$1,234.56", "(12.00)", "-5 CAD", "1.234,56" and "12.00 DR", with every decimal. Null when the text is not a number. */
export const readNumber = (cell: SheetCell | undefined, commaDecimals = false): number | null => {
  if (!cell || cell.date) return null;
  if (typeof cell.value === "number") return Number.isFinite(cell.value) ? cell.value : null;
  if (typeof cell.value !== "string") return null;
  // The full stop of "Rs." would otherwise be read as a decimal point.
  let text = clean(cell.value).replace(/[\u2212\u2013]/g, "-").replace(/\brs\.?(?=\s*-?\d)/i, "");
  if (!/\d/.test(text)) return null;
  const debit = /\s?DR$/i.test(text);
  const negative = /^\(.*\)$/.test(text) || /^[^\d(]*-/.test(text) || /\d-$/.test(text) || debit;
  text = text.replace(/\s?(CR|DR)$/i, "").replace(/^\((.*)\)$/, "$1");
  // Only a currency sign or a short code may stand next to the number.
  if (!/^-?\s*(?:[A-Z]{1,3})?\s*[\p{Sc}]?\s*-?\s*[\d.,' ]+\s*-?\s*(?:[A-Z]{3}|[\p{Sc}])?$/iu.test(text)) return null;
  let digits = text.replace(/[^\d.,]/g, "");
  const comma = digits.lastIndexOf(","); const dot = digits.lastIndexOf(".");
  const commaIsDecimal = comma > dot
    ? (dot >= 0 || /,\d{1,2}$/.test(digits)) && (digits.match(/,/g) || []).length === 1
    : comma < 0 && commaDecimals && /\.\d{3}$/.test(digits) ? true : (digits.match(/\./g) || []).length > 1;
  digits = commaIsDecimal ? digits.replace(/\./g, "").replace(",", ".") : digits.replace(/,/g, "");
  const number = Number.parseFloat(digits);
  if (!Number.isFinite(number)) return null;
  return negative ? -number : number;
};

/** The same, in whole cents. For quantities and unit prices use `readNumber`. */
export const readAmount = (cell: SheetCell | undefined, commaDecimals = false): number | null => {
  const number = readNumber(cell, commaDecimals);
  return number === null ? null : Math.round(number * 100) / 100;
};
