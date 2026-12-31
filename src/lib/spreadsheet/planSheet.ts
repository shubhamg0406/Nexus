import type { Asset } from '../../store/db';
import { isBareIndianSymbol, isIndianFundTicker, parseListing } from '../exchanges';
import { markEstimate } from '../holdingsUpdate';
import type { HoldingChange } from '../holdingsUpdate';
import { getPlatform } from '../platforms';
import { convertAmount, getCurrentTotal, isDebtAssetClass } from '../portfolioMetrics';
import { findPerson } from '../sources';
import type { Person } from '../sources';
import { normalizePlatform, readAccountKind } from '../statements/types';
import type { AccountKind } from '../statements/types';
import { isGenericName, isPlatformName } from './readHoldings';
import type { Lot } from './readHoldings';

/** Compares a whole spreadsheet with what Nexus holds. Nothing here saves anything. */
export interface SheetHolding {
  id: string;
  owner: string;
  personName: string;
  place: string;
  name: string;
  symbol: string;
  currency: Asset['currency'];
  purchases: number;
  status: 'added' | 'changed' | 'same';
  quantity: { sheet: number; nexus: number };
  value: { sheet: number; nexus: number };
  /** What will change besides quantity and value, in a few words. */
  detail: string;
  changes: HoldingChange[];
}

export interface OnlyInNexus { change: HoldingChange; personName: string; place: string; value: number; note: string }

/** The sheet's own total for one person, next to what Nexus shows before and after the import. */
export interface PersonTotal { person: string; currency: 'CAD' | 'INR'; sheet: number; before: number; after: number; note: string }

/** A connection that Nexus keeps up to date by itself. */
export interface Connection { provider: 'upstox' | 'splitwise'; owner: string }

export type MatchQuestion =
  | { id: string; kind: 'owner'; owner: string; count: number }
  | { id: string; kind: 'place'; personName: string; sheet: string; nexus: string; count: number; example: string };

export interface MatchAnswers {
  /** The Nexus label for an owner in the sheet, or `new`. */
  owners?: Record<string, string>;
  places?: Record<string, 'same' | 'different'>;
}

export interface SheetPlan {
  holdings: SheetHolding[];
  onlyInNexus: OnlyInNexus[];
  leftOut: Array<{ id: string; name: string; personName: string; reason: string }>;
  /** What the sheet adds up itself, row by row. `isLive`: a connection brings it in instead. */
  sheetValues: Array<{ person: string; amount: number; currency: Asset['currency']; isLive: boolean }>;
  questions: MatchQuestion[];
}

const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const near = (left: number, right: number, share = 1e-6) => Math.abs(left - right) <= share * Math.max(1, Math.abs(left), Math.abs(right));
const KIND_NAMES: Partial<Record<AccountKind, string>> = { NON_REGISTERED: 'non-registered' };

type Region = 'CA' | 'US' | 'IN' | 'other' | null;
const REGIONS: Record<string, Region> = {
  TSE: 'CA', CVE: 'CA', NEOE: 'CA', CNSX: 'CA', NSE: 'IN', BOM: 'IN',
  NASDAQ: 'US', NYSE: 'US', AMEX: 'US', NYSEARCA: 'US', NYSEAMERICAN: 'US', BATS: 'US',
};

interface Security { symbol: string; region: Region; name: string }

function toSecurity(ticker: string, name: string, country: string): Security {
  const code = ticker.trim().toUpperCase();
  const listing = code ? parseListing(code) : null;
  if (isIndianFundTicker(code)) return { symbol: code, region: 'IN', name: plain(name) };
  const region = listing ? REGIONS[listing.exchange] ?? 'other' : code && isBareIndianSymbol(code, country) ? 'IN' : null;
  return { symbol: (listing?.symbol ?? code).replace(/[-\s/]/g, '.'), region, name: plain(name) };
}

/** Never a guess from similar names: two funds can differ in one word. */
function isSame(left: Security, right: Security) {
  if (left.symbol && right.symbol) return left.symbol === right.symbol && (!left.region || !right.region || left.region === right.region);
  return left.name !== '' && left.name === right.name;
}

interface Group {
  id: string;
  owner: string;
  person: Person | null;
  personName: string;
  platformId: string;
  platform: string;
  kind: AccountKind | null;
  security: Security;
  lots: Lot[];
}

const placeOf = (platform: string, kind: AccountKind | null) => [platform || 'no platform', kind ? KIND_NAMES[kind] ?? kind : ''].filter(Boolean).join(', ');
const kindOf = (asset: Asset) => (asset.accountType as AccountKind | undefined) ?? readAccountKind([asset.assetClass, asset.holdingPlatform, asset.name].filter(Boolean).join(' '));
const platformOf = (asset: Asset) => getPlatform(asset.holdingPlatform ?? '');
/** Nexus keeps what is owed on a card as a positive number and subtracts it. The sheet writes it as negative. */
const signOf = (assetClass: string) => (isDebtAssetClass(assetClass) ? -1 : 1);
const valueOf = getCurrentTotal;
const lotValue = (lot: Lot) => (lot.price !== null ? lot.quantity * lot.price : lot.cost ?? 0);
const sum = <T,>(items: T[], amount: (item: T) => number) => items.reduce((total, item) => total + amount(item), 0);
/** What the sheet calls this holding, so a question answered once is not asked again. */
const sheetId = (group: Group) => `sheet:${normalizePlatform(group.platform)}|${group.kind ?? ''}|${group.security.symbol || group.security.name}`;

/** Cash without a name of its own is one balance for each account and currency. */
const isPlainCash = (asset: Asset) => !asset.ticker?.trim() && (asset.quantity === 1 || asset.currentPrice === 1) && isGenericName(asset.name, asset.holdingPlatform ?? '');
const plainCash = (currency: string): Security => ({ symbol: '', region: null, name: `cash ${currency.toLowerCase()}` });
const toOwnSecurity = (asset: Asset) => (isPlainCash(asset) ? plainCash(asset.currency) : toSecurity(asset.ticker ?? '', asset.name, asset.country));

/** "Wealthsimple TFSA" is Wealthsimple. */
const platformName = (text: string) => {
  const known = getPlatform(text);
  return known.id && known.name !== text.trim() && known.aliases.length > 0 && known.id !== normalizePlatform(text) ? known.name : text.trim();
};

function groupLots(lots: Lot[], people: Person[], answers: MatchAnswers): Group[] {
  const groups = new Map<string, Group[]>();
  for (const lot of lots) {
    const answer = answers.owners?.[lot.owner];
    const person = findPerson(people, answer && answer !== 'new' ? answer : lot.owner) ?? null;
    const platform = platformName(lot.platform);
    const isUnnamed = isPlatformName(lot.name, lot.platform) && Boolean(lot.ticker);
    const security = lot.isCash && isGenericName(lot.name, lot.platform) ? plainCash(lot.currency) : toSecurity(lot.ticker, isUnnamed ? '' : lot.name, lot.country);
    const owner = person?.label ?? (lot.owner || people[0]?.label || 'Me');
    const place = [plain(owner), getPlatform(platform).id, lot.accountType ?? ''].join('|');
    // One group for each holding, however its rows write the ticker: two would both claim the same rows in Nexus.
    const here = groups.get(place) ?? [];
    groups.set(place, here);
    const group = here.find((other) => isSame(other.security, security));
    if (group) group.lots.push(lot);
    else here.push({ id: `${place}|${security.symbol || security.name}|${security.region ?? ''}`, owner, person, personName: person?.name ?? owner, platformId: getPlatform(platform).id, platform, kind: lot.accountType, security, lots: [lot] });
  }
  return [...groups.values()].flat();
}

export function planSheet({ lots: all, assets, connected = [], connections = [], people, rates, answers = {}, now = Date.now() }: {
  lots: Lot[];
  /** Holdings as saved, without live connections. */
  assets: Asset[];
  /** Holdings that a live connection brings in. */
  connected?: Asset[];
  /** Connections that are on, even when they bring in nothing today. */
  connections?: Connection[];
  people: Person[];
  rates: Record<string, number> | null;
  answers?: MatchAnswers;
  now?: number;
}): SheetPlan {
  const plan: SheetPlan = { holdings: [], onlyInNexus: [], leftOut: [], sheetValues: [], questions: [] };
  const personOf = (owner: string) => findPerson(people, owner);
  const nameOf = (owner: string) => personOf(owner)?.name ?? owner;

  if (people.length > 0) {
    for (const owner of new Set(all.map((lot) => lot.owner))) {
      if (personOf(owner) || answers.owners?.[owner]) continue;
      plan.questions.push({ id: `owner:${owner}`, kind: 'owner', owner, count: all.filter((lot) => lot.owner === owner).length });
    }
  }

  const groups = groupLots(all.filter((lot) => !lot.leftOut), people, answers);
  const free = new Set(assets.filter((asset) => !asset.sourceManaged));
  const securities = new Map(assets.map((asset) => [asset, toOwnSecurity(asset)]));
  const isTheirs = (group: Group, asset: Asset) => (group.person ? findPerson([group.person], asset.owner) !== undefined : plain(asset.owner) === plain(group.owner));
  const matches = new Map<Group, Asset[]>(groups.map((group) => [group, []]));
  const take = (group: Group, fits: (asset: Asset) => boolean) => {
    for (const asset of [...free].filter((candidate) => isTheirs(group, candidate) && fits(candidate))) {
      matches.get(group)!.push(asset);
      free.delete(asset);
    }
  };
  const sameThing = (group: Group, asset: Asset) => isSame(group.security, securities.get(asset)!);

  // A connection already brings these in, so adding them again would count them twice.
  const isOwn = (group: Group, owner: string) => (group.person ? findPerson([group.person], owner) !== undefined : plain(owner) === plain(group.owner));
  const connectionOf = (group: Group) => {
    const provider = group.platformId === 'upstox' ? 'upstox' : group.platformId === 'splitwise' || group.lots.some((lot) => /\bsplitwise\b/i.test(lot.name)) ? 'splitwise' : null;
    return provider && [...connections, ...connected.map((asset) => ({ provider: asset.connectedProvider, owner: asset.owner }))].some((live) => live.provider === provider && isOwn(group, live.owner)) ? provider : null;
  };
  const isListed = (group: Group) => connected.some((asset) => asset.connectedProvider === 'upstox' && isOwn(group, asset.owner) && isSame(group.security, toOwnSecurity(asset)));
  const live = new Map<Group, string>();
  const open = groups.filter((group) => {
    const provider = connectionOf(group);
    if (!provider) return true;
    const reason = provider === 'splitwise' ? 'Your Splitwise connection already brings it in' : isListed(group) ? 'Your Upstox connection already brings it in' : 'Upstox is connected but does not list it';
    live.set(group, reason);
    plan.leftOut.push({ id: group.id, name: displayName(group, []), personName: group.personName, reason });
    return false;
  });
  for (const group of groups) for (const lot of group.lots) plan.sheetValues.push({ person: group.personName, ...lot.shown, isLive: live.has(group) });

  for (const group of open) take(group, (asset) => Boolean(asset.statementIds?.includes(sheetId(group))));
  for (const group of open) take(group, (asset) => platformOf(asset).id === group.platformId && kindOf(asset) === group.kind && sameThing(group, asset));
  // One side does not say which account, and only one holding in the sheet can be it.
  const hasRivals = (asset: Asset) => open.filter((other) => matches.get(other)!.length === 0 && isTheirs(other, asset) && sameThing(other, asset)).length > 1;
  for (const group of open) {
    if (matches.get(group)!.length > 0) continue;
    take(group, (asset) => {
      const platform = platformOf(asset).id;
      return sameThing(group, asset) && !hasRivals(asset) && (platform === group.platformId || !platform || !group.platformId)
        && (kindOf(asset) === group.kind || kindOf(asset) === null || group.kind === null);
    });
  }
  // The same holding of the same person somewhere else: asked once for each pair of places.
  const pairs = new Map<string, Extract<MatchQuestion, { kind: 'place' }>>();
  const byAnswer = new Set<Group>();
  for (const group of open) {
    if (matches.get(group)!.length > 0) continue;
    const places = new Map<string, Asset[]>();
    for (const asset of free) {
      if (!isTheirs(group, asset) || !sameThing(group, asset)) continue;
      const place = placeOf(asset.holdingPlatform?.trim() ?? '', kindOf(asset));
      places.set(place, [...(places.get(place) ?? []), asset]);
    }
    for (const [nexus, found] of places) {
      const sheet = placeOf(group.platform, group.kind);
      const id = `place:${plain(group.owner)}|${sheet}|${nexus}`;
      const answer = answers.places?.[id];
      if (answer === 'same' && matches.get(group)!.length === 0) {
        take(group, (asset) => found.includes(asset));
        byAnswer.add(group);
      } else if (!answer) {
        const pair = pairs.get(id);
        if (pair) pair.count += 1;
        else pairs.set(id, { id, kind: 'place', personName: group.personName, sheet, nexus, count: 1, example: symbolOf(group) || group.lots[0].name });
      }
    }
  }
  plan.questions.push(...[...pairs.values()].sort((left, right) => right.count - left.count));

  for (const group of open) {
    const found = matches.get(group)!;
    const { changes, extra } = compare(group, found, now, byAnswer.has(group));
    const visible = changes.filter((change) => change.kind !== 'matched');
    const currency = found[0]?.currency ?? group.lots[0].currency;
    const inCurrency = (lot: Lot) => { const value = lotValue(lot); return lot.currency === currency ? value : convertAmount(value, lot.currency, currency, rates); };
    plan.holdings.push({
      id: group.id, owner: group.owner, personName: group.personName, place: placeOf(group.platform, group.kind), name: displayName(group, found), symbol: symbolOf(group), currency,
      purchases: group.lots.length, status: found.length === 0 ? 'added' : visible.length > 0 ? 'changed' : 'same',
      quantity: { sheet: sum(group.lots, (lot) => lot.quantity), nexus: sum(found, (asset) => asset.quantity) },
      value: { sheet: sum(group.lots, inCurrency), nexus: sum(found, (asset) => convertAmount(valueOf(asset), asset.currency, currency, rates)) },
      detail: visible.map((change) => change.detail).filter((text, index, texts) => text && texts.indexOf(text) === index).join(', '), changes,
    });
    for (const asset of extra) plan.onlyInNexus.push(toOnlyInNexus(asset, nameOf(asset.owner), 'A purchase your sheet does not list'));
  }

  const out = groupLots(all.filter((lot) => lot.leftOut), people, answers);
  for (const group of out) plan.leftOut.push({ id: `out:${group.id}`, name: displayName(group, []), personName: group.personName, reason: group.lots[0].leftOut });
  for (const asset of free) {
    const reason = out.find((group) => isTheirs(group, asset) && platformOf(asset).id === group.platformId && sameThing(group, asset))?.lots[0].leftOut;
    // Already out of the totals here as well.
    if (reason && asset.hiddenFromDashboard) continue;
    const isDouble = [...live.keys()].some((group) => isTheirs(group, asset) && platformOf(asset).id === group.platformId && sameThing(group, asset));
    plan.onlyInNexus.push(toOnlyInNexus(asset, nameOf(asset.owner), isDouble ? 'A connection brings it in too, so it is counted twice' : reason ? `Your sheet: ${reason.charAt(0).toLowerCase()}${reason.slice(1)}` : ''));
  }

  plan.holdings.sort((left, right) => left.personName.localeCompare(right.personName) || right.value.sheet - left.value.sheet);
  return plan;
}

/** One total for each person in Canadian dollars, with rupees apart. The sheet's figures are its own. */
export function compareTotals({ plan, assets, connected = [], removed, people, rates }: {
  plan: SheetPlan; assets: Asset[]; connected?: Asset[]; removed: Set<string>; people: Person[]; rates: Record<string, number> | null;
}): PersonTotal[] {
  type Line = PersonTotal & { extra: number; extraCount: number; hidden: number; live: number };
  const lines = new Map<string, Line>();
  const lineFor = (person: string, from: Asset['currency']) => {
    const currency = from === 'INR' ? 'INR' : 'CAD';
    const id = `${person}|${currency}`;
    if (!lines.has(id)) lines.set(id, { person, currency, sheet: 0, before: 0, after: 0, note: '', extra: 0, extraCount: 0, hidden: 0, live: 0 });
    return lines.get(id)!;
  };
  const inLine = (line: Line, amount: number, from: Asset['currency']) => convertAmount(amount, from, line.currency, rates);
  const add = (asset: Asset, field: 'before' | 'after' | 'extra' | 'hidden' | 'live') => {
    const line = lineFor(findPerson(people, asset.owner)?.name ?? asset.owner, asset.currency);
    line[field] += inLine(line, valueOf(asset), asset.currency);
    return line;
  };

  for (const { person, amount, currency, isLive } of plan.sheetValues) {
    const line = lineFor(person, currency);
    line.sheet += inLine(line, amount, currency);
    if (isLive) line.live -= inLine(line, amount, currency);
  }
  const saved = new Map(assets.filter((asset) => !asset.sourceManaged).map((asset) => [asset.id, asset]));
  for (const asset of [...saved.values(), ...connected]) if (!asset.hiddenFromDashboard) add(asset, 'before');
  for (const { before, after } of listChanges(plan, removed)) {
    if (after) saved.set(after.id, after);
    else if (before) saved.delete(before.id);
  }
  const extra = new Set(plan.onlyInNexus.map(({ change }) => change.before!.id));
  for (const asset of saved.values()) {
    if (asset.hiddenFromDashboard) { if (!extra.has(asset.id)) add(asset, 'hidden'); continue; }
    add(asset, 'after');
    if (extra.has(asset.id)) add(asset, 'extra').extraCount += 1;
  }
  for (const asset of connected) if (!asset.hiddenFromDashboard) { add(asset, 'after'); add(asset, 'live'); }

  return [...lines.values()].sort((left, right) => left.person.localeCompare(right.person) || left.currency.localeCompare(right.currency)).map(({ extra: more, extraCount, hidden, live, ...line }) => {
    const difference = line.after - line.sheet;
    if (!Number.isFinite(difference)) return { ...line, note: 'An exchange rate is missing, so this cannot be compared yet.' };
    if (Math.abs(difference) < 1) return { ...line, note: 'Matches your sheet.' };
    const rest = difference - more + hidden - live;
    const money = (value: number) => `${value < 0 ? '−' : ''}${Math.abs(value).toLocaleString('en-CA', { style: 'currency', currency: line.currency, currencyDisplay: 'narrowSymbol', maximumFractionDigits: 0 })}`;
    const parts = [
      Math.abs(more) >= 1 && `${money(more)} from ${extraCount} ${extraCount === 1 ? 'holding' : 'holdings'} only in Nexus`,
      Math.abs(hidden) >= 1 && `${money(-hidden)} hidden from your totals in Nexus`,
      Math.abs(live) >= 1 && `${money(live)} from your connections`,
      Math.abs(rest) >= 1 && `${money(rest)} from different prices and exchange rates`,
    ].filter(Boolean).join(', ');
    // Prices move, but seldom this far between two copies.
    const isOdd = Math.abs(rest) > 0.1 * Math.max(Math.abs(line.sheet), 1);
    return { ...line, note: `Nexus is ${money(Math.abs(difference))} ${difference > 0 ? 'higher' : 'lower'}: ${parts}.${isOdd ? ' That is a lot, so check the rows below.' : ''}` };
  });
}

/** Most of a large sheet being new to a full portfolio is likelier a failed match than new holdings. */
export const mayHaveMissed = (plan: SheetPlan, assets: Asset[]) => plan.holdings.filter((holding) => holding.status === 'added').length >= 200 && assets.length >= 50;

const symbolOf = (group: Group) => (group.security.symbol.startsWith('MUTF_IN:') || group.security.symbol.startsWith('AMFI:') ? '' : group.security.symbol);

function displayName(group: Group, found: Asset[]) {
  const lot = group.lots[0];
  if (lot.isCash) return isGenericName(lot.name, lot.platform) ? found[0]?.name ?? (lot.currency === 'USD' ? 'Cash (USD)' : 'Cash') : lot.name;
  const written = group.lots.find((item) => !isPlatformName(item.name, item.platform))?.name;
  return written ?? found.find((asset) => !isPlatformName(asset.name, group.platform))?.name ?? (symbolOf(group) || group.lots[0].ticker || group.lots[0].name);
}

function toOnlyInNexus(asset: Asset, personName: string, note: string): OnlyInNexus {
  const place = placeOf(asset.holdingPlatform?.trim() ?? '', kindOf(asset));
  return {
    change: { id: `missing:${asset.id}`, kind: 'missing', accountLabel: place, name: asset.name, before: asset, after: null, costEstimated: false, selected: false },
    personName, place, value: valueOf(asset), note,
  };
}

type LotChange = HoldingChange & { detail?: string };

/** Pairs each purchase in the sheet with one in Nexus. What the user added in Nexus always stays. */
function compare(group: Group, found: Asset[], now: number, isAnswered: boolean): { changes: LotChange[]; extra: Asset[] } {
  const lots = [...group.lots];
  const rows = [...found];
  const pairs: Array<[Asset, Lot]> = [];
  const pairUp = (fits: (asset: Asset, lot: Lot) => boolean) => {
    for (const lot of [...lots]) {
      const asset = rows.find((candidate) => fits(candidate, lot));
      if (!asset) continue;
      pairs.push([asset, lot]);
      rows.splice(rows.indexOf(asset), 1);
      lots.splice(lots.indexOf(lot), 1);
    }
  };
  const sameDay = (asset: Asset, lot: Lot) => Boolean(asset.purchaseDate) && asset.purchaseDate === lot.purchaseDate;
  pairUp((asset, lot) => near(asset.quantity, lot.quantity) && sameDay(asset, lot));
  pairUp((asset, lot) => near(asset.quantity, lot.quantity) && (!asset.purchaseDate || !lot.purchaseDate));
  pairUp(sameDay);
  pairUp((asset, lot) => near(asset.quantity, lot.quantity));

  const changes: LotChange[] = [];
  if (lots.length > 0 && lots.length < rows.length) {
    // The sheet has joined purchases that Nexus keeps apart: the difference goes to the largest one.
    const difference = sum(lots, (lot) => lot.quantity) - sum(rows, (asset) => asset.quantity);
    const largest = rows.reduce((left, right) => (right.quantity > left.quantity ? right : left));
    const quantity = largest.quantity + difference;
    if (near(difference, 0)) return { changes: [...pairs.flatMap(([asset, lot]) => update(asset, lot, group, now, isAnswered)), ...changes], extra: [] };
    if (quantity > 0) {
      const costs = lots.every((lot) => lot.cost !== null) ? sum(lots, (lot) => costIn(largest, lot) ?? Number.NaN) - sum(rows.filter((asset) => asset !== largest), (asset) => asset.costBasis) : Number.NaN;
      const isKnown = Number.isFinite(costs) && costs >= 0;
      const isEstimate = Boolean(largest.costIsEstimate) && (!isKnown || rows.some((asset) => asset !== largest && asset.costIsEstimate));
      changes.push(toChange(largest, markEstimate({ ...largest, quantity, costBasis: isKnown ? costs : (largest.costBasis / (largest.quantity || 1)) * quantity, lastUpdated: now }, isEstimate), group, 'quantity', '', !isKnown));
      lots.length = 0;
      rows.length = 0;
    }
  }
  const bySize = (left: { quantity: number }, right: { quantity: number }) => right.quantity - left.quantity;
  lots.sort(bySize);
  rows.sort(bySize);
  while (lots.length > 0 && rows.length > 0) pairs.push([rows.shift()!, lots.shift()!]);

  changes.unshift(...pairs.flatMap(([asset, lot]) => update(asset, lot, group, now, isAnswered)));
  for (const lot of lots) {
    const after = toAsset(lot, group, found, now);
    changes.push({ id: `add:${lot.tab}:${lot.row}`, kind: 'added', accountLabel: placeOf(group.platform, group.kind), name: after.name, before: null, after, costEstimated: lot.cost === null, selected: true, detail: found.length > 0 ? 'purchases listed one by one' : '' });
  }
  return { changes, extra: rows };
}

const toChange = (before: Asset, after: Asset, group: Group, kind: HoldingChange['kind'], detail: string, costEstimated = false): LotChange =>
  ({ id: `change:${before.id}`, kind, accountLabel: placeOf(group.platform, group.kind), name: before.name, before, after, costEstimated, selected: true, detail });

/** The sheet's cost in the currency and sign Nexus keeps this holding in, or null when that needs a rate nobody saved. */
function costIn(asset: Asset, lot: Lot) {
  if (lot.cost === null) return null;
  const cost = lot.cost * signOf(asset.assetClass);
  if (lot.currency === asset.currency) return cost;
  return asset.originalCurrency === lot.currency && asset.exchangeRate ? cost * asset.exchangeRate : null;
}

function update(asset: Asset, lot: Lot, group: Group, now: number, isAnswered: boolean): LotChange[] {
  const isPriced = asset.autoUpdate && Boolean(asset.ticker?.trim());
  const sameCurrency = lot.currency === asset.currency;
  const value = lotValue(lot);
  // One amount can be kept as 1 × 5,000 or 5,000 × 1.
  const price = lot.price === null ? null : lot.price * signOf(asset.assetClass);
  const isSameAmount = !isPriced && !lot.ticker && sameCurrency && Math.abs(value - valueOf(asset)) < 0.01;
  const isMoved = !near(asset.quantity, lot.quantity) && !isSameAmount;
  const cost = costIn(asset, lot);
  const after: Asset = markEstimate(asset, Boolean(asset.costIsEstimate) && cost === null);
  const details: string[] = [];
  if (isMoved) after.quantity = lot.quantity;
  if (cost !== null && (asset.costIsEstimate || (!isSameAmount && !near(cost, asset.costBasis, 0.005)))) {
    after.costBasis = cost;
    details.push('cost');
  } else if (isMoved && cost === null) after.costBasis = (asset.costBasis / (asset.quantity || 1)) * lot.quantity;

  // A price somebody typed here after the sheet's own date is the newer one.
  const isNewer = lot.priceAsOf === null || (asset.priceAsOf ?? 0) <= lot.priceAsOf;
  const isRevalued = !isPriced && !isSameAmount && sameCurrency && price !== null && isNewer && !near(price, asset.currentPrice ?? Number.NaN, 1e-4);
  if (isRevalued || (isMoved && !isPriced && sameCurrency && price !== null)) Object.assign(after, { currentPrice: price!, previousClose: undefined, priceAsOf: lot.priceAsOf ?? undefined });
  // A balance is not an investment, so its change is not a gain or a loss.
  if (isRevalued && cost === null && (lot.isCash || isDebtAssetClass(asset.assetClass))) after.costBasis = price! * after.quantity;

  // Only what Nexus does not know yet is filled in.
  if (!asset.purchaseDate && lot.purchaseDate) { after.purchaseDate = lot.purchaseDate; details.push('purchase date'); }
  if (!asset.comments?.trim() && lot.notes) { after.comments = lot.notes; details.push('note'); }
  const isQuiet = !isMoved && !isRevalued && details.length === 0;
  if (isAnswered) after.statementIds = [...new Set([...(asset.statementIds ?? []), sheetId(group)])];
  else if (isQuiet) return [];
  if (!isQuiet) after.lastUpdated = now;
  return [toChange(asset, after, group, isQuiet ? 'matched' : isMoved ? 'quantity' : isRevalued ? 'price' : 'details', details.join(', '), isMoved && cost === null)];
}

function toAsset(lot: Lot, group: Group, siblings: Asset[], now: number): Asset {
  // Another purchase of the same thing is kept the same way, unless its cost would need a rate nobody saved.
  const sibling = siblings.find((asset) => asset.currency === lot.currency) ?? siblings.find((asset) => costIn(asset, lot) !== null);
  // Bare letters could be another security.
  const canPrice = Boolean(lot.ticker) && (isIndianFundTicker(lot.ticker) || parseListing(lot.ticker)?.supported === true);
  // Today's screens know an account by its class, so a registered account keeps its name there too.
  const assetClass = sibling?.assetClass ?? (lot.accountType && lot.accountType !== 'NON_REGISTERED' ? lot.accountType : lot.assetClass || (lot.isCash ? 'Cash' : lot.ticker ? 'Stocks' : 'Other'));
  const sign = signOf(assetClass);
  const price = lot.price === null ? null : lot.price * sign;
  const name = sibling?.name ?? displayName(group, []);
  // Named after the platform or by an answer, a balance would not be recognised as cash later.
  const isRenamed = lot.isCash && !/\b(cash|savings|chequing)\b/i.test(`${name} ${assetClass}`);
  return {
    id: crypto.randomUUID(), name: isRenamed ? `${name} (cash)` : name, ...(sibling?.ticker || lot.ticker ? { ticker: sibling?.ticker ?? lot.ticker } : {}),
    quantity: lot.quantity, costBasis: (sibling ? costIn(sibling, lot) : null) ?? (lot.cost ?? lotValue(lot)) * sign, currency: sibling?.currency ?? lot.currency,
    ...(sibling?.originalCurrency ? { originalCurrency: sibling.originalCurrency, exchangeRate: sibling.exchangeRate } : {}),
    owner: sibling?.owner ?? group.owner, country: sibling?.country ?? lot.country, assetClass,
    ...(lot.accountType ? { accountType: lot.accountType } : {}), ...(isRenamed ? { statementIds: [sheetId(group)] } : {}),
    holdingPlatform: sibling?.holdingPlatform ?? group.platform, autoUpdate: sibling?.autoUpdate ?? canPrice,
    ...(sibling?.currentPrice != null && !lot.isCash ? { currentPrice: sibling.currentPrice, priceAsOf: sibling.priceAsOf }
      : price !== null ? { currentPrice: price, ...(lot.priceAsOf ? { priceAsOf: lot.priceAsOf } : {}) } : {}),
    ...(lot.purchaseDate ? { purchaseDate: lot.purchaseDate } : {}), ...(lot.notes ? { comments: lot.notes } : {}), lastUpdated: now,
  };
}

/** Every change to save: all of the sheet's, and the removals somebody ticked. */
export const listChanges = (plan: SheetPlan, removed: Set<string>): HoldingChange[] => [
  ...plan.holdings.flatMap((holding) => holding.changes),
  ...plan.onlyInNexus.filter(({ change }) => removed.has(change.id)).map(({ change }) => change),
];

export function describeSheetPlan(plan: SheetPlan, removed = 0) {
  const count = (status: SheetHolding['status']) => plan.holdings.filter((holding) => holding.status === status).length;
  const parts = [count('added') && `${count('added')} new`, count('changed') && `${count('changed')} changed`, removed && `${removed} removed`].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : 'Nothing has changed';
}
