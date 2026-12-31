import type { Asset } from '../store/db';
import { dayOf } from './dailyTotals';
import { netOf } from './dividends';
import type { Dividend } from './dividends';
import { isCash, same } from './holdingsUpdate';
import { convertAmount, getCurrentPrice, getCurrentTotal, isDebtAssetClass } from './portfolioMetrics';
import type { DisplayCurrency } from './portfolioMetrics';
import type { HoldingsUpdateRecord } from './sources';

/**
 * Splits the change of a total between two moments, for each person. Nothing is worked out for a time
 * before the first of them.
 *
 * With `w0`, `w1` for what somebody has in one currency then and now, and `r0`, `r1` for its exchange rate:
 *
 *   change   = w1 × r1 − w0 × r0
 *   exchange = w0 × (r1 − r0)
 *   money    = change in units × price now × r1, where somebody answered that new money went in
 *   paid     = dividends that came with the update that raised a balance
 *   unknown  = the same for every other change in units
 *   growth   = (w1 − w0 − all changes in units × price now) × r1
 *
 * So what price and rate did together is always in growth, and the parts add up to the change to the cent.
 */
type Three = [cad: number, usd: number, inr: number];
export const SPLIT_CURRENCIES: DisplayCurrency[] = ['CAD', 'USD', 'INR'];

/** Why a part is not known. */
export type Unknown =
  /** Units, a balance or a holding were changed by hand, and nobody was asked. */
  | 'edited'
  /** An update changed them, and the question was not asked or answered with “Not sure”. */
  | 'unanswered'
  /** The answer was “No, from money already there”. */
  | 'inside'
  /** A connection changed them. */
  | 'linked'
  /** There was no price then, or there is none now. */
  | 'noPrice'
  /** A holding is gone and nothing says what it was worth, so growth cannot be told apart either. */
  | 'left';

export interface OwnerParts { owner: string; money: Three; growth: Three; exchange: Three; paid?: Three; unknown: Partial<Record<Unknown, Three>> }

/** What happened from the end of `since` to the end of `until`. Counted in the month Nexus was opened in. */
export interface MonthParts {
  /** `2027-01`, or `2027` once it is two years old. */
  month: string;
  since: string;
  until: string;
  owners: OwnerParts[];
}

/** What one update did to one holding. Kept with the update until the next day is saved. */
export interface Move {
  id: string;
  units?: number;
  /** In the holding's currency. For a balance, and for a holding that is gone. */
  worth?: number;
  /** The part that was bought with its own dividends. That is growth. */
  reinvested?: number;
  /** The part of a balance that is dividends from the same update. */
  paid?: number;
}
type KnownMove = Move & { reason: 'money' | Unknown };

type Kind = 'held' | 'cash' | 'cost' | 'linked';
interface Group { owner: string; currency: Asset['currency']; kind: Kind; worth: number; units?: Record<string, number> }

/**
 * What was there when a day was last saved: units, and one amount for each person and currency. Never the
 * price of a holding, because a price from somebody's own sheet stays on their device.
 * Every field is always there: Firestore would keep an old one that is left out.
 */
export interface ChangeBase {
  day: string;
  at: number;
  rates: { CAD: number; INR: number };
  /** The last update that is in it, or ''. */
  update: string;
  /** Updates in it that were undone since. */
  undone: KnownMove[];
  groups: Group[];
}

const cents = (amount: number) => Math.round(amount * 100) / 100;
const keyOf = ({ owner, currency, kind }: Pick<Group, 'owner' | 'currency' | 'kind'>) => `${kind}|${currency}|${owner}`;
const isBalance = (asset: Asset) => isCash(asset) || isDebtAssetClass(asset.assetClass);

function kindOf(asset: Asset): Kind {
  if (asset.connectedProvider === 'splitwise') return 'linked';
  if (isBalance(asset)) return 'cash';
  return typeof asset.currentPrice === 'number' && Number.isFinite(asset.currentPrice) ? 'held' : 'cost';
}
const groupOf = (asset: Asset) => ({ owner: asset.owner.trim(), currency: asset.currency, kind: kindOf(asset) });

export function takeBase(assets: Asset[], rates: Record<string, number>, main: DisplayCurrency, updates: HoldingsUpdateRecord[] = [], now = Date.now()): ChangeBase {
  const groups = new Map<string, Group>();
  for (const asset of assets) {
    if (asset.hiddenFromDashboard) continue;
    const place = groupOf(asset);
    const group = groups.get(keyOf(place)) ?? { ...place, worth: 0, ...(place.kind === 'held' || place.kind === 'cost' ? { units: {} } : {}) };
    group.worth += getCurrentTotal(asset);
    if (group.units) group.units[asset.id] = asset.quantity;
    groups.set(keyOf(place), group);
  }
  return {
    day: dayOf(now, main), at: now, rates: { CAD: rates.CAD, INR: rates.INR }, update: updates[updates.length - 1]?.id ?? '', undone: [],
    groups: [...groups.values()].map((group) => ({ ...group, worth: cents(group.worth) })),
  };
}

/** What changed in units and balances, for an update or, with the steps turned around, for taking it back. */
export function movesOf(steps: Array<{ before: Asset | null; after: Asset | null }>, dividends: Dividend[] = [], isBack = false): Move[] {
  const inCash = new Map<string, number>();
  for (const each of dividends) if (!each.reinvested) inCash.set(each.currency, (inCash.get(each.currency) ?? 0) + netOf(each));
  return steps.flatMap(({ before, after }): Move[] => {
    const asset = after ?? before;
    if (!asset) return [];
    const worth = cents((after ? getCurrentTotal(after) : 0) - (before ? getCurrentTotal(before) : 0));
    if (isBalance(asset)) {
      const room = inCash.get(asset.currency) ?? 0;
      const paid = isDebtAssetClass(asset.assetClass) || worth < 0 !== isBack ? 0 : cents(Math.min(room, Math.abs(worth)));
      if (paid > 0) inCash.set(asset.currency, room - paid);
      return worth ? [{ id: asset.id, worth, ...(paid > 0 ? { paid: isBack ? -paid : paid } : {}) }] : [];
    }
    const units = (after?.quantity ?? 0) - (before?.quantity ?? 0);
    if (!after) return [{ id: asset.id, units, worth }];
    if (same(units, 0)) return [];
    const own = before ? cents(dividends.filter(({ holdingId, reinvested, currency }) => reinvested && holdingId === asset.id && (!asset.currency || currency === asset.currency)).reduce((sum, each) => sum + netOf(each), 0)) : 0;
    return [{ id: asset.id, units, ...(own > 0 ? { reinvested: own } : {}) }];
  });
}

const reasonOf = ({ newMoney }: Pick<HoldingsUpdateRecord, 'newMoney'>): KnownMove['reason'] => (newMoney === 'yes' ? 'money' : newMoney === 'no' ? 'inside' : 'unanswered');

const hasSeen = (base: ChangeBase, updates: HoldingsUpdateRecord[]) => {
  const last = updates.findIndex(({ id }) => id === base.update);
  // Only the newest updates are kept, and an older version of Nexus may have undone this one.
  return (update: HoldingsUpdateRecord, index: number) => (last >= 0 ? index <= last : base.update !== '' && update.at <= base.at);
};

const movesSince = (base: ChangeBase, updates: HoldingsUpdateRecord[]): KnownMove[] => {
  const isSeen = hasSeen(base, updates);
  return [...base.undone, ...updates.flatMap((update, index) => (isSeen(update, index) ? [] : (update.moved ?? []).map((move) => ({ ...move, reason: reasonOf(update) }))))];
};

/** After an update was undone. One that was counted already is counted back when the next day is saved. */
export function undoInBase(base: ChangeBase, updates: HoldingsUpdateRecord[], updateId: string, back: Move[]): ChangeBase {
  const index = updates.findIndex(({ id }) => id === updateId);
  if (index < 0 || !hasSeen(base, updates)(updates[index], index)) return base;
  return { ...base, update: base.update === updateId ? updates[index - 1]?.id ?? '' : base.update, undone: [...base.undone, ...back.map((move) => ({ ...move, reason: reasonOf(updates[index]) }))] };
}

/** More or fewer units for the same money. The price went the other way, so both belong to growth. */
function isSplit({ priceJump: jump }: Asset, before: number, after: number, base: ChangeBase) {
  if (!jump || !(before > 0) || !(after > 0) || same(before, after)) return false;
  return Math.abs((after / before) / (jump.from / jump.to) - 1) <= 0.08 && (same(jump.units, before) || (same(jump.units, after) && jump.at > base.at));
}

type Flow = { reason: 'money' | 'paid' | Unknown; amount: number };

/** The changes in units of one group, in its own currency. `isKnown` is false when what is left is not growth. */
function flowsOf(group: Pick<Group, 'owner' | 'currency' | 'kind'>, before: Group | undefined, after: Group | undefined, base: ChangeBase, assets: Map<string, Asset>, moves: Map<string, KnownMove[]>, unpriced: Set<string>): { flows: Flow[]; isKnown: boolean } {
  const flows: Flow[] = [];
  const add = (reason: Flow['reason'], amount: number) => { if (amount) flows.push({ reason, amount }); };
  if (group.kind === 'linked') return { flows, isKnown: true };
  const isHere = (id: string) => { const asset = assets.get(id); return Boolean(asset && !asset.hiddenFromDashboard && keyOf(groupOf(asset)) === keyOf(group)); };
  if (group.kind !== 'held') {
    for (const [id, list] of moves) if (isHere(id)) for (const { reason, worth = 0, units = 0, paid = 0 } of list) {
      add('paid', paid);
      add(reason, group.kind === 'cash' ? worth - paid : units * getCurrentPrice(assets.get(id)!));
    }
    return { flows, isKnown: true };
  }
  let isKnown = true;
  for (const id of new Set([...Object.keys(before?.units ?? {}), ...Object.keys(after?.units ?? {})])) {
    const [then, now] = [before?.units?.[id] ?? 0, after?.units?.[id] ?? 0];
    const asset = assets.get(id);
    const own = moves.get(id) ?? [];
    if (!asset) {
      // The last thing known of it is what the update that removed it says.
      const known = own.filter(({ worth }) => worth !== undefined);
      if (known.length && same(own.reduce((sum, { units = 0 }) => sum + units, 0), -then)) for (const { reason, worth, units = 0 } of own) add(reason, worth ?? units * (known[0].worth! / known[0].units!));
      else if (!same(then, 0)) isKnown = false;
      continue;
    }
    if (same(then, now)) continue;
    // Its price has another currency, or none any more: what it was worth before cannot be told.
    if (then && !now && (asset.currency !== group.currency || kindOf(asset) !== 'held')) { isKnown = false; continue; }
    if (isSplit(asset, then, now, base)) continue;
    const price = getCurrentPrice(asset);
    let left = now - then;
    // A holding that only went to another person or place in the list was not bought.
    if (isHere(id)) {
      for (const { reason, units = 0, reinvested = 0 } of own) {
        const amount = units * price;
        add(reason, amount - Math.sign(amount) * Math.min(reinvested, Math.abs(amount)));
        left -= units;
      }
    }
    if (!same(left, 0)) add(asset.sourceManaged ? 'linked' : unpriced.has(id) ? 'noPrice' : 'edited', left * price);
  }
  return { flows, isKnown };
}

const LEFT_OVER: Record<Exclude<Kind, 'held'>, Unknown> = { cash: 'edited', cost: 'noPrice', linked: 'linked' };

/** From `base` to now, for each person whose total changed. */
export function splitChange(base: ChangeBase, next: ChangeBase, assets: Asset[], updates: HoldingsUpdateRecord[] = []): OwnerParts[] {
  const [then, now] = [base, next].map(({ groups }) => new Map(groups.map((group) => [keyOf(group), group])));
  const byId = new Map(assets.map((asset) => [asset.id, asset]));
  const moves = new Map<string, KnownMove[]>();
  for (const move of movesSince(base, updates)) moves.set(move.id, [...(moves.get(move.id) ?? []), move]);
  const unpriced = new Set(base.groups.flatMap(({ kind, units }) => (kind === 'cost' ? Object.keys(units ?? {}) : [])));
  const owners = new Map<string, Array<{ part: 'money' | 'growth' | 'exchange' | 'paid' | Unknown; amounts: number[] }>>();
  const totals = new Map<string, number[]>();
  const [oldRates, newRates] = [base, next].map(({ rates }) => ({ USD: 1, ...rates }));

  for (const key of new Set([...then.keys(), ...now.keys()])) {
    const [before, after] = [then.get(key), now.get(key)];
    const group = (after ?? before)!;
    const [w0, w1] = [before?.worth ?? 0, after?.worth ?? 0];
    const list = owners.get(group.owner) ?? [];
    const total = totals.get(group.owner) ?? [0, 0, 0, 0, 0, 0];
    const { flows, isKnown } = flowsOf(group, before, after, base, byId, moves, unpriced);
    const rest = w1 - w0 - flows.reduce((sum, { amount }) => sum + amount, 0);
    const parts = [...flows, { reason: group.kind === 'held' ? (isKnown ? 'growth' as const : 'left' as const) : LEFT_OVER[group.kind], amount: rest }];
    for (const { reason, amount } of parts) list.push({ part: reason, amounts: SPLIT_CURRENCIES.map((to) => convertAmount(amount, group.currency, to, newRates)) });
    const [was, is, old] = [[w0, oldRates], [w1, newRates], [w0, newRates]].map(([worth, rates]) => SPLIT_CURRENCIES.map((to) => convertAmount(worth as number, group.currency, to, rates as Record<string, number>)));
    list.push({ part: 'exchange', amounts: old.map((value, index) => value - was[index]) });
    [...was, ...is].forEach((value, index) => { total[index] += value; });
    owners.set(group.owner, list);
    totals.set(group.owner, total);
  }

  return [...owners].flatMap(([owner, list]): OwnerParts[] => {
    const sums: Partial<Record<'money' | 'growth' | 'exchange' | 'paid' | Unknown, Three>> = {};
    for (const { part, amounts } of list) sums[part] = (sums[part] ?? [0, 0, 0]).map((sum, index) => sum + amounts[index]) as Three;
    for (const part of Object.keys(sums) as Array<keyof typeof sums>) sums[part] = sums[part]!.map(cents) as Three;
    // Rounding goes where it matters least: into the largest part.
    SPLIT_CURRENCIES.forEach((_, index) => {
      const total = totals.get(owner)!;
      const lists = Object.values(sums);
      const off = cents(cents(total[index + 3]) - cents(total[index]) - lists.reduce((sum, part) => sum + part[index], 0));
      if (off) { const largest = lists.reduce((best, part) => (Math.abs(part[index]) > Math.abs(best[index]) ? part : best)); largest[index] = cents(largest[index] + off); }
    });
    const { money = [0, 0, 0], growth = [0, 0, 0], exchange = [0, 0, 0], paid, ...others } = sums;
    const unknown = Object.fromEntries(Object.entries(others).filter(([, part]) => part.some(Boolean)));
    return [money, growth, exchange, paid ?? [], ...Object.values(unknown) as Three[]].some((part) => part.some(Boolean)) ? [{ owner, money, growth, exchange, ...(paid?.some(Boolean) ? { paid } : {}), unknown }] : [];
  });
}

const addThree = (left: Three, right: Three = [0, 0, 0]) => left.map((value, index) => cents(value + right[index])) as Three;

function addOwners(left: OwnerParts[], right: OwnerParts[]): OwnerParts[] {
  const owners = new Map(left.map((each) => [each.owner, each]));
  for (const each of right) {
    const before = owners.get(each.owner);
    const unknown = { ...before?.unknown };
    for (const [reason, part] of Object.entries(each.unknown) as Array<[Unknown, Three]>) unknown[reason] = addThree(part, unknown[reason]);
    owners.set(each.owner, before ? { owner: each.owner, money: addThree(before.money, each.money), growth: addThree(before.growth, each.growth), exchange: addThree(before.exchange, each.exchange), ...(before.paid || each.paid ? { paid: addThree(before.paid ?? [0, 0, 0], each.paid) } : {}), unknown } : each);
  }
  return [...owners.values()];
}

/** Whole months for the last two years, then whole years. */
const MONTHS_KEPT = 24;
const numberOf = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7));

/** Counts it in the month of `until`. A break in the days, after a copy was brought back, starts a new entry. */
export function addMonth(months: MonthParts[] = [], since: string, until: string, owners: OwnerParts[]): MonthParts[] {
  const month = until.slice(0, 7);
  const last = months[months.length - 1];
  const next = last?.month === month && last.until === since ? [...months.slice(0, -1), { ...last, until, owners: addOwners(last.owners, owners) }] : [...months, { month, since, until, owners }];
  return next.reduce<MonthParts[]>((list, entry) => {
    const old = entry.month.length === 7 && numberOf(month) - numberOf(entry.month) >= MONTHS_KEPT ? { ...entry, month: entry.month.slice(0, 4) } : entry;
    const before = list[list.length - 1];
    if (old.month.length === 4 && before?.month === old.month && before.until === old.since) return [...list.slice(0, -1), { ...before, until: old.until, owners: addOwners(before.owners, old.owners) }];
    return [...list, old];
  }, []);
}

/** What saving a day changes. The first time there is only something to compare with later. */
export function saveChange({ changeBase, changeMonths, holdingsUpdates }: { changeBase?: ChangeBase | null; changeMonths?: MonthParts[]; holdingsUpdates?: HoldingsUpdateRecord[] }, assets: Asset[], rates: Record<string, number>, main: DisplayCurrency, now = Date.now()) {
  const next = takeBase(assets, rates, main, holdingsUpdates, now);
  const base = readBase(changeBase);
  return {
    changeBase: next,
    ...(base ? { changeMonths: addMonth(changeMonths, base.day, next.day, splitChange(base, next, assets, holdingsUpdates)) } : {}),
    ...(holdingsUpdates?.some(({ moved }) => moved) ? { holdingsUpdates: holdingsUpdates.map(({ moved: _counted, ...update }) => update) } : {}),
  };
}

const isAmount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isDate = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
const isThree = (value: unknown): value is Three => Array.isArray(value) && value.length === 3 && value.every(isAmount);

/** What cannot be used is as good as none: it starts again from the next day. */
export function readBase(value: unknown): ChangeBase | null {
  const { day, at, rates, update, undone, groups } = (value ?? {}) as Partial<ChangeBase>;
  if (!isDate(day) || !isAmount(at) || !((rates?.CAD ?? 0) > 0) || !((rates?.INR ?? 0) > 0) || typeof update !== 'string' || !Array.isArray(undone) || !Array.isArray(groups)) return null;
  if (!groups.every((group) => typeof group?.owner === 'string' && ['CAD', 'USD', 'INR'].includes(group.currency) && ['held', 'cash', 'cost', 'linked'].includes(group.kind) && isAmount(group.worth) && Object.values(group.units ?? {}).every(isAmount))) return null;
  return { day, at, rates: { CAD: rates!.CAD, INR: rates!.INR }, update, undone, groups };
}

export function readMonths(value: unknown): MonthParts[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is MonthParts => {
    const { month, since, until, owners } = (entry ?? {}) as Partial<MonthParts>;
    return typeof month === 'string' && /^\d{4}(-\d{2})?$/.test(month) && isDate(since) && isDate(until) && since <= until && Array.isArray(owners)
      && owners.every((one) => typeof one?.owner === 'string' && [one.money, one.growth, one.exchange, ...(one.paid ? [one.paid] : []), ...Object.values(one.unknown ?? { missing: null })].every(isThree));
  });
}

/** From a copy. What was counted here stays, and the copy only adds what is before it. */
export function copiedChange(here: { changeBase?: ChangeBase | null; changeMonths?: MonthParts[] }, copy: { changeBase?: unknown; changeMonths?: unknown }): { months: MonthParts[]; base: ChangeBase | null } {
  const own = readBase(here.changeBase);
  const first = here.changeMonths?.[0]?.since ?? own?.day;
  const months = readMonths(copy.changeMonths).filter(({ until }) => !first || until <= first);
  return { months, base: own || here.changeMonths?.length ? null : readBase(copy.changeBase) };
}
