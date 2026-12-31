import type { Asset } from '../store/db';
import { addDays } from './dividends';
import { isCash, same } from './holdingsUpdate';
import { getPlatform } from './platforms';
import { readAccountKind } from './statements/types';
import type { AccountKind } from './statements/types';
import { agreedOn, isPurchase, isTypedTrade, needsRate, poolKey, securityKey } from './trades';
import type { TaxPool, Trade, TradePeriod } from './trades';

/**
 * Average cost in Canadian dollars, by the Canada Revenue Agency's rules for identical properties. It only calculates:
 * nothing here is saved, and nothing changes the cost Nexus shows elsewhere. Amounts keep full precision inside;
 * what is shown is in whole cents, taken so that the lines add up. docs/average-cost.md names the source of each rule.
 */

/** The one thing that settles a reason. */
export type Fix =
  | { do: 'file'; platformId?: string } | { do: 'opening' } | { do: 'rates' } | { do: 'rate'; trade: Trade } | { do: 'account'; trade: Trade }
  | { do: 'answer'; trade: Trade } | { do: 'day'; trade: Trade } | { do: 'check'; trade: Trade } | { do: 'capital'; year: string }
  | { do: 'nothing-then'; periods: TradePeriod[] } | { do: 'holding' } | { do: 'wait'; until: string };
export interface Reason { text: string; fix: Fix }

/** `check`: a number is shown, with what is still open. `open`: no number, or only the one before a rule. */
export type State = 'done' | 'check' | 'open';

/** One line of the working. Money is in cents. */
export interface Step {
  key: string;
  day: string;
  what: string;
  trade?: Trade;
  units?: number;
  /** Change of the total cost, and the totals after it. Null once the numbers stop. */
  change: number | null;
  unitsAfter: number | null;
  costAfter: number | null;
  average: number | null;
  detail?: string;
}

/** A sale, or a return of capital above the cost. Money is in cents. */
export interface Gain {
  key: string;
  kind: 'sale' | 'capital';
  trade: Trade;
  person: string;
  security: string;
  name: string;
  day: string;
  year: string;
  units: number;
  /** Null when it cannot be worked out. */
  money: { proceeds: number; fees: number; cost: number; /** Before a loss is denied. */ before: number; /** The part of a loss that is not allowed. */ denied: number; gain: number } | null;
  state: State;
  reasons: Reason[];
  /** Purchases of somebody else, or in a registered account, within the 30 days. An answer is about these. */
  elsewhere?: number;
}

export interface Pool {
  key: string;
  person: string;
  owner: string;
  security: string;
  name: string;
  /** Other symbols that count here. */
  joined: string[];
  isFund: boolean;
  units: number;
  held: number;
  /** For one unit, in dollars. Null when it is not known. */
  average: number | null;
  /** In cents. */
  cost: number | null;
  opening?: TaxPool['opening'];
  state: State;
  reasons: Reason[];
  steps: Step[];
  gains: Gain[];
  /** The last day the files list. */
  until?: string;
  assetIds: string[];
}

export interface Input {
  trades: Trade[];
  periods: TradePeriod[];
  pools: TaxPool[];
  assets: Asset[];
  /** The one name of whoever a label belongs to. */
  personOf: (owner: string) => string;
  today: string;
}

const WINDOW = 30;
const EPS = 1e-6;
const cents = (value: number) => Math.sign(value) * Math.round(Math.abs(value) * 100 + 1e-7);
const units = (value: number) => value.toLocaleString('en-CA', { maximumFractionDigits: 6 });
const dollars = (value: number, digits = 2) => `${value < 0 ? '−' : ''}$${Math.abs(value).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: digits })}`;
export const nameDate = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-CA', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const KIND_NAMES: Partial<Record<AccountKind, string>> = { NON_REGISTERED: 'non-registered account' };
export const nameAccount = (kind?: AccountKind) => (kind ? KIND_NAMES[kind] ?? kind : 'account that is not named');
const FUND = /\b(etfs?|funds?|trusts?|reits?|index|mutual)\b/i;

/** The account it says itself; without one, what an update goes by. */
export const accountOfAsset = (asset: Asset) => readAccountKind(asset.accountType ?? '') ?? readAccountKind(`${asset.assetClass} ${asset.holdingPlatform ?? ''} ${asset.name}`);
/** Listed or a fund, held through a Canadian account. */
export const canHaveCost = (asset: Asset) => asset.country === 'Canada' && asset.currency !== 'INR' && !isCash(asset) && asset.connectedProvider !== 'splitwise' && !asset.sourceManaged && Boolean(asset.ticker?.trim() || FUND.test(`${asset.name} ${asset.assetClass}`));
export const securityOfAsset = (asset: Asset) => securityKey({ symbol: asset.ticker, name: asset.name, currency: asset.currency });

const RANK: Record<string, number> = { split: 0, buy: 1, drip: 1, cost: 1, move: 1, event: 1, capital: 2, sell: 3 };
const rankOf = (trade: Trade) => (trade.answer?.is === 'split' ? 0 : trade.answer?.is === 'tfsa' || trade.answer?.is === 'fhsa' ? 3 : RANK[trade.kind]);
const inOrder = (left: Trade, right: Trade) => left.day.localeCompare(right.day) || rankOf(left) - rankOf(right) || left.id.localeCompare(right.id);
const ratioOf = (trade: Trade) => (trade.kind === 'split' ? trade.ratio! : trade.answer?.is === 'split' ? trade.answer.ratio : 1);
const isQuestion = ({ kind }: Trade) => kind === 'move' || kind === 'event';
/** Units that leave: a sale, or a move that counts as one. */
const isSale = (trade: Trade) => trade.kind === 'sell' || (isQuestion(trade) && (trade.answer?.is === 'tfsa' || trade.answer?.is === 'fhsa'));
const unitsOf = (trade: Trade) => Math.abs(trade.units ?? 0);

/** Follows "this is the same security" to the one where the trades count. */
function resolver(pools: TaxPool[], personOf: Input['personOf']) {
  const joins = new Map(pools.flatMap((pool) => (pool.joinedTo ? [[`${personOf(pool.owner)}|${pool.security}`, pool.joinedTo] as const] : [])));
  return (person: string, security: string) => {
    let at = security;
    for (const seen = new Set<string>(); joins.has(`${person}|${at}`) && !seen.has(at);) { seen.add(at); at = joins.get(`${person}|${at}`)!; }
    return at;
  };
}

export interface Suggestion { person: string; owner: string; from: string; to: string; name: string }

export interface Result {
  pools: Pool[];
  gains: Gain[];
  /** Two symbols that may be one security. */
  suggestions: Suggestion[];
  /** Holdings that do not say which kind of account they are in. */
  unnamed: Asset[];
}

export function workOut(input: Input): Result {
  const { trades, periods, assets, personOf } = input;
  const resolve = resolver(input.pools, personOf);
  const groups = new Map<string, { person: string; owner: string; security: string; trades: Trade[]; assets: Asset[] }>();
  const groupOf = (owner: string, security: string) => {
    const person = personOf(owner);
    const at = resolve(person, security);
    const key = `${person}|${at}`;
    if (!groups.has(key)) groups.set(key, { person, owner, security: at, trades: [], assets: [] });
    return groups.get(key)!;
  };
  for (const trade of trades) if (trade.currency !== 'INR' && (!trade.account || trade.account === 'NON_REGISTERED')) groupOf(trade.owner, trade.security).trades.push(trade);
  for (const pool of input.pools) if (pool.opening && !pool.joinedTo) groupOf(pool.owner, pool.security);
  // Files say which kind of account they are of. With one kind at a place, a holding there that does not say is in it. If that is wrong, the units do not fit and there is no number.
  const kindsAt = new Map<string, Set<AccountKind>>();
  for (const { platformId, owner, kind } of periods) if (kind) kindsAt.set(`${platformId}|${personOf(owner)}`, (kindsAt.get(`${platformId}|${personOf(owner)}`) ?? new Set<AccountKind>()).add(kind));
  const listed = assets.filter(canHaveCost).map((asset) => {
    const kinds = accountOfAsset(asset) ? undefined : kindsAt.get(`${getPlatform(asset.holdingPlatform ?? '').id}|${personOf(asset.owner)}`);
    return kinds?.size === 1 ? { ...asset, accountType: [...kinds][0] === 'NON_REGISTERED' ? 'Non-registered' : [...kinds][0] } : asset;
  });
  for (const asset of listed) if (accountOfAsset(asset) === 'NON_REGISTERED') groupOf(asset.owner, securityOfAsset(asset)).assets.push(asset);

  const pools = [...groups.values()].map((group) => {
    const settings = input.pools.filter((pool) => personOf(pool.owner) === group.person && resolve(group.person, pool.security) === group.security);
    return workOutPool(group, settings, { ...input, periods, assets: listed }, resolve);
  }).sort((left, right) => left.name.localeCompare(right.name) || left.person.localeCompare(right.person));

  const suggestions: Suggestion[] = [];
  for (const [index, left] of pools.entries()) {
    for (const right of pools.slice(index + 1)) {
      if (left.person !== right.person) continue;
      const isins = [left, right].map((pool) => new Set(groups.get(pool.key)!.trades.flatMap(({ isin }) => isin ?? [])));
      const symbols = [left, right].map(({ security }) => security.split(' ').slice(0, -1).join(' ').replace(/#.*/, ''));
      if (![...isins[0]].some((isin) => isins[1].has(isin)) && symbols[0] !== symbols[1]) continue;
      // The one with more behind it keeps its name.
      const [to, from] = left.steps.length >= right.steps.length ? [left, right] : [right, left];
      suggestions.push({ person: left.person, owner: from.owner, from: from.security, to: to.security, name: to.name });
    }
  }
  return {
    pools, suggestions, unnamed: listed.filter((asset) => accountOfAsset(asset) === null),
    gains: pools.flatMap(({ gains }) => gains).sort((left, right) => left.day.localeCompare(right.day) || left.key.localeCompare(right.key)),
  };
}

function workOutPool(group: { person: string; owner: string; security: string; trades: Trade[]; assets: Asset[] }, settings: TaxPool[], { trades: everything, periods, assets, personOf, today }: Input, resolve: ReturnType<typeof resolver>): Pool {
  const { person, security } = group;
  const opening = settings.find((pool) => pool.opening && pool.security === security)?.opening ?? settings.find((pool) => pool.opening)?.opening;
  const all = [...group.trades].sort(inOrder);
  const events = all.filter(({ day }) => !opening || day > opening.day);
  const named = all.find(({ name }) => name.toUpperCase() !== security.split(' ')[0]) ?? all[0];
  const name = group.assets[0]?.name ?? named?.name ?? security;
  const isFund = FUND.test(`${name} ${named?.name ?? ''} ${group.assets.map(({ assetClass }) => assetClass).join(' ')}`);
  const keys = new Set([security, ...all.map((trade) => trade.security), ...settings.map((pool) => pool.security)]);
  const isins = new Set(all.flatMap(({ isin }) => isin ?? []));
  const isThis = (trade: Trade) => keys.has(trade.security) || resolve(personOf(trade.owner), trade.security) === security || Boolean(trade.isin && isins.has(trade.isin));

  // Units first: they do not depend on any price.
  const running: number[] = [];
  let at = opening?.units ?? 0;
  for (const trade of events) {
    if (isPurchase(trade)) at += unitsOf(trade);
    else if (isSale(trade)) at -= unitsOf(trade);
    else at *= ratioOf(trade);
    if (Math.abs(at) < EPS) at = 0;
    running.push(at);
  }
  const held = group.assets.reduce((sum, { quantity }) => sum + quantity, 0);
  const unitsOn = (day: string) => { let now = opening?.units ?? 0; events.forEach((trade, index) => { if (trade.day <= day) now = running[index]; }); return now; };
  /** Units of `to` for one of `from`, across the splits in between. */
  const grown = (from: string, to: string) => events.reduce((ratio, trade) => (trade.day > from && trade.day <= to ? ratio * ratioOf(trade) : ratio), 1);

  // From this day on there are no numbers, for these reasons.
  const breaks: Array<{ day: string; reason: Reason; hidesUnits?: boolean }> = [];
  for (const trade of events) {
    if (!trade.account) breaks.push({ day: trade.day, hidesUnits: true, reason: { text: `The trade of ${nameDate(trade.day)} is in an account whose kind is not known.`, fix: { do: 'account', trade } } });
    else if (isQuestion(trade) && !trade.answer) breaks.push({ day: trade.day, hidesUnits: true, reason: { text: `${trade.kind === 'move' ? `${units(unitsOf(trade))} units were moved ${(trade.units ?? 0) < 0 ? 'out' : 'in'}` : `Something happened that Nexus cannot work out (${trade.note ?? 'not named'})`} on ${nameDate(trade.day)}.`, fix: { do: 'answer', trade } } });
    else if (needsRate(trade)) breaks.push({ day: trade.day, reason: { text: `There is no exchange rate for ${nameDate(trade.day)}.`, fix: trade.currency === 'USD' && trade.day >= '2017-01-03' ? { do: 'rates' } : { do: 'rate', trade } } });
  }
  const short = events.findIndex((_, index) => running[index] < -EPS);
  if (short >= 0) breaks.push({ day: events[short].day, hidesUnits: true, reason: { text: `More units were sold on ${nameDate(events[short].day)} than Nexus knows of.`, fix: opening ? { do: 'file' } : { do: 'opening' } } });
  // Days inside an account's files that no file lists.
  const accounts = new Map<string, { platformId: string; first: string; list: TradePeriod[] }>();
  for (const trade of all) {
    if (isTypedTrade(trade)) continue;
    const [platformId, account] = trade.id.split(':');
    const key = `${platformId}:${account}`;
    const first = opening && trade.day <= opening.day ? addDays(opening.day, 1) : trade.day;
    const known = accounts.get(key);
    if (!known) accounts.set(key, { platformId, first, list: periods.filter((period) => period.platformId === platformId && period.account === account && personOf(period.owner) === person).sort((left, right) => left.from.localeCompare(right.from)) });
    else if (first < known.first) known.first = first;
  }
  let until: string | undefined;
  for (const { platformId, first, list } of accounts.values()) {
    const start = opening ? addDays(opening.day, 1) : first;
    let end = addDays(start, -1);
    for (const period of list) {
      if (period.to <= end) continue;
      if (period.from > addDays(end, 1) && end >= addDays(start, -1)) {
        const [from, to] = [addDays(end, 1), addDays(period.from, -1)];
        breaks.push({ day: from, reason: { text: `No file from ${getPlatform(platformId).name} lists ${nameDate(from)} to ${nameDate(to)}.`, fix: { do: 'nothing-then', periods: [{ ...period, from, to }] } } });
      }
      end = period.to;
    }
    if (!until || end < until) until = end;
  }
  const isKnown = events.length > 0 || Boolean(opening);
  const hasOddUnits = !breaks.some(({ hidesUnits }) => hidesUnits) && !same(at, held);
  if (!isKnown) breaks.push({ day: '', reason: { text: 'Nexus has no purchases of this one.', fix: { do: 'opening' } } });
  else if (hasOddUnits) breaks.push({ day: '', reason: { text: `The purchases and sales come to ${units(at)} units, but Nexus shows ${units(held)} in non-registered accounts.`, fix: held > at && !opening ? { do: 'opening' } : accounts.size > 0 ? { do: 'file', platformId: [...accounts.values()][0].platformId } : { do: 'holding' } } });
  const breakDay = breaks.map(({ day }) => day).sort()[0];
  const isBroken = (day: string) => breakDay !== undefined && day >= breakDay;

  // The years a fund's slip can lower the cost.
  const noCapital = new Set(settings.flatMap((pool) => pool.noCapital ?? []));
  const thisYear = today.slice(0, 4);
  const openYears: string[] = [];
  if (isFund && isKnown) {
    for (let year = Number((opening ? addDays(opening.day, 1) : events[0].day).slice(0, 4)); year <= Number(thisYear); year += 1) {
      const text = String(year);
      const isHeld = unitsOn(`${year - 1}-12-31`) > EPS || events.some((trade) => trade.day.startsWith(text) && isPurchase(trade));
      if (isHeld && !noCapital.has(text) && !events.some((trade) => trade.kind === 'capital' && trade.day.startsWith(text))) openYears.push(text);
    }
  }
  const capitalReason = (year: string): Reason => ({ text: `Return of capital for ${year} (box 42 of the T3 slip) is not entered${year === thisYear ? '. That slip comes early next year' : ''}.`, fix: { do: 'capital', year } });

  // Then the money.
  let cost = opening?.cost ?? 0;
  let count = opening?.units ?? 0;
  let isCostKnown = !isBroken('');
  const steps: Step[] = [];
  const gains: Gain[] = [];
  const pending = new Map<string, Array<{ amount: number; units: number; sale: Gain }>>();
  const used = new Map<string, number>();
  const addStep = (step: Omit<Step, 'change' | 'unitsAfter' | 'costAfter' | 'average'>, before: number) => {
    const change = cents(cost) - cents(before);
    steps.push({ ...step, ...(isCostKnown ? { change, unitsAfter: count, costAfter: cents(cost), average: count > EPS ? cost / count : null } : { change: null, unitsAfter: null, costAfter: null, average: null }) });
    return change;
  };
  const addDenied = (day: string, { amount, units: size, sale }: { amount: number; units: number; sale: Gain }) => {
    const before = cost;
    cost += amount;
    const added = addStep({ key: `${sale.key}-denied-${steps.length}`, day, what: 'Loss that is not allowed, added to the cost', detail: `From the sale of ${nameDate(sale.day)}: loss per unit × ${units(size)} units bought again = ${dollars(amount)}` }, before);
    // Taken from the lines, so that the sale and the working agree to the cent.
    sale.money!.denied += added;
    sale.money!.gain += added;
  };
  if (opening) {
    addStep({ key: 'opening', day: opening.day, what: 'Opening balance you entered', units: opening.units }, cost);
    if (isCostKnown) steps[0].change = cents(cost);
  }

  events.forEach((trade, index) => {
    if (isCostKnown && isBroken(trade.day)) isCostKnown = false;
    const before = cost;
    const rate = trade.currency === 'CAD' ? 1 : trade.rate ?? NaN;
    const step = { key: trade.id, day: trade.day, trade };
    const size = unitsOf(trade);
    if (isPurchase(trade)) {
      cost += ((trade.amount ?? 0) + (trade.fee ?? 0)) * rate;
      count += size;
      addStep({ ...step, what: trade.kind === 'drip' ? 'Bought with a dividend' : 'Bought', units: size, detail: describeMoney(trade, '+') }, before);
      for (const denied of pending.get(trade.id) ?? []) {
        if (isCostKnown) addDenied(trade.day, denied);
        else {
          // The working stops before this purchase. The loss is denied all the same.
          denied.sale.money!.denied += cents(denied.amount);
          denied.sale.money!.gain += cents(denied.amount);
        }
      }
    } else if (trade.kind === 'cost') {
      cost += trade.amount ?? 0;
      addStep({ ...step, what: 'Cost changed by hand', detail: trade.note }, before);
    } else if (trade.kind === 'capital') {
      const over = Math.max(0, (trade.amount ?? 0) - cost);
      cost = Math.max(0, cost - (trade.amount ?? 0));
      addStep({ ...step, what: 'Return of capital', detail: `${dollars(trade.amount ?? 0)} from the slip${over > 0.005 ? `. ${dollars(over)} is above the cost, so it is a gain and the cost is zero` : ''}` }, before);
      if (over > 0.005 && isCostKnown) {
        const amount = cents(over);
        gains.push(finish({ kind: 'capital', trade, size: 0, money: { proceeds: amount, fees: 0, cost: 0, before: amount, denied: 0, gain: amount }, reasons: [] }));
      }
    } else if (isSale(trade)) {
      const isMove = trade.kind !== 'sell';
      const value = trade.answer && 'amount' in trade.answer && isMove ? trade.answer.amount : (trade.amount ?? 0) * rate;
      const fees = isMove ? 0 : (trade.fee ?? 0) * rate;
      const average = count > EPS ? cost / count : 0;
      const costOut = average * size;
      count = running[index];
      cost = count === 0 ? 0 : cost - costOut;
      const change = addStep({ ...step, what: isMove ? `Moved to a ${trade.answer!.is.toUpperCase()}, counted as sold` : 'Sold', units: -size, detail: isMove ? `Value that day ${dollars(value)}` : describeMoney(trade, '−') }, before);
      if (!isCostKnown) {
        gains.push(finish({ kind: 'sale', trade, size, money: null, reasons: [] }));
        return;
      }
      const [proceedsCents, feeCents] = [cents(value), cents(fees)];
      const result = proceedsCents - feeCents + change;
      const exact = value - fees - costOut;
      const sale = finish({ kind: 'sale', trade, size, money: { proceeds: proceedsCents, fees: feeCents, cost: -change, before: result, denied: 0, gain: result }, reasons: [] });
      gains.push(sale);
      if (exact < 0 && result < 0) settleLoss(sale, -exact, isMove);
    } else if (ratioOf(trade) !== 1) {
      count = running[index];
      addStep({ ...step, what: ratioOf(trade) > 1 ? 'Split' : 'Consolidation', detail: `${units(ratioOf(trade))} new ${ratioOf(trade) === 1 ? 'unit' : 'units'} for each old one. The total cost stays the same` }, before);
    } else addStep({ ...step, what: trade.kind === 'move' ? `Moved ${(trade.units ?? 0) < 0 ? 'out' : 'in'}` : trade.note ?? 'Something else', units: trade.kind === 'move' ? trade.units : undefined, detail: trade.answer ? 'You said that this changes nothing here' : undefined }, before);
  });

  function finish({ kind, trade, size, money, reasons }: Pick<Gain, 'kind' | 'trade' | 'money' | 'reasons'> & { size: number }): Gain {
    return { key: trade.id, kind, trade, person, security, name, day: trade.day, year: trade.day.slice(0, 4), units: size, money, state: 'done', reasons };
  }

  /** The superficial loss rule: the same thing bought within 30 days before or after, and still held at the end of them. */
  function settleLoss(sale: Gain, loss: number, isMove: boolean) {
    const { trade, day } = sale;
    if (isMove && trade.answer?.is === 'tfsa') {
      sale.money!.denied = -sale.money!.before;
      sale.money!.gain = 0;
      return;
    }
    const [from, to] = [addDays(day, -WINDOW), addDays(day, WINDOW)];
    const isIn = (other: Trade) => isPurchase(other) && other.id !== trade.id && other.day >= from && other.day <= to;
    const own = all.filter(isIn);
    const elsewhere = everything.filter((other) => isIn(other) && isThis(other) && !(personOf(other.owner) === person && (!other.account || other.account === 'NON_REGISTERED')));

    if (elsewhere.length > 0) sale.elsewhere = elsewhere.length;

    // In units as they were on the day of the sale.
    const left = own.map((buy) => {
      const ratio = buy.day <= day ? grown(buy.day, day) : 1 / grown(day, buy.day);
      return { buy, size: Math.max(0, unitsOf(buy) * ratio - (used.get(buy.id) ?? 0) * ratio), ratio };
    });
    const taken = own.reduce((sum, buy, index) => sum + (used.get(buy.id) ?? 0) * left[index].ratio, 0);
    const end = to < today ? to : today;
    const atEnd = Math.max(0, unitsOn(end) / grown(day, end) - taken);
    let open = Math.min(sale.units, left.reduce((sum, { size }) => sum + size, 0), atEnd);
    const perUnit = loss / sale.units;
    let deniedHere = 0;
    for (const { buy, size, ratio } of left) {
      const part = Math.min(open, size);
      if (part <= EPS) continue;
      open -= part;
      used.set(buy.id, (used.get(buy.id) ?? 0) + part / ratio);
      deniedHere += part * perUnit;
      const denied = { amount: part * perUnit, units: part, sale };
      if (buy.day <= day) addDenied(day, denied);
      else pending.set(buy.id, [...(pending.get(buy.id) ?? []), denied]);
    }
    const soldAgain = events.some((other) => other.id !== trade.id && isSale(other) && other.day >= from && other.day <= to);
    if (deniedHere > 0.005 && soldAgain && !trade.isChecked) sale.reasons.push({ text: 'There is another sale within the same 30 days. The pages of the tax agency do not say which units then count as bought again. Nexus takes them in order of purchase.', fix: { do: 'check', trade } });

    const rest = loss - deniedHere;
    const given = trade.answer;
    // A purchase that turned up after the answer is a new question.
    const answer = given && (given.is === 'allowed' || given.is === 'denied' || given.is === 'part') && (given.seen ?? 0) < elsewhere.length ? undefined : given?.is === 'fhsa' ? (given.isDenied === undefined ? undefined : { is: given.isDenied ? 'denied' as const : 'allowed' as const }) : given;
    if (rest > 0.005 && answer && (answer.is === 'denied' || answer.is === 'part')) {
      const extra = Math.min(cents(rest), answer.is === 'part' ? cents(answer.amount) : Infinity);
      sale.money!.denied += extra;
      sale.money!.gain += extra;
    } else if (rest > 0.005 && !answer) {
      if (isMove) sale.reasons.push({ text: 'Units that go into an FHSA count as sold at their value. Nexus found no page that says whether the loss counts.', fix: { do: 'answer', trade } });
      else if (elsewhere.length > 0) {
        const bought = elsewhere.slice(0, 3).map((other) => `${personOf(other.owner)} bought ${units(unitsOf(other))} units on ${nameDate(other.day)} (${nameAccount(other.account)})`);
        sale.reasons.push({ text: `${bought.join('; ')}${elsewhere.length > 3 ? `; and ${elsewhere.length - 3} more` : ''}. This loss may be denied, wholly or partly.`, fix: { do: 'answer', trade } });
      } else {
        const unseen = assets.filter((asset) => keys.has(securityOfAsset(asset)) && !(personOf(asset.owner) === person && accountOfAsset(asset) === 'NON_REGISTERED')).filter((asset) => !periods.some((period) => period.platformId === getPlatform(asset.holdingPlatform ?? '').id
          && personOf(period.owner) === personOf(asset.owner) && period.kind === accountOfAsset(asset) && period.from <= from && period.to >= end));
        if (unseen.length > 0) sale.reasons.push({ text: `${unseen.map((asset) => `${personOf(asset.owner)} (${nameAccount(accountOfAsset(asset) ?? undefined)})`).filter((text, index, list) => list.indexOf(text) === index).join(' and ')} also ${unseen.length === 1 ? 'holds' : 'hold'} it, and no file lists what was bought there from ${nameDate(from)} to ${nameDate(to)}. A purchase then can deny this loss.`, fix: { do: 'answer', trade } });
      }
    }
    if (to > today) sale.reasons.push({ text: `This loss is not final until ${nameDate(to)}. Units bought until then can change it.`, fix: { do: 'wait', until: to } });
    else if (until && until < to) sale.reasons.push({ text: `Your files end on ${nameDate(until)}. Units bought until ${nameDate(to)} can change this loss.`, fix: { do: 'file', platformId: [...accounts.values()][0].platformId } });
    const start = [...accounts.values()].find(({ list }) => list.length > 0 && !list.some((period) => period.from <= from) && (opening ? opening.day >= from : false));
    if (start && !trade.isChecked) sale.reasons.push({ text: `No file lists the days from ${nameDate(from)}. Units bought then can change this loss.`, fix: { do: 'check', trade } });
  }

  for (const gain of gains) {
    const { trade } = gain;
    if (gain.money === null) gain.reasons.push(...breaks.filter(({ day }) => day <= gain.day).map(({ reason }) => reason));
    else {
      gain.reasons.push(...breaks.filter(({ hidesUnits }) => hidesUnits).slice(0, 1).map(({ reason }) => reason));
      gain.reasons.push(...openYears.filter((year) => year <= gain.year).map(capitalReason));
      if (trade.isTradeDay && !trade.isChecked && gain.day.slice(5) >= '12-25') gain.reasons.push({ text: `This is the trade date. The sale may have settled in ${Number(gain.year) + 1}, and then it belongs to that year.`, fix: { do: 'day', trade } });
      if (gain.kind === 'sale' && !trade.isChecked && events.some((other) => isPurchase(other) && other.day === gain.day)) gain.reasons.push({ text: 'Units were also bought on that day. The pages of the tax agency do not say which comes first. Nexus counts the purchase first.', fix: { do: 'check', trade } });
    }
    const mustAnswer = gain.money !== null && gain.money.before < 0 && gain.reasons.some(({ fix }) => fix.do === 'answer' && fix.trade.id === trade.id);
    gain.state = gain.money === null || mustAnswer ? 'open' : gain.reasons.length > 0 ? 'check' : 'done';
  }

  const isOpen = breaks.length > 0;
  const recent = gains.filter(({ money, reasons }) => money && reasons.some(({ fix }) => fix.do === 'wait')).flatMap(({ reasons }) => reasons.filter(({ fix }) => fix.do === 'wait'));
  const reasons = [...breaks.sort((left, right) => left.day.localeCompare(right.day)).map(({ reason }) => reason), ...openYears.map(capitalReason), ...(isOpen ? [] : recent)];
  return {
    key: `${person}|${security}`, person, owner: group.owner, security, name, joined: [...keys].filter((key) => key !== security), isFund, units: at, held,
    average: !isOpen && at > EPS ? cost / at : null, cost: isOpen ? null : cents(cost), ...(opening ? { opening } : {}), state: isOpen ? 'open' : reasons.length > 0 ? 'check' : 'done', reasons, steps, gains,
    ...(until && accounts.size > 0 ? { until } : {}), assetIds: group.assets.map(({ id }) => id),
  };
}

/** `$` is Canadian, as everywhere in Nexus. "US$1,200.00 + US$1.00 fee, × 1.3512, the Bank of Canada's rate of 3 Mar 2025" */
function describeMoney(trade: Trade, sign: '+' | '−') {
  const sum = (value: number) => `${trade.currency === 'CAD' ? '$' : trade.currency === 'USD' ? 'US$' : '₹'}${value.toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const fee = trade.fee ? ` ${trade.fee < 0 ? (sign === '+' ? '−' : '+') : sign} ${sum(Math.abs(trade.fee))} fee` : '';
  const rate = trade.currency === 'CAD' ? '' : trade.rate ? `, × ${trade.rate}, ${trade.isRateTyped ? 'a rate typed by hand' : `the Bank of Canada’s rate of ${nameDate(trade.rateDay ?? trade.day)}`}` : ', no exchange rate yet';
  const day = trade.isTradeDay ? '. Trade date; no settlement date known' : trade.tradeDay ? `. Settled that day, traded ${nameDate(agreedOn(trade))}` : '';
  return `${sum(trade.amount ?? 0)}${fee}${rate}${day}`;
}

export interface YearTotal {
  proceeds: number;
  fees: number;
  cost: number;
  denied: number;
  /** Of the sales that are worked out. */
  gain: number;
  workedOut: number;
  count: number;
  /** Only `done` is a total. */
  state: State;
}

/** The sums of the lines as they are shown. A loss that waits for an answer is not in them. */
export function addUpYear(gains: Gain[]): YearTotal {
  const total: YearTotal = { proceeds: 0, fees: 0, cost: 0, denied: 0, gain: 0, workedOut: 0, count: gains.length, state: 'done' };
  for (const { state, money } of gains) {
    if (state === 'open' || !money) { total.state = 'open'; continue; }
    if (state === 'check' && total.state === 'done') total.state = 'check';
    total.workedOut += 1;
    for (const field of ['proceeds', 'fees', 'cost', 'denied', 'gain'] as const) total[field] += money[field];
  }
  return total;
}

export interface YearChange { person: string; year: string; before: YearTotal; after: YearTotal; sales: Array<{ name: string; day: string; /** Null when it is not known. Missing when there was no such sale. */ before?: number | null; after?: number | null }> }

/** What a change does to the gains of each year, and to the average costs. Shown before it is saved. */
export function compareResults(before: Result, after: Result): { years: YearChange[]; averages: Array<{ person: string; name: string; before: number | null; after: number | null }> } {
  const settled = ({ state, money }: Gain) => (state === 'open' || !money ? null : money.gain);
  const places = new Map([...before.gains, ...after.gains].map(({ person, year }) => [`${person}|${year}`, { person, year }]));
  const years = [...places.values()].map(({ person, year }): YearChange => {
    const [old, now] = [before, after].map(({ gains }) => gains.filter((gain) => gain.person === person && gain.year === year));
    const keys = [...new Set([...old, ...now].map(({ key }) => key))];
    const sales = keys.flatMap((key) => {
      const [left, right] = [old.find((gain) => gain.key === key), now.find((gain) => gain.key === key)];
      const [was, is] = [left, right].map((gain) => (gain ? settled(gain) : undefined));
      return was === is ? [] : [{ name: (right ?? left)!.name, day: (right ?? left)!.day, before: was, after: is }];
    });
    return { person, year, before: addUpYear(old), after: addUpYear(now), sales };
  }).filter(({ before: old, after: now, sales }) => sales.length > 0 || old.state !== now.state).sort((left, right) => left.year.localeCompare(right.year) || left.person.localeCompare(right.person));
  const averages = [...new Set([...before.pools, ...after.pools].map(({ key }) => key))].flatMap((key) => {
    const [old, now] = [before, after].map(({ pools }) => pools.find((pool) => pool.key === key));
    const [was, is] = [old?.average ?? null, now?.average ?? null];
    return was === is || (was !== null && is !== null && Math.abs(was - is) < 0.00005) ? [] : [{ person: (now ?? old)!.person, name: (now ?? old)!.name, before: was, after: is }];
  });
  return { years, averages };
}

export { poolKey };
