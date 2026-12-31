import type { Asset } from '../store/db';
import type { PortfolioDocument } from '../store/portfolioHelpers';
import { addDays, isDay, mergePeriods } from './dividends';
import type { DividendPeriod } from './dividends';
import { parseListing } from './exchanges';
import { MAX_SAVED_BYTES, savedSize } from './sources';
import type { RestorePoint } from './sources';
import type { AccountKind } from './statements/types';

/**
 * `drip`: units bought with a dividend. `capital`: return of capital. `cost`: any other change of the cost.
 * `move`: units that went in or out without a sale. `event`: something a file names and Nexus does not work out.
 */
export type TradeKind = 'buy' | 'sell' | 'drip' | 'capital' | 'cost' | 'split' | 'move' | 'event';

/** What somebody said about one line that Nexus cannot settle by itself. */
export type TradeAnswer =
  /** Moves and events: nothing changes, or it was entered by hand as something else. */
  | { is: 'nothing' }
  /** Units went to a TFSA or FHSA: sold at the value of that day. */
  | { is: 'tfsa'; amount: number }
  /** Whether a loss counts is not on the pages of the tax agency, so it is asked. */
  | { is: 'fhsa'; amount: number; isDenied?: boolean }
  /** New units for each old one. */
  | { is: 'split'; ratio: number }
  /** A loss with a purchase elsewhere in the 30 days. `seen`: how many such purchases Nexus knew of then. */
  | { is: 'allowed'; seen?: number } | { is: 'denied'; seen?: number }
  /** The part of the loss that is not allowed, in Canadian dollars. */
  | { is: 'part'; amount: number; note: string; seen?: number };

/** One purchase, sale or change of cost. Saved with the portfolio, so a holding that is sold keeps its history. */
export interface Trade {
  /** `ibkr:a1b:…`, worked out from the trade itself, so the same file twice adds nothing. A typed one starts with `hand:`. */
  id: string;
  /** `VTI USD`: what tells securities apart, together with the person. */
  security: string;
  name: string;
  isin?: string;
  owner: string;
  /** Missing when nobody has said yet. It is asked for, never assumed. */
  account?: AccountKind;
  kind: TradeKind;
  /** The settlement date, or the trade date when the file has no other. */
  day: string;
  /** The trade date, when `day` is another one. */
  tradeDay?: string;
  /** `day` is the trade date, because no settlement date is known. */
  isTradeDay?: boolean;
  /** Always above zero, except for a `move` out. */
  units?: number;
  currency: Asset['currency'];
  /** Before fees. For `cost` it can be below zero. */
  amount?: number;
  fee?: number;
  /** Canadian dollars for one unit of `currency`. */
  rate?: number;
  /** The day of the rate, when the bank set none on `day`. */
  rateDay?: string;
  /** Somebody typed the rate. */
  isRateTyped?: boolean;
  /** For `split`: new units for each old one. */
  ratio?: number;
  /** What the file called it, or somebody's note. */
  note?: string;
  answer?: TradeAnswer;
  /** Somebody looked at what Nexus marked "To check" and agrees. */
  isChecked?: boolean;
  /** Ids of the same trade in another file. */
  otherIds?: string[];
}

/** Days for which a file listed every trade of one account, or somebody said there were none. */
export interface TradePeriod extends DividendPeriod { kind?: AccountKind }

/** What one person says about one security. */
export interface TaxPool {
  owner: string;
  security: string;
  /** At the end of `day`. Everything up to then is part of it. `cost` is in Canadian dollars. */
  opening?: { day: string; units: number; cost: number };
  /** The same security under another symbol or currency. Its trades count there. */
  joinedTo?: string;
  /** Years without a return of capital on the slip. */
  noCapital?: string[];
}

export interface TradeChange {
  add?: Trade[];
  /** New versions of saved ones, by id. */
  replace?: Trade[];
  remove?: string[];
  periods?: TradePeriod[];
  /** New versions, whole. One that says nothing is removed. */
  pools?: TaxPool[];
}

export interface TradeUndo {
  addedTrades?: string[];
  replacedTrades?: Trade[];
  removedTrades?: Trade[];
  tradePeriods?: { accounts: string[]; before: TradePeriod[] };
  taxPools?: { keys: string[]; before: TaxPool[] };
}

type Saved = Pick<PortfolioDocument, 'trades' | 'tradePeriods' | 'taxPools'>;

/** Trades, their days and the answers together. The portfolio as a whole has a limit too. */
export const MAX_TRADE_BYTES = 200_000;
const LOW_ROOM_BYTES = 40_000;
/** Undo data this young is never given up for trades. */
export const SAFE_UNDO_DAYS = 7;

export const isTypedTrade = ({ id }: Trade) => id.startsWith('hand:');
export const tradeIds = ({ id, otherIds = [] }: Trade) => [id, ...otherIds];
export const isPurchase = ({ kind }: Trade) => kind === 'buy' || kind === 'drip';
/** The day it was agreed. Two files of one trade agree on it more often than on the settlement. */
export const agreedOn = ({ day, tradeDay }: Trade) => tradeDay ?? day;

const plain = (text: string) => text.trim().toLowerCase();
const byDay = (left: Trade, right: Trade) => left.day.localeCompare(right.day) || left.id.localeCompare(right.id);
const accountOf = ({ platformId, owner, account }: DividendPeriod) => `${platformId}|${plain(owner)}|${account}`;
export const poolKey = ({ owner, security }: Pick<TaxPool, 'owner' | 'security'>) => `${plain(owner)}|${security}`;
const saysNothing = ({ opening, joinedTo, noCapital }: TaxPool) => !opening && !joinedTo && !noCapital?.length;

/** `TSE:XEQT` and `XEQT.TO` in Canadian dollars are both `XEQT CAD`. Without a symbol the name decides. */
export function securityKey({ symbol, name, currency }: { symbol?: string; name: string; currency: string }) {
  const given = symbol?.trim().toUpperCase().replace(/\.(TO|V|NE|CN)$/, '') ?? '';
  const own = (given && parseListing(given)?.symbol) || given;
  return `${own ? own.replace(/[-\s/]/g, '.') : name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} ${currency}`;
}

export class TradesFullError extends Error {
  constructor(reason: 'trades' | 'undo') {
    super(reason === 'trades'
      ? 'There is no room for these purchases and sales. Nothing was changed, and no older one was removed.'
      : `Saving this would remove the Undo of an update from the last ${SAFE_UNDO_DAYS} days. Nothing was changed. Try again in a few days, or load a file with fewer days.`);
    this.name = 'TradesFullError';
  }
}

const savedTrades = ({ trades = [], tradePeriods = [], taxPools = [] }: Saved) => savedSize(trades) + savedSize(tradePeriods) + savedSize(taxPools);
const youngPoints = (points: RestorePoint[] = [], now: number) => points.filter(({ at }) => now - at <= SAFE_UNDO_DAYS * 86_400_000);

/** Bytes left for trades: their own limit, or what the rest of the portfolio and the undo data of the last days leave. */
export function tradeRoom(portfolio: PortfolioDocument, now = Date.now()) {
  return Math.min(MAX_TRADE_BYTES - savedTrades(portfolio), MAX_SAVED_BYTES - savedSize({ ...portfolio, restorePoints: youngPoints(portfolio.restorePoints, now) }));
}

/** Refuses when the undo data of the last days had to go for this. */
export function keepYoungUndo(before: RestorePoint[] = [], after: RestorePoint[] = [], now = Date.now()) {
  const kept = new Set(after.map(({ undo }) => undo.updateId));
  if (youngPoints(before, now).some(({ undo }) => !kept.has(undo.updateId))) throw new TradesFullError('undo');
}

/** About how many more fit, once that is worth saying. */
export function describeTradeRoom(room: number, saved: Trade[], added: Trade[] = []): string {
  const left = room - savedSize(added);
  const all = [...saved, ...added];
  if (left >= LOW_ROOM_BYTES || all.length === 0) return '';
  const count = Math.max(0, Math.floor(left / (savedSize(all) / all.length)));
  return count === 0 ? 'There is no room for more purchases and sales.' : `Space is running low: about ${count} more ${count === 1 ? 'purchase or sale fits' : 'purchases and sales fit'}.`;
}

export const hasTradeChange = (change?: TradeChange) => Boolean(change && [change.add, change.replace, change.remove, change.periods, change.pools].some((list) => list?.length));

const count = (size: number, one: string, many = `${one}s`) => `${size} ${size === 1 ? one : many}`;

/** "12 purchases and 3 sales added" */
export function describeTrades({ add = [], replace = [], remove = [], pools = [], periods = [] }: TradeChange = {}): string {
  const bought = add.filter(isPurchase).length;
  const sold = add.filter(({ kind }) => kind === 'sell').length;
  const other = add.length - bought - sold;
  const parts = [bought > 0 && count(bought, 'purchase'), sold > 0 && count(sold, 'sale'), other > 0 && count(other, 'other change')].filter(Boolean);
  const text = [
    parts.length > 0 && `${parts.join(', ')} added`, replace.length > 0 && `${count(replace.length, 'trade')} updated`, remove.length > add.length && `${count(remove.length - add.length, 'trade')} removed`,
  ].filter(Boolean).join(', ');
  return text || (pools.length > 0 || periods.length > 0 ? 'average cost for tax updated' : '');
}

/** The lists after a change, without looking at the space. Also used to show what a change would do. */
export function changeTrades<T extends Saved>(portfolio: T, { add = [], replace = [], remove = [], periods = [], pools = [] }: TradeChange): { next: T; undo: TradeUndo; added: Trade[] } {
  const saved = portfolio.trades ?? [];
  const known = new Set(saved.flatMap(tradeIds));
  const added = add.filter(({ id }) => !known.has(id));
  const newer = new Map(replace.map((trade) => [trade.id, trade]));
  const removed = saved.filter(({ id }) => remove.includes(id));
  const replaced = saved.filter((trade) => newer.has(trade.id) && !removed.includes(trade));
  const trades = [...saved.filter((trade) => !removed.includes(trade)).map((trade) => newer.get(trade.id) ?? trade), ...added].sort(byDay);
  const accounts = [...new Set(periods.map(accountOf))];
  const ownPeriods = portfolio.tradePeriods ?? [];
  const keys = [...new Set(pools.map(poolKey))];
  const ownPools = portfolio.taxPools ?? [];
  const next: T = {
    ...portfolio,
    ...(trades.length || saved.length ? { trades } : {}),
    ...(periods.length ? { tradePeriods: mergePeriods([...ownPeriods, ...periods]) } : {}),
    ...(pools.length ? { taxPools: [...ownPools.filter((pool) => !keys.includes(poolKey(pool))), ...pools.filter((pool) => !saysNothing(pool))] } : {}),
  };
  return {
    next, added,
    undo: {
      ...(added.length ? { addedTrades: added.map(({ id }) => id) } : {}), ...(replaced.length ? { replacedTrades: replaced } : {}), ...(removed.length ? { removedTrades: removed } : {}),
      ...(accounts.length ? { tradePeriods: { accounts, before: ownPeriods.filter((period) => accounts.includes(accountOf(period))) } } : {}),
      ...(keys.length ? { taxPools: { keys, before: ownPools.filter((pool) => keys.includes(poolKey(pool))) } } : {}),
    },
  };
}

/** Works on what is saved now, so a trade another device has added meanwhile is not added again. */
export function applyTrades(portfolio: PortfolioDocument, change: TradeChange, now = Date.now()): { portfolio: PortfolioDocument; undo: TradeUndo; added: Trade[] } {
  const { next, undo, added } = changeTrades(portfolio, change);
  if (savedTrades(next) > savedTrades(portfolio) && tradeRoom(next, now) < 0) throw new TradesFullError('trades');
  return { portfolio: next, undo, added };
}

/** What an update touched, to tell whether a newer one builds on it. */
export const touchedBy = ({ addedTrades = [], replacedTrades = [], removedTrades = [], tradePeriods, taxPools }: TradeUndo) => [
  ...addedTrades, ...[...replacedTrades, ...removedTrades].map(({ id }) => id), ...(tradePeriods?.accounts ?? []).map((account) => `days|${account}`), ...(taxPools?.keys ?? []).map((key) => `pool|${key}`),
];

export function undoTrades(portfolio: Saved, { addedTrades = [], replacedTrades = [], removedTrades = [], tradePeriods, taxPools }: TradeUndo): Saved {
  const gone = new Set(addedTrades);
  const before = new Map(replacedTrades.map((trade) => [trade.id, trade]));
  const back = removedTrades.filter(({ id }) => !portfolio.trades?.some((trade) => trade.id === id));
  return {
    ...(gone.size || before.size || back.length ? { trades: [...(portfolio.trades ?? []).filter(({ id }) => !gone.has(id)).map((trade) => before.get(trade.id) ?? trade), ...back].sort(byDay) } : {}),
    ...(tradePeriods ? { tradePeriods: [...(portfolio.tradePeriods ?? []).filter((period) => !tradePeriods.accounts.includes(accountOf(period))), ...tradePeriods.before] } : {}),
    ...(taxPools ? { taxPools: [...(portfolio.taxPools ?? []).filter((pool) => !taxPools.keys.includes(poolKey(pool))), ...taxPools.before] } : {}),
  };
}

const KINDS: TradeKind[] = ['buy', 'sell', 'drip', 'capital', 'cost', 'split', 'move', 'event'];
const ACCOUNTS: AccountKind[] = ['TFSA', 'RRSP', 'FHSA', 'RESP', 'RDSP', 'RRIF', 'LIRA', 'NON_REGISTERED'];
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isAbove = (value: unknown): value is number => isNumber(value) && value > 0;
const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';

function readAnswer(value: unknown): TradeAnswer | undefined {
  const { is, amount, ratio, note, isDenied, seen: known } = (value ?? {}) as Record<string, unknown>;
  const seen = isAbove(known) ? { seen: known } : {};
  if (is === 'nothing') return { is };
  if (is === 'allowed' || is === 'denied') return { is, ...seen };
  if (is === 'tfsa' && isAbove(amount)) return { is, amount };
  if (is === 'fhsa' && isAbove(amount)) return { is, amount, ...(typeof isDenied === 'boolean' ? { isDenied } : {}) };
  if (is === 'split' && isAbove(ratio)) return { is, ratio };
  if (is === 'part' && isNumber(amount) && amount >= 0 && isText(note)) return { is, amount, note, ...seen };
  return undefined;
}

/** Out of a backup, where anything could be. What is not a trade is left out. */
export function readTrades(value: unknown): Trade[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): Trade[] => {
    const { id, security, name, isin, owner, account, kind, day, tradeDay, isTradeDay, units, currency, amount, fee, rate, rateDay, isRateTyped, ratio, note, answer, isChecked, otherIds } = (item ?? {}) as Partial<Trade>;
    if (!isText(id) || !isText(security) || !isText(name) || typeof owner !== 'string' || !KINDS.includes(kind!) || !isDay(day) || !['CAD', 'INR', 'USD'].includes(currency as string)) return [];
    if (['buy', 'sell', 'drip'].includes(kind!) && !(isAbove(units) && isNumber(amount) && amount >= 0)) return [];
    if (kind === 'capital' && !isAbove(amount) || kind === 'cost' && !isNumber(amount) || kind === 'split' && !isAbove(ratio)) return [];
    const said = readAnswer(answer);
    return [{
      id, security, name, ...(isText(isin) ? { isin } : {}), owner, ...(ACCOUNTS.includes(account!) ? { account } : {}), kind: kind!, day, ...(isDay(tradeDay) ? { tradeDay } : {}), ...(isTradeDay === true ? { isTradeDay } : {}),
      ...(isNumber(units) ? { units } : {}), currency: currency!, ...(isNumber(amount) ? { amount } : {}), ...(isNumber(fee) && fee !== 0 ? { fee } : {}),
      ...(isAbove(rate) ? { rate, ...(isDay(rateDay) ? { rateDay } : {}), ...(isRateTyped === true ? { isRateTyped } : {}) } : {}), ...(isAbove(ratio) ? { ratio } : {}), ...(isText(note) ? { note } : {}),
      ...(said ? { answer: said } : {}), ...(isChecked === true ? { isChecked } : {}), ...(Array.isArray(otherIds) && otherIds.length ? { otherIds: otherIds.filter(isText) } : {}),
    }];
  });
}

export function readTradePeriods(value: unknown): TradePeriod[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): TradePeriod[] => {
    const { platformId, owner, account, from, to, kind } = (item ?? {}) as Partial<TradePeriod>;
    return typeof platformId === 'string' && typeof owner === 'string' && typeof account === 'string' && isDay(from) && isDay(to) && from <= to ? [{ platformId, owner, account, from, to, ...(ACCOUNTS.includes(kind!) ? { kind } : {}) }] : [];
  });
}

export function readTaxPools(value: unknown): TaxPool[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): TaxPool[] => {
    const { owner, security, opening, joinedTo, noCapital } = (item ?? {}) as Partial<TaxPool>;
    if (typeof owner !== 'string' || !isText(security)) return [];
    const isOpening = isDay(opening?.day) && isNumber(opening?.units) && opening.units >= 0 && isNumber(opening.cost) && opening.cost >= 0;
    const pool: TaxPool = {
      owner, security, ...(isOpening ? { opening: { day: opening!.day, units: opening!.units, cost: opening!.cost } } : {}), ...(isText(joinedTo) && joinedTo !== security ? { joinedTo } : {}),
      ...(Array.isArray(noCapital) && noCapital.length ? { noCapital: noCapital.filter((year) => /^\d{4}$/.test(String(year))).map(String) } : {}),
    };
    return saysNothing(pool) ? [] : [pool];
  });
}

/** What a copy has and this portfolio has not. An answer that is here stays. */
export function missingTrades(saved: Saved, copy: { trades?: unknown; tradePeriods?: unknown; taxPools?: unknown }): TradeChange {
  const known = new Set((saved.trades ?? []).flatMap(tradeIds));
  const keys = new Set((saved.taxPools ?? []).map(poolKey));
  return {
    add: [...new Map(readTrades(copy.trades).filter((trade) => !tradeIds(trade).some((id) => known.has(id))).map((trade) => [trade.id, trade])).values()],
    periods: readTradePeriods(copy.tradePeriods), pools: readTaxPools(copy.taxPools).filter((pool) => !keys.has(poolKey(pool))),
  };
}

/** The Bank of Canada's daily rates start here. Older days are typed. */
export const FIRST_BANK_DAY = '2017-01-03';
/** A purchase in a registered account is only counted in units. */
export const needsRate = ({ currency, amount, rate, account }: Trade) => currency !== 'CAD' && amount !== undefined && !rate && (!account || account === 'NON_REGISTERED');

/**
 * The Bank of Canada's rate of each day. One request with the first and the last day, and nothing about the trades.
 * On a weekend or holiday the closest day before applies (CRA folio S5-F4-C1, 1.4). A day the bank may still publish waits.
 */
export async function findBankRates(trades: Trade[], fetchRates: (from: string, to: string) => Promise<Map<string, number>>): Promise<Trade[]> {
  const days = [...new Set(trades.filter((trade) => needsRate(trade) && trade.currency === 'USD' && trade.day >= FIRST_BANK_DAY).map(({ day }) => day))].sort();
  if (days.length === 0) return trades;
  const found = await fetchRates(addDays(days[0], -10), addDays(days[days.length - 1], 7));
  const last = [...found.keys()].sort().pop() ?? '';
  const rates = new Map(days.flatMap((day) => {
    if (!found.has(day) && last < day) return [];
    const at = Array.from({ length: 11 }, (_, ago) => addDays(day, -ago)).find((other) => found.has(other));
    return at ? [[day, { rate: found.get(at)!, ...(at === day ? {} : { rateDay: at }) }] as const] : [];
  }));
  return trades.map((trade) => (needsRate(trade) && trade.currency === 'USD' && rates.has(trade.day) ? { ...trade, ...rates.get(trade.day) } : trade));
}
