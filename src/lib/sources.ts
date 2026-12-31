import { movesOf, readBase, undoInBase } from './changeParts';
import type { Move } from './changeParts';
import type { Asset } from '../store/db';
import type { PortfolioDocument } from '../store/portfolioHelpers';
import { applyDividends, describeDividends, hasDividendChange, reinvestedMoney, undoDividends } from './dividends';
import type { Dividend, DividendChange, DividendUndo } from './dividends';
import { applyTrades, describeTrades, hasTradeChange, keepYoungUndo, touchedBy, undoTrades } from './trades';
import type { TradeChange, TradeUndo } from './trades';
import { keepPeople } from './householdFinance';
import type { PersonProfile } from './householdFinance';
import { applyUpdate, describePlan, isSame, netBought, trimUndo, undoUpdate } from './holdingsUpdate';
import type { HoldingChange, UpdateUndo } from './holdingsUpdate';
import { getPlatform, INDIAN_STATEMENT_DAYS, INDIAN_STATEMENT_ID } from './platforms';
import type { Platform, SourceMethod } from './platforms';

/** One platform of one person, and when it was last brought up to date. Saved with the portfolio. */
export interface SourceRecord {
  platformId: string;
  platformName: string;
  owner: string;
  method: SourceMethod;
  /** When somebody last checked it here, even if nothing had changed. */
  updatedAt?: number;
  /** The day the holdings were true, when the platform says. */
  asOf?: number;
  /** When a direct connection's access ends. */
  accessEndsAt?: number;
  /** The signed-in user who holds the connection. */
  connectedUid?: string;
  /** Asked to be reminded before the usual date. */
  remindAt?: number;
}

export type NewMoney = 'yes' | 'no' | 'unsure';

/** What one update did, for "Money added". `net` is an estimate at the prices of that day. */
export interface HoldingsUpdateRecord {
  id: string;
  at: number;
  platformId: string;
  owner: string;
  summary: string;
  newMoney?: NewMoney;
  net?: Partial<Record<Asset['currency'], number>>;
  /** Only until the next day is saved, which counts it. */
  moved?: Move[];
}

/** What an update replaced, kept so it can be taken back later. */
export interface RestorePoint { at: number; summary: string; undo: HoldingsUndo }

/** The whole portfolio in one spreadsheet. It is not a platform, so it has a place of its own on the page. */
export const SPREADSHEET_ID = 'my-spreadsheet';
/** A copy that was brought back. Not a platform either. */
export const BACKUP_ID = 'nexus-backup';
/** What somebody entered or answered on the page "Average cost for tax". */
export const AVERAGE_COST_ID = 'average-cost';
export const RESTORE_DAYS = 30;

export interface SourceRow {
  key: string;
  platform: Platform;
  owner: string;
  method: SourceMethod;
  record?: SourceRecord;
  holdings: Asset[];
  /** `new`: holdings are here, but were never updated through Sources. */
  state: 'due' | 'fine' | 'new';
  headline: string;
  detail: string;
  sortBy: number;
}

/** One person or company, under every label their holdings carry. */
export interface Person {
  /** The label new holdings get. */
  label: string;
  name: string;
  aliases: string[];
  memberEmail?: string;
  hasHoldings: boolean;
  /** Has no holdings now, but a place, contribution room, dividends or trades. */
  isKnown?: boolean;
}

/**
 * Labels the household linked to the same member are one person; everyone else stands alone.
 * `names` are the names members sign in with. One links a label that is the same, or is its first name, unless that fits several.
 * `known` are owners from elsewhere than today's holdings.
 */
export function listPeople(assets: Asset[], profiles: PersonProfile[], members: Array<{ email: string }>, names: Array<{ email: string; name: string }> = [], known: string[] = []): Person[] {
  const labels = new Map<string, { label: string; count: number }>();
  for (const label of [...assets.filter((asset) => !asset.sourceManaged).map((asset) => asset.owner), ...known, ...members.map((member) => member.email)]) {
    if (!label.trim()) continue;
    const entry = labels.get(plain(label)) ?? { label: label.trim(), count: 0 };
    labels.set(plain(label), { ...entry, count: entry.count + 1 });
  }
  const linked = new Set(profiles.flatMap((profile) => profile.linkedMemberEmail?.toLowerCase() ?? []));
  const isNameOf = (key: string, name: string) => key === plain(name) || key === plain(name).split(/\s+/)[0];
  const emailByName = (key: string) => {
    const emails = new Set(names.filter(({ email, name }) => name.trim() && isNameOf(key, name) && members.some((member) => plain(member.email) === plain(email))).map(({ email }) => plain(email)));
    const [email] = emails;
    if (emails.size !== 1 || linked.has(email)) return undefined;
    const own = names.filter((entry) => plain(entry.email) === email && entry.name.trim());
    return [...labels.keys()].some((other) => other !== key && !other.includes('@') && own.some(({ name }) => isNameOf(other, name))) ? undefined : email;
  };
  const people = new Map<string, Person & { count: number }>();
  const knownKeys = new Set(known.map(plain));
  for (const [key, { label, count }] of labels) {
    const profile = profiles.find((candidate) => plain(candidate.sourceOwnerLabel) === key);
    const memberEmail = profile?.linkedMemberEmail?.toLowerCase() ?? members.find((member) => plain(member.email) === key)?.email.toLowerCase() ?? emailByName(key);
    const name = profile?.displayName && plain(profile.displayName) !== key ? profile.displayName : label;
    const person = people.get(memberEmail ?? key);
    const hasHoldings = assets.some((asset) => !asset.sourceManaged && plain(asset.owner) === key);
    const isKnown = knownKeys.has(key);
    if (!person) people.set(memberEmail ?? key, { label, name, aliases: [label], memberEmail, hasHoldings, ...(isKnown ? { isKnown } : {}), count });
    else {
      person.hasHoldings ||= hasHoldings;
      if (isKnown) person.isKnown = true;
      person.aliases.push(label);
      // A name reads better than an address.
      if (person.name.includes('@') && !name.includes('@')) person.name = name;
      if (count > person.count) Object.assign(person, { label, count });
    }
  }
  return [...people.values()].map(({ count: _count, ...person }) => person);
}

/** Who a new account can belong to. An address nothing belongs to is left out when a name without an address can be that person. */
export function peopleToChoose(people: Person[]): Person[] {
  const isAddress = (person: Person) => person.name.includes('@') && !person.hasHoldings && !person.isKnown;
  const spare = people.filter((person) => !person.name.includes('@') && !person.memberEmail).length;
  return people.filter(isAddress).length > spare ? people : people.filter((person) => !isAddress(person));
}

/** Somebody typed a name. It may be a person Nexus knows already. */
export function personNamed(people: Person[], typed: string): Person | null {
  const name = typed.trim().replace(/\s+/g, ' ');
  if (!name) return null;
  return findPerson(people, name) ?? people.find((person) => plain(person.name) === plain(name)) ?? { label: name, name, aliases: [name], hasHoldings: false };
}

export const findPerson = (people: Person[], owner: string) => people.find((person) => person.aliases.some((alias) => plain(alias) === plain(owner)));

const DAY = 86_400_000;
/** Told this long before access ends. */
const ACCESS_WARNING_DAYS = 14;
const MAX_UPDATES = 300;
/** After this many days without an update, quantities and balances count as old. A platform with slower statements gets its own, longer time. */
const DAYS_UNTIL_OLD: Record<SourceMethod, number> = { direct: 7, file: 35, hand: 90 };
export const daysUntilOld = (method: SourceMethod, platform: Platform) => (method === 'direct' ? DAYS_UNTIL_OLD.direct : Math.max(DAYS_UNTIL_OLD[method], platform.everyDays));

const SLOW_CLASSES = ['real estate', 'property'];
/** For a value somebody types in. Gold does not change by itself; a home is looked at once a year. */
export function daysUntilTypedIsOld(asset: Asset) {
  const name = asset.assetClass.trim().toLowerCase();
  return name === 'gold' ? Infinity : SLOW_CLASSES.includes(name) ? 365 : DAYS_UNTIL_OLD.hand;
}

const plain = (text: string) => text.trim().toLowerCase();
export const sourceKey = (platformId: string, owner: string) => `${platformId}|${plain(owner)}`;

export function describeInterval(days: number) {
  if (days >= 365) return 'once a year';
  const months = Math.round(days / 30);
  return months <= 1 ? 'once a month' : `every ${months} months`;
}

const startOfDay = (at: number) => new Date(at).setHours(0, 0, 0, 0);
const daysBetween = (from: number, to: number) => Math.round((startOfDay(to) - startOfDay(from)) / DAY);

export function describeDay(at: number, now: number) {
  const days = daysBetween(at, now);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  const date = new Date(at);
  return date.toLocaleDateString('en-CA', { day: 'numeric', month: 'short', ...(date.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }) });
}

/** A live connection that Nexus keeps itself, such as Upstox. */
export interface LiveConnection {
  platformId: string;
  owner: string;
  updatedAt?: number;
  needsSignIn: boolean;
}

export function listSources({ assets, records, live = [], people = [], now = Date.now() }: { assets: Asset[]; records: SourceRecord[]; live?: LiveConnection[]; people?: Person[]; now?: number }): SourceRow[] {
  const rows = new Map<string, { platform: Platform; owner: string; record?: SourceRecord; live?: LiveConnection; holdings: Asset[] }>();
  const rowFor = (name: string, label: string) => {
    const platform = getPlatform(name);
    const owner = findPerson(people, label)?.label ?? label;
    const key = sourceKey(platform.id, owner);
    if (!rows.has(key)) rows.set(key, { platform, owner, holdings: [] });
    return rows.get(key)!;
  };
  for (const asset of assets) {
    if (!asset.sourceManaged && asset.owner.trim()) rowFor(asset.holdingPlatform ?? '', asset.owner.trim()).holdings.push(asset);
  }
  for (const record of records) if (record.platformId !== SPREADSHEET_ID) rowFor(record.platformName, record.owner).record = record;
  for (const connection of live) rowFor(connection.platformId, connection.owner).live = connection;

  // The Indian statement updates holdings of other places, so it has none of its own.
  const hasIndian = (owner: string) => assets.some((asset) => !asset.sourceManaged && asset.country === 'India' && plain(findPerson(people, asset.owner)?.label ?? asset.owner) === plain(owner));
  return [...rows].map(([key, row]): SourceRow => {
    const { platform, record } = row;
    const method = row.live ? 'direct' : record?.method ?? platform.method;
    // A statement can be weeks old on the day it is loaded, so its own day counts.
    const isIndian = platform.id === INDIAN_STATEMENT_ID;
    const updatedAt = row.live?.updatedAt ?? (isIndian && record?.asOf && record.updatedAt ? Math.min(record.asOf, record.updatedAt) : record?.updatedAt);
    const every = describeInterval(platform.everyDays);
    const detail = method === 'direct' ? (platform.directId === 'upstox' ? 'Direct, asks you to sign in' : 'Direct') : `${method === 'file' ? 'File' : 'By hand'}, ${every}`;
    const base = { key, platform, owner: row.owner, method, record, holdings: row.holdings, detail };
    const daysLeft = record?.accessEndsAt ? daysBetween(now, record.accessEndsAt) : null;
    if (daysLeft !== null && daysLeft <= ACCESS_WARNING_DAYS) {
      return { ...base, state: 'due', headline: daysLeft < 0 ? 'Access has ended' : daysLeft === 0 ? 'Access ends today' : `Access ends in ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'}`, sortBy: daysLeft - 1000 };
    }
    // A date from before the holdings were deleted says nothing about today.
    if (!row.live && row.holdings.length === 0 && !(isIndian && hasIndian(row.owner))) {
      if (record?.remindAt && startOfDay(now) < startOfDay(record.remindAt)) return { ...base, state: 'new', headline: 'No holdings yet', sortBy: 0 };
      return { ...base, state: 'due', headline: method === 'file' ? 'Needs its file' : 'No holdings yet', sortBy: 0 };
    }
    if (!updatedAt && !record?.remindAt && !row.live?.needsSignIn) {
      // Never updated from here, but the values somebody typed in have dates.
      const oldest = Math.min(...row.holdings.filter((asset) => !asset.autoUpdate && asset.lastUpdated && now - asset.lastUpdated > daysUntilTypedIsOld(asset) * DAY).map((asset) => asset.lastUpdated!));
      if (Number.isFinite(oldest)) return { ...base, state: 'due', headline: `Last updated ${daysBetween(oldest, now)} days ago`, sortBy: oldest - now };
    }
    if (!updatedAt && !record?.remindAt && !row.live?.needsSignIn) return { ...base, state: 'new', headline: row.holdings.length === 1 ? '1 holding' : `${row.holdings.length} holdings`, sortBy: -row.holdings.length };
    const dueAt = record?.remindAt ?? (updatedAt ? updatedAt + (isIndian ? INDIAN_STATEMENT_DAYS : daysUntilOld(method, platform)) * DAY : now);
    const isDue = Boolean(row.live?.needsSignIn) || startOfDay(now) >= startOfDay(dueAt);
    const headline = !updatedAt ? 'Not updated yet' : isDue ? `Last updated ${daysBetween(updatedAt, now) === 0 ? 'today' : `${daysBetween(updatedAt, now)} ${daysBetween(updatedAt, now) === 1 ? 'day' : 'days'} ago`}` : describeDay(updatedAt, now);
    return { ...base, state: isDue ? 'due' : 'fine', headline, sortBy: isDue ? dueAt - now : -(updatedAt ?? 0) };
  }).sort((left, right) => left.sortBy - right.sortBy || left.platform.name.localeCompare(right.platform.name) || left.owner.localeCompare(right.owner));
}

const keyOf = ({ platformId, owner }: SourceRecord) => sourceKey(platformId, owner);
const withRecord = (records: SourceRecord[], record: SourceRecord) => [
  ...records.filter((other) => sourceKey(other.platformId, other.owner) !== sourceKey(record.platformId, record.owner)), record,
];

export function saveSource(portfolio: PortfolioDocument, record: SourceRecord): PortfolioDocument {
  return { ...portfolio, sources: withRecord(portfolio.sources ?? [], record) };
}

/** The places and the names of people stay. */
export const deleteHoldings = (portfolio: PortfolioDocument, withHistory: boolean): PortfolioDocument => ({
  ...portfolio,
  ...(withHistory ? { dailyTotals: [], changeMonths: [], changeBase: null, dividends: [], dividendPeriods: [], trades: [], tradePeriods: [], taxPools: [], rightNumbers: [] } : {}),
  ...(portfolio.assets.length > 0 ? { householdFinance: keepPeople(portfolio) } : {}),
  assets: [],
});

export interface HoldingsUpdateInput {
  changes: HoldingChange[];
  dividends?: DividendChange;
  trades?: TradeChange;
  source: SourceRecord;
  /** The other people the same statement brought up to date. */
  otherSources?: SourceRecord[];
  newMoney?: NewMoney;
  summary?: string;
  /** The holdings were only sorted here, not compared with the platform, so its date stays. */
  isSorting?: boolean;
  /** Goes ahead when the data for Undo is too large to keep. */
  withoutUndo?: boolean;
}

/** Nothing was changed, because what the update replaces is too large to keep for Undo. */
export class UndoTooLargeError extends Error {
  constructor() {
    super('This update is too large to keep an Undo for. Nothing was changed. Download a backup first, then you can go ahead.');
    this.name = 'UndoTooLargeError';
  }
}

/** What a backup can change besides holdings. */
export type RestoredSettings = Partial<Pick<PortfolioDocument, 'assetClasses' | 'householdFinance' | 'baseCurrency' | 'primaryCurrency' | 'secondaryCurrency'>>;

export interface HoldingsUndo extends DividendUndo, TradeUndo {
  holdings: UpdateUndo;
  updateId: string;
  previousSource: SourceRecord | null;
  source: SourceRecord;
  /** The dates of the other people in the same update. Missing when there was one person. */
  otherSources?: Array<{ previousSource: SourceRecord | null; source: SourceRecord }>;
  /** Only for a backup. */
  settings?: { before: RestoredSettings; after: RestoredSettings };
  addedDays?: string[];
  /** The first days of the months the copy added, and when what it compares with was taken. */
  addedMonths?: string[];
  addedBase?: number;
}

/** What an update does, to holdings, to dividends and to trades. */
export function describeUpdate(changes: HoldingChange[], dividends?: DividendChange, trades?: TradeChange) {
  const paid = [describeDividends(dividends), describeTrades(trades)].filter(Boolean).join(', ');
  return !paid ? describePlan(changes) : changes.some(({ kind }) => kind !== 'matched') ? `${describePlan(changes)}, ${paid}` : paid;
}

/** A dividend from before Nexus knew this place is in the units and balances it started with. */
function paidSince(updates: HoldingsUpdateRecord[] = [], platformId: string, dividends: Dividend[] = []) {
  const first = Math.min(...updates.filter((update) => update.platformId === SPREADSHEET_ID || update.platformId === platformId).map(({ at }) => at));
  return Number.isFinite(first) ? dividends.filter(({ day }) => day > new Date(first).toISOString().slice(0, 10)) : [];
}

/** Applies an update and notes when it happened, as one change to the saved portfolio. */
export function applyHoldingsUpdate(portfolio: PortfolioDocument, { changes, dividends, trades, source, otherSources = [], newMoney, summary = describeUpdate(changes, dividends, trades), isSorting, withoutUndo }: HoldingsUpdateInput, now = Date.now()): { portfolio: PortfolioDocument; undo: HoldingsUndo } {
  const { assets, undo } = applyUpdate(portfolio.assets, changes, now);
  // Bringing holdings over from a spreadsheet is not new money.
  const isSheet = source.platformId === SPREADSHEET_ID;
  const net = isSheet ? {} : netBought(changes);
  const paid = dividends && hasDividendChange(dividends) ? applyDividends(portfolio, dividends) : null;
  if (paid) {
    // One that was removed, or is now known from a file instead, gives back what it took off.
    for (const [list, sign] of [[paid.added, -1], [paid.removed, 1]] as const) {
      for (const [currency, amount] of Object.entries(reinvestedMoney(portfolio, source, list)) as Array<[Asset['currency'], number]>) net[currency] = Math.round(((net[currency] ?? 0) + sign * amount) * 100) / 100;
    }
  }
  const traded = trades && hasTradeChange(trades) ? applyTrades(paid?.portfolio ?? portfolio, trades, now) : null;
  const moved = movesOf(undo.steps, paidSince(portfolio.holdingsUpdates, source.platformId, paid?.added));
  const record: HoldingsUpdateRecord = {
    id: crypto.randomUUID(), at: now, platformId: source.platformId, owner: source.owner, summary,
    ...(newMoney ? { newMoney } : {}), ...(Object.keys(net).length > 0 ? { net } : {}), ...(moved.length > 0 ? { moved } : {}),
  };
  const [first, ...others] = [source, ...otherSources].map((given) => {
    const { remindAt: _done, ...checked } = { ...given, updatedAt: now };
    return { previousSource: (portfolio.sources ?? []).find((other) => keyOf(other) === keyOf(given)) ?? null, source: checked };
  });
  const taken: HoldingsUndo = { holdings: undo, updateId: record.id, ...first, ...(others.length > 0 ? { otherSources: others } : {}), ...paid?.undo, ...traded?.undo };
  const start = traded?.portfolio ?? paid?.portfolio ?? portfolio;
  const dated = isSorting ? start : [first, ...others].reduce((saved, each) => saveSource(saved, each.source), start);
  const next: PortfolioDocument = { ...dated, assets, holdingsUpdates: [...(portfolio.holdingsUpdates ?? []), record].slice(-MAX_UPDATES) };
  // Remembering which holding is which changes nothing anyone would want back.
  const hasTrades = Boolean(traded && (traded.added.length || traded.undo.replacedTrades || traded.undo.removedTrades || traded.undo.taxPools || (trades!.periods?.length && !trades!.add)));
  if (!paid?.added.length && !paid?.undo.replacedDividends && !hasTrades && changes.every((change) => change.kind === 'matched')) return { portfolio: next, undo: taken };
  const point: RestorePoint = { at: now, summary, undo: { ...taken, holdings: trimUndo(undo) } };
  const fitted = fitRestorePoints({ ...next, restorePoints: [...listRestorePoints(portfolio.restorePoints, now), point] });
  if (!fitted.restorePoints!.includes(point) && !withoutUndo) throw new UndoTooLargeError();
  if (hasTrades) keepYoungUndo(portfolio.restorePoints, fitted.restorePoints, now);
  if (savedSize(fitted) > MAX_SAVED_BYTES) throw new Error('This is more than one portfolio can hold. Nothing was changed.');
  return { portfolio: fitted, undo: taken };
}

/** Firestore refuses a portfolio over 1,048,576 bytes; this leaves room for later edits. */
export const MAX_SAVED_BYTES = 950_000;
/** All undo data together. */
export const MAX_RESTORE_BYTES = 250_000;

const encoder = new TextEncoder();
/** The size of a value as Firestore counts it. */
export function savedSize(value: unknown): number {
  if (typeof value === 'string') return encoder.encode(value).length + 1;
  if (typeof value === 'number') return 8;
  if (Array.isArray(value)) return value.reduce((total: number, item) => total + savedSize(item), 0);
  if (value && typeof value === 'object') return Object.entries(value).reduce((total, [name, item]) => (item === undefined ? total : total + encoder.encode(name).length + 1 + savedSize(item)), 0);
  return 1;
}

/** Drops the oldest undo data first, so that it never stops a holding from being saved. */
export function fitRestorePoints<T extends { restorePoints?: RestorePoint[] }>(portfolio: T): T {
  const points = portfolio.restorePoints;
  if (!points || points.length === 0) return portfolio;
  let room = Math.min(MAX_RESTORE_BYTES, MAX_SAVED_BYTES - savedSize({ ...portfolio, restorePoints: [] }));
  let first = points.length;
  while (first > 0) {
    room -= savedSize(points[first - 1]);
    if (room < 0) break;
    first -= 1;
  }
  return first === 0 ? portfolio : { ...portfolio, restorePoints: points.slice(first) };
}

/** The updates that can still be taken back. */
export const listRestorePoints = (points: RestorePoint[] = [], now = Date.now()) => points.filter((point) => now - point.at <= RESTORE_DAYS * DAY);

const sourcesOf = ({ previousSource, source, otherSources = [] }: HoldingsUndo) => [{ previousSource, source }, ...otherSources];

/** Whether a newer update builds on this one, so that taking this one back alone would leave a mix of both. */
export function hasNewerUpdate(points: RestorePoint[] = [], undo: HoldingsUndo) {
  const idsOf = (point: HoldingsUndo) => [...point.holdings.steps.map(({ before, after }) => (after ?? before)!.id), ...touchedBy(point)];
  const ids = new Set(idsOf(undo));
  const keys = new Set(sourcesOf(undo).map(({ source }) => keyOf(source)));
  const own = points.findIndex((point) => point.undo.updateId === undo.updateId);
  return own >= 0 && points.slice(own + 1).some(({ undo: newer }) => sourcesOf(newer).some(({ source }) => keys.has(keyOf(source))) || idsOf(newer).some((id) => ids.has(id)));
}

export function undoHoldingsUpdate(portfolio: PortfolioDocument, undo: HoldingsUndo): { portfolio: PortfolioDocument; kept: number } {
  if (hasNewerUpdate(portfolio.restorePoints, undo)) throw new Error('A newer update changed the same holdings. Undo that one first, under Recent updates.');
  const { assets, kept } = undoUpdate(portfolio.assets, undo.holdings);
  // A setting that was changed again since stays.
  const settings = Object.keys(undo.settings?.after ?? {}) as Array<keyof RestoredSettings>;
  const unchanged = settings.filter((name) => isSame(portfolio[name], undo.settings!.after[name]));
  // A later update of the same source keeps its own date.
  const sources = sourcesOf(undo).reduce((records, { previousSource, source }) => {
    if (!records.some((record) => keyOf(record) === keyOf(source) && record.updatedAt === source.updatedAt)) return records;
    const others = records.filter((record) => keyOf(record) !== keyOf(source));
    return previousSource ? [...others, previousSource] : others;
  }, portfolio.sources ?? []);
  const base = readBase(portfolio.changeBase);
  const updates = portfolio.holdingsUpdates ?? [];
  const added = paidSince(updates.slice(0, Math.max(updates.findIndex(({ id }) => id === undo.updateId), 0)), undo.source.platformId, (portfolio.dividends ?? []).filter(({ id }) => undo.addedDividends?.includes(id)));
  // Undo data leaves out what the update did not change, such as the currency.
  const whole = (asset: Asset | null) => asset && { ...portfolio.assets.find(({ id }) => id === asset.id), ...asset };
  return {
    portfolio: {
      ...portfolio,
      ...Object.fromEntries(unchanged.map((name) => [name, undo.settings!.before[name]])),
      ...undoDividends(portfolio, undo),
      ...undoTrades(portfolio, undo),
      ...(undo.addedDays ? { dailyTotals: (portfolio.dailyTotals ?? []).filter(({ day }) => !undo.addedDays!.includes(day)) } : {}),
      ...(undo.addedMonths ? { changeMonths: (portfolio.changeMonths ?? []).filter(({ since }) => !undo.addedMonths!.includes(since)) } : {}),
      ...(base ? { changeBase: undo.addedBase === base.at ? null : undoInBase(base, updates, undo.updateId, movesOf(undo.holdings.steps.map(({ before, after }) => ({ before: whole(after), after: whole(before) })), added, true)) } : {}),
      assets,
      sources,
      holdingsUpdates: (portfolio.holdingsUpdates ?? []).filter((record) => record.id !== undo.updateId),
      ...(portfolio.restorePoints ? { restorePoints: portfolio.restorePoints.filter((point) => point.undo.updateId !== undo.updateId) } : {}),
    },
    kept: kept + settings.length - unchanged.length,
  };
}
