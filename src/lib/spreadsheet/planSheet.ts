import type { Asset } from '../../store/db';
import { isBareIndianSymbol, isIndianFundTicker, parseListing } from '../exchanges';
import type { HoldingChange } from '../holdingsUpdate';
import { getPlatform } from '../platforms';
import { convertAmount } from '../portfolioMetrics';
import { findPerson } from '../sources';
import type { Person } from '../sources';
import { normalizePlatform, readAccountKind } from '../statements/types';
import type { AccountKind } from '../statements/types';
import { isPlatformName } from './readHoldings';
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

export interface PersonTotal { person: string; currency: Asset['currency']; sheet: number; nexus: number }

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
  totals: PersonTotal[];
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

function toSecurity(ticker: string, name: string, country: string, isReceipt = false): Security {
  const code = ticker.trim().toUpperCase();
  const listing = code ? parseListing(code) : null;
  if (isIndianFundTicker(code)) return { symbol: code, region: 'IN', name: plain(name) };
  const region = isReceipt ? null : listing ? REGIONS[listing.exchange] ?? 'other' : code && isBareIndianSymbol(code, country) ? 'IN' : null;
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
  /** A Canadian receipt under the U.S. share's ticker. The share itself is another holding. */
  isReceipt: boolean;
  lots: Lot[];
}

const placeOf = (platform: string, kind: AccountKind | null) => [platform || 'no platform', kind ? KIND_NAMES[kind] ?? kind : ''].filter(Boolean).join(', ');
const kindOf = (asset: Asset) => (asset.accountType as AccountKind | undefined) ?? readAccountKind([asset.assetClass, asset.holdingPlatform, asset.name].filter(Boolean).join(' '));
const platformOf = (asset: Asset) => getPlatform(asset.holdingPlatform ?? '');
const valueOf = (asset: Asset) => (asset.currentPrice != null ? asset.quantity * asset.currentPrice : asset.costBasis);
const lotValue = (lot: Lot) => (lot.price !== null ? lot.quantity * lot.price : lot.cost ?? 0);
const sum = <T,>(items: T[], amount: (item: T) => number) => items.reduce((total, item) => total + amount(item), 0);
const RECEIPT = '|receipt';
/** What the sheet calls this holding, so a question answered once is not asked again. */
const sheetId = (group: Group) => `sheet:${normalizePlatform(group.platform)}|${group.kind ?? ''}|${group.security.symbol || group.security.name}${group.isReceipt ? RECEIPT : ''}`;
const isReceipt = (asset: Asset) => Boolean(asset.statementIds?.some((id) => id.startsWith('sheet:') && id.endsWith(RECEIPT)));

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
    const security = toSecurity(lot.ticker, isUnnamed ? '' : lot.name, lot.country, lot.hasRatio);
    const owner = person?.label ?? (lot.owner || people[0]?.label || 'Me');
    const place = [plain(owner), getPlatform(platform).id, lot.accountType ?? '', lot.hasRatio].join('|');
    // One group for each holding, however its rows write the ticker: two would both claim the same rows in Nexus.
    const here = groups.get(place) ?? [];
    groups.set(place, here);
    const group = here.find((other) => isSame(other.security, security));
    if (group) group.lots.push(lot);
    else here.push({ id: `${place}|${security.symbol || security.name}|${security.region ?? ''}`, owner, person, personName: person?.name ?? owner, platformId: getPlatform(platform).id, platform, kind: lot.accountType, security, isReceipt: lot.hasRatio, lots: [lot] });
  }
  // Shares find theirs before receipts do, because a receipt also fits the share's ticker.
  return [...groups.values()].flat().sort((left, right) => Number(left.isReceipt) - Number(right.isReceipt));
}

export function planSheet({ lots: all, assets, connected = [], people, rates, answers = {}, now = Date.now() }: {
  lots: Lot[];
  /** Holdings as saved, without live connections. */
  assets: Asset[];
  /** Holdings that a live connection brings in. */
  connected?: Asset[];
  people: Person[];
  rates: Record<string, number> | null;
  answers?: MatchAnswers;
  now?: number;
}): SheetPlan {
  const plan: SheetPlan = { holdings: [], onlyInNexus: [], leftOut: [], totals: [], questions: [] };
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
  const securities = new Map(assets.map((asset) => [asset, toSecurity(asset.ticker ?? '', asset.name, asset.country, false)]));
  const isTheirs = (group: Group, asset: Asset) => (group.person ? findPerson([group.person], asset.owner) !== undefined : plain(asset.owner) === plain(group.owner));
  const matches = new Map<Group, Asset[]>(groups.map((group) => [group, []]));
  const take = (group: Group, fits: (asset: Asset) => boolean) => {
    for (const asset of [...free].filter((candidate) => isTheirs(group, candidate) && fits(candidate))) {
      matches.get(group)!.push(asset);
      free.delete(asset);
    }
  };
  const sameThing = (group: Group, asset: Asset) => (group.isReceipt || !isReceipt(asset)) && isSame(group.security, securities.get(asset)!);

  // A live connection already brings these in, so adding them again would count them twice.
  const isLive = (group: Group) => connected.some((asset) => asset.connectedProvider === group.platformId && (group.person ? findPerson([group.person], asset.owner) : plain(asset.owner) === plain(group.owner)));
  const open = groups.filter((group) => {
    if (!isLive(group)) return true;
    plan.leftOut.push({ id: group.id, name: group.lots[0].name, personName: group.personName, reason: `${getPlatform(group.platformId).name} already brings it in` });
    return false;
  });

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
      value: { sheet: sum(group.lots, inCurrency), nexus: sum(found, valueOf) },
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
    plan.onlyInNexus.push(toOnlyInNexus(asset, nameOf(asset.owner), reason ? `Your sheet: ${reason.charAt(0).toLowerCase()}${reason.slice(1)}` : ''));
  }

  const totals = new Map<string, PersonTotal>();
  const totalFor = (person: string, currency: Asset['currency']) => {
    const id = `${person}|${currency}`;
    if (!totals.has(id)) totals.set(id, { person, currency, sheet: 0, nexus: 0 });
    return totals.get(id)!;
  };
  for (const holding of plan.holdings) totalFor(holding.personName, holding.currency).sheet += holding.value.sheet;
  for (const asset of assets) if (!asset.sourceManaged && !asset.hiddenFromDashboard) totalFor(nameOf(asset.owner), asset.currency).nexus += valueOf(asset);
  plan.totals = [...totals.values()].sort((left, right) => left.person.localeCompare(right.person) || left.currency.localeCompare(right.currency));
  plan.holdings.sort((left, right) => left.personName.localeCompare(right.personName) || right.value.sheet - left.value.sheet);
  return plan;
}

const symbolOf = (group: Group) => (group.security.symbol.startsWith('MUTF_IN:') || group.security.symbol.startsWith('AMFI:') ? '' : group.security.symbol);

function displayName(group: Group, found: Asset[]) {
  const written = group.lots.find((lot) => !isPlatformName(lot.name, lot.platform))?.name;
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
      changes.push(toChange(largest, { ...largest, quantity, costBasis: isKnown ? costs : (largest.costBasis / (largest.quantity || 1)) * quantity, lastUpdated: now }, group, 'quantity', '', !isKnown));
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

/** The sheet's cost in the currency Nexus keeps this holding in, or null when that needs a rate nobody saved. */
function costIn(asset: Asset, lot: Lot) {
  if (lot.cost === null || lot.currency === asset.currency) return lot.cost;
  return asset.originalCurrency === lot.currency && asset.exchangeRate ? lot.cost * asset.exchangeRate : null;
}

function update(asset: Asset, lot: Lot, group: Group, now: number, isAnswered: boolean): LotChange[] {
  const isPriced = asset.autoUpdate && Boolean(asset.ticker?.trim());
  const sameCurrency = lot.currency === asset.currency;
  const value = lotValue(lot);
  // One amount can be kept as 1 × 5,000 or 5,000 × 1.
  const isSameAmount = !isPriced && !lot.ticker && sameCurrency && Math.abs(value - valueOf(asset)) < 0.01;
  const isMoved = !near(asset.quantity, lot.quantity) && !isSameAmount;
  const cost = costIn(asset, lot);
  const after: Asset = { ...asset };
  const details: string[] = [];
  if (isMoved) after.quantity = lot.quantity;
  if (cost !== null && !isSameAmount && !near(cost, asset.costBasis, 0.005)) {
    after.costBasis = cost;
    details.push('cost');
  } else if (isMoved && cost === null) after.costBasis = (asset.costBasis / (asset.quantity || 1)) * lot.quantity;

  // A price somebody typed here after the sheet's own date is the newer one.
  const isNewer = lot.priceAsOf === null || (asset.priceAsOf ?? 0) <= lot.priceAsOf;
  const isRevalued = !isPriced && !isSameAmount && sameCurrency && lot.price !== null && isNewer && !near(lot.price, asset.currentPrice ?? Number.NaN, 1e-4);
  if (isRevalued || (isMoved && !isPriced && sameCurrency && lot.price !== null)) Object.assign(after, { currentPrice: lot.price!, previousClose: undefined, priceAsOf: lot.priceAsOf ?? undefined });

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
  const sibling = siblings[0];
  // Bare letters could be another security, and a U.S. ticker is not the price of a Canadian receipt.
  const canPrice = Boolean(lot.ticker) && !lot.hasRatio && (isIndianFundTicker(lot.ticker) || parseListing(lot.ticker)?.supported === true);
  const isCash = !lot.ticker && /\b(cash|savings|chequing)\b/i.test(`${lot.name} ${lot.assetClass}`);
  return {
    id: crypto.randomUUID(), name: sibling?.name ?? displayName(group, []), ...(sibling?.ticker || lot.ticker ? { ticker: sibling?.ticker ?? lot.ticker } : {}),
    quantity: lot.quantity, costBasis: (sibling ? costIn(sibling, lot) : null) ?? lot.cost ?? lotValue(lot), currency: sibling?.currency ?? lot.currency,
    ...(sibling?.originalCurrency ? { originalCurrency: sibling.originalCurrency, exchangeRate: sibling.exchangeRate } : {}),
    owner: sibling?.owner ?? group.owner, country: sibling?.country ?? lot.country,
    // Today's screens know an account by its class, so a registered account keeps its name there too.
    assetClass: sibling?.assetClass ?? (lot.accountType && lot.accountType !== 'NON_REGISTERED' ? lot.accountType : lot.assetClass || (isCash ? 'Cash' : lot.ticker ? 'Stocks' : 'Other')),
    ...(lot.accountType ? { accountType: lot.accountType } : {}), ...(group.isReceipt ? { statementIds: [sheetId(group)] } : {}),
    holdingPlatform: sibling?.holdingPlatform ?? group.platform, autoUpdate: sibling?.autoUpdate ?? canPrice,
    ...(sibling?.currentPrice != null ? { currentPrice: sibling.currentPrice, priceAsOf: sibling.priceAsOf }
      : lot.price !== null ? { currentPrice: lot.price, ...(lot.priceAsOf ? { priceAsOf: lot.priceAsOf } : {}) } : {}),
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
