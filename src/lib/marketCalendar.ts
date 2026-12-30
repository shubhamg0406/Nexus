import { isBareIndianSymbol, isIndianFundTicker, parseListing } from './exchanges.js';

/**
 * When a market last closed, so that a price can be judged by its own market: Friday's close is up to
 * date all weekend, and a price from last Tuesday is not.
 */
export type Market = 'US' | 'CA' | 'GB' | 'DE' | 'JP' | 'IN' | 'IN_FUND' | 'GOLD';

interface MarketHours {
  timeZone: string;
  open: string;
  close: string;
  isHoliday: (date: string) => boolean;
}

export interface Session {
  /** The trading day, as YYYY-MM-DD in the market's own time zone. */
  date: string;
  close: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const MARKETS: Record<Market, MarketHours> = {
  US: { timeZone: 'America/New_York', open: '09:30', close: '16:00', isHoliday: byYear(usHolidays) },
  CA: { timeZone: 'America/Toronto', open: '09:30', close: '16:00', isHoliday: byYear(canadaHolidays) },
  GB: { timeZone: 'Europe/London', open: '08:00', close: '16:30', isHoliday: byYear(ukHolidays) },
  DE: { timeZone: 'Europe/Berlin', open: '09:00', close: '17:30', isHoliday: byYear(germanyHolidays) },
  JP: { timeZone: 'Asia/Tokyo', open: '09:00', close: '15:30', isHoliday: byYear(japanHolidays) },
  IN: { timeZone: 'Asia/Kolkata', open: '09:15', close: '15:30', isHoliday: byYear(indiaHolidays) },
  // Fund houses publish the day's NAV late in the evening.
  IN_FUND: { timeZone: 'Asia/Kolkata', open: '23:30', close: '23:30', isHoliday: byYear(indiaHolidays) },
  GOLD: { timeZone: 'America/New_York', open: '00:00', close: '17:00', isHoliday: byYear((year) => [`${year}-01-01`, `${year}-12-25`]) },
};

const MARKET_BY_EXCHANGE: Record<string, Market> = {
  TSE: 'CA', CVE: 'CA', NEOE: 'CA', CNSX: 'CA', NSE: 'IN', BOM: 'IN', LON: 'GB', FRA: 'DE', TYO: 'JP',
};

export function getMarket(asset: { ticker?: string; assetClass: string; country: string }): Market {
  const ticker = asset.ticker?.trim() ?? '';
  if (!ticker && asset.assetClass === 'Gold') return 'GOLD';
  if (isIndianFundTicker(ticker)) return 'IN_FUND';
  const listing = parseListing(ticker);
  if (listing) return MARKET_BY_EXCHANGE[listing.exchange] ?? 'US';
  if (asset.country.trim().toLowerCase() === 'india') {
    if (/mutual|fund|^mfs?$/i.test(asset.assetClass.trim()) || /^(\d{5,}|INF[0-9A-Z]{9})$/i.test(ticker)) return 'IN_FUND';
    if (isBareIndianSymbol(ticker, asset.country)) return 'IN';
  }
  return 'US';
}

/** The trading day that finished most recently. */
export function getLastSession(market: Market, now: number): Session {
  let date = getMarketDate(market, now);
  while (!isTradingDay(market, date) || toInstant(market, date, MARKETS[market].close) > now) date = addDays(date, -1);
  return { date, close: toInstant(market, date, MARKETS[market].close) };
}

export function isMarketOpen(market: Market, now: number) {
  const date = getMarketDate(market, now);
  const { open, close } = MARKETS[market];
  return isTradingDay(market, date) && now >= toInstant(market, date, open) && now < toInstant(market, date, close);
}

/** How many finished trading days came after the day of this price. */
export function getSessionsBehind(market: Market, asOf: number, now: number) {
  const priceDate = getMarketDate(market, asOf);
  let date = getLastSession(market, now).date;
  let behind = 0;
  while (date > priceDate && behind < 30) {
    if (isTradingDay(market, date)) behind += 1;
    date = addDays(date, -1);
  }
  return behind;
}

/** The close of a trading day that a source names only by date. */
export function getCloseOfDate(market: Market, date: string) {
  return toInstant(market, date, MARKETS[market].close);
}

/** YYYY-MM-DD in the market's time zone. */
export function getMarketDate(market: Market, time: number) {
  const parts = getZonedParts(MARKETS[market].timeZone, time);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function isTradingDay(market: Market, date: string) {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  return weekday !== 0 && weekday !== 6 && !MARKETS[market].isHoliday(date);
}

const zonedFormats = new Map<string, Intl.DateTimeFormat>();

function getZonedParts(timeZone: string, time: number) {
  let format = zonedFormats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-CA', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    });
    zonedFormats.set(timeZone, format);
  }
  return Object.fromEntries(format.formatToParts(time).map((part) => [part.type, part.value]));
}

function toInstant(market: Market, date: string, clock: string) {
  const wanted = Date.parse(`${date}T${clock}:00Z`);
  const parts = getZonedParts(MARKETS[market].timeZone, wanted);
  const shown = Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:00Z`);
  return wanted - (shown - wanted);
}

function addDays(date: string, days: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

function byYear(list: (year: number) => string[]) {
  const cache = new Map<number, Set<string>>();
  return (date: string) => {
    const year = Number(date.slice(0, 4));
    let holidays = cache.get(year);
    if (!holidays) {
      holidays = new Set(list(year));
      cache.set(year, holidays);
    }
    return holidays.has(date);
  };
}

const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
const on = (year: number, month: number, day: number) => new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);

/** The nth weekday of a month (1 = Monday); -1 is the last one. */
function nthWeekday(year: number, month: number, weekday: number, nth: number) {
  if (nth < 0) {
    const last = on(year, month + 1, 0);
    return addDays(last, -((weekdayOf(last) - weekday + 7) % 7));
  }
  const first = on(year, month, 1);
  return addDays(first, ((weekday - weekdayOf(first) + 7) % 7) + (nth - 1) * 7);
}

/** A weekend holiday moves to the nearest weekday. */
function nearestWeekday(date: string) {
  const weekday = weekdayOf(date);
  return weekday === 6 ? addDays(date, -1) : weekday === 0 ? addDays(date, 1) : date;
}

/** A weekend holiday moves to the next weekday that is not taken already. */
function nextWeekdays(dates: string[]) {
  const taken: string[] = [];
  for (const date of dates) {
    let day = date;
    while ([0, 6].includes(weekdayOf(day)) || taken.includes(day)) day = addDays(day, 1);
    taken.push(day);
  }
  return taken;
}

function easterSunday(year: number) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return on(year, Math.floor(n / 31), (n % 31) + 1);
}

function usHolidays(year: number) {
  const newYear = on(year, 1, 1);
  return [
    // When New Year's Day is a Saturday, the exchanges stay open on the Friday before it.
    ...(weekdayOf(newYear) === 6 ? [] : [nearestWeekday(newYear)]),
    nthWeekday(year, 1, 1, 3),
    nthWeekday(year, 2, 1, 3),
    addDays(easterSunday(year), -2),
    nthWeekday(year, 5, 1, -1),
    nearestWeekday(on(year, 6, 19)),
    nearestWeekday(on(year, 7, 4)),
    nthWeekday(year, 9, 1, 1),
    nthWeekday(year, 11, 4, 4),
    nearestWeekday(on(year, 12, 25)),
  ];
}

function canadaHolidays(year: number) {
  const victoriaDay = addDays(on(year, 5, 24), -((weekdayOf(on(year, 5, 24)) + 6) % 7));
  return [
    ...nextWeekdays([on(year, 1, 1)]),
    nthWeekday(year, 2, 1, 3),
    addDays(easterSunday(year), -2),
    victoriaDay,
    ...nextWeekdays([on(year, 7, 1)]),
    nthWeekday(year, 8, 1, 1),
    nthWeekday(year, 9, 1, 1),
    nthWeekday(year, 10, 1, 2),
    ...nextWeekdays([on(year, 12, 25), on(year, 12, 26)]),
  ];
}

function ukHolidays(year: number) {
  const easter = easterSunday(year);
  return [
    ...nextWeekdays([on(year, 1, 1)]),
    addDays(easter, -2),
    addDays(easter, 1),
    nthWeekday(year, 5, 1, 1),
    nthWeekday(year, 5, 1, -1),
    nthWeekday(year, 8, 1, -1),
    ...nextWeekdays([on(year, 12, 25), on(year, 12, 26)]),
  ];
}

function germanyHolidays(year: number) {
  const easter = easterSunday(year);
  return [on(year, 1, 1), addDays(easter, -2), addDays(easter, 1), on(year, 5, 1), on(year, 12, 24), on(year, 12, 25), on(year, 12, 26), on(year, 12, 31)];
}

/**
 * Only the fixed dates. India and Japan also close on days that follow the moon or a yearly notice;
 * `priceStatus` allows for those by accepting one missing day from a source that was asked after the close.
 */
function indiaHolidays(year: number) {
  return [on(year, 1, 26), addDays(easterSunday(year), -2), on(year, 5, 1), on(year, 8, 15), on(year, 10, 2), on(year, 12, 25)];
}

function japanHolidays(year: number) {
  return [on(year, 1, 1), on(year, 1, 2), on(year, 1, 3), on(year, 5, 3), on(year, 5, 4), on(year, 5, 5), on(year, 12, 31)];
}
