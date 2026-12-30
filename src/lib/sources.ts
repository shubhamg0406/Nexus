import type { Asset } from '../store/db';
import type { PortfolioDocument } from '../store/portfolioHelpers';
import type { PersonProfile } from './householdFinance';
import { applyUpdate, describePlan, netBought, trimUndo, undoUpdate } from './holdingsUpdate';
import type { HoldingChange, UpdateUndo } from './holdingsUpdate';
import { getPlatform } from './platforms';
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
}

/** What an import of the whole spreadsheet replaced, kept so it can be taken back later. */
export interface RestorePoint { at: number; summary: string; undo: HoldingsUndo }

/** The whole portfolio in one spreadsheet. It is not a platform, so it has a place of its own on the page. */
export const SPREADSHEET_ID = 'my-spreadsheet';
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
}

/** Labels the household linked to the same member are one person; everyone else stands alone. */
export function listPeople(assets: Asset[], profiles: PersonProfile[], members: Array<{ email: string }>): Person[] {
  const labels = new Map<string, { label: string; count: number }>();
  for (const label of [...assets.filter((asset) => !asset.sourceManaged).map((asset) => asset.owner), ...members.map((member) => member.email)]) {
    if (!label.trim()) continue;
    const entry = labels.get(plain(label)) ?? { label: label.trim(), count: 0 };
    labels.set(plain(label), { ...entry, count: entry.count + 1 });
  }
  const people = new Map<string, Person & { count: number }>();
  for (const [key, { label, count }] of labels) {
    const profile = profiles.find((candidate) => plain(candidate.sourceOwnerLabel) === key);
    const memberEmail = profile?.linkedMemberEmail?.toLowerCase() ?? members.find((member) => plain(member.email) === key)?.email.toLowerCase();
    const name = profile?.displayName && plain(profile.displayName) !== key ? profile.displayName : label;
    const person = people.get(memberEmail ?? key);
    if (!person) people.set(memberEmail ?? key, { label, name, aliases: [label], memberEmail, count });
    else {
      person.aliases.push(label);
      // A name reads better than an address.
      if (person.name.includes('@') && !name.includes('@')) person.name = name;
      if (count > person.count) Object.assign(person, { label, count });
    }
  }
  return [...people.values()].map(({ count: _count, ...person }) => person);
}

export const findPerson = (people: Person[], owner: string) => people.find((person) => person.aliases.some((alias) => plain(alias) === plain(owner)));

const DAY = 86_400_000;
/** Told this long before access ends. */
const ACCESS_WARNING_DAYS = 14;
const MAX_UPDATES = 300;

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

  return [...rows].map(([key, row]): SourceRow => {
    const { platform, record } = row;
    const method = row.live ? 'direct' : record?.method ?? platform.method;
    const updatedAt = row.live?.updatedAt ?? record?.updatedAt;
    const every = describeInterval(platform.everyDays);
    const detail = method === 'direct' ? (platform.directId === 'upstox' ? 'Direct, asks you to sign in' : 'Direct') : `${method === 'file' ? 'File' : 'By hand'}, ${every}`;
    const base = { key, platform, owner: row.owner, method, record, holdings: row.holdings, detail };
    const daysLeft = record?.accessEndsAt ? daysBetween(now, record.accessEndsAt) : null;
    if (daysLeft !== null && daysLeft <= ACCESS_WARNING_DAYS) {
      return { ...base, state: 'due', headline: daysLeft < 0 ? 'Access has ended' : daysLeft === 0 ? 'Access ends today' : `Access ends in ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'}`, sortBy: daysLeft - 1000 };
    }
    if (!updatedAt && !record?.remindAt) return { ...base, state: 'new', headline: row.holdings.length === 1 ? '1 holding' : `${row.holdings.length} holdings`, sortBy: -row.holdings.length };
    const dueAt = record?.remindAt ?? updatedAt! + platform.everyDays * DAY;
    const isDue = startOfDay(now) >= startOfDay(dueAt);
    const headline = !updatedAt ? 'Not updated yet' : isDue ? `Last updated ${daysBetween(updatedAt, now) === 0 ? 'today' : `${daysBetween(updatedAt, now)} ${daysBetween(updatedAt, now) === 1 ? 'day' : 'days'} ago`}` : describeDay(updatedAt, now);
    return { ...base, state: isDue ? 'due' : 'fine', headline, sortBy: isDue ? dueAt - now : -(updatedAt ?? 0) };
  }).sort((left, right) => left.sortBy - right.sortBy || left.platform.name.localeCompare(right.platform.name) || left.owner.localeCompare(right.owner));
}

const withRecord = (records: SourceRecord[], record: SourceRecord) => [
  ...records.filter((other) => sourceKey(other.platformId, other.owner) !== sourceKey(record.platformId, record.owner)), record,
];

export function saveSource(portfolio: PortfolioDocument, record: SourceRecord): PortfolioDocument {
  return { ...portfolio, sources: withRecord(portfolio.sources ?? [], record) };
}

export interface HoldingsUpdateInput {
  changes: HoldingChange[];
  source: SourceRecord;
  newMoney?: NewMoney;
  summary?: string;
}

export interface HoldingsUndo {
  holdings: UpdateUndo;
  updateId: string;
  previousSource: SourceRecord | null;
  source: SourceRecord;
}

/** Applies an update and notes when it happened, as one change to the saved portfolio. */
export function applyHoldingsUpdate(portfolio: PortfolioDocument, { changes, source, newMoney, summary = describePlan(changes) }: HoldingsUpdateInput, now = Date.now()): { portfolio: PortfolioDocument; undo: HoldingsUndo } {
  const { assets, undo } = applyUpdate(portfolio.assets, changes, now);
  // Bringing holdings over from a spreadsheet is not new money.
  const isSheet = source.platformId === SPREADSHEET_ID;
  const net = isSheet ? {} : netBought(changes);
  const record: HoldingsUpdateRecord = {
    id: crypto.randomUUID(), at: now, platformId: source.platformId, owner: source.owner, summary,
    ...(newMoney ? { newMoney } : {}), ...(Object.keys(net).length > 0 ? { net } : {}),
  };
  const { remindAt: _done, ...checked } = { ...source, updatedAt: now };
  const previousSource = (portfolio.sources ?? []).find((other) => sourceKey(other.platformId, other.owner) === sourceKey(source.platformId, source.owner)) ?? null;
  const taken: HoldingsUndo = { holdings: undo, updateId: record.id, previousSource, source: checked };
  const next: PortfolioDocument = { ...saveSource(portfolio, checked), assets, holdingsUpdates: [...(portfolio.holdingsUpdates ?? []), record].slice(-MAX_UPDATES) };
  if (isSheet && undo.steps.length > 0) {
    next.restorePoints = [...listRestorePoints(portfolio.restorePoints, now), { at: now, summary, undo: { ...taken, holdings: trimUndo(undo) } }];
    if (new TextEncoder().encode(JSON.stringify(next)).length > MAX_SAVED_BYTES) throw new Error('This is more than one portfolio can hold together with its Undo. Nothing was changed.');
  }
  return { portfolio: next, undo: taken };
}

/** Firestore refuses a portfolio over 1 MiB; this leaves room for later edits. */
const MAX_SAVED_BYTES = 850_000;

/** The imports that can still be taken back. */
export const listRestorePoints = (points: RestorePoint[] = [], now = Date.now()) => points.filter((point) => now - point.at <= RESTORE_DAYS * DAY);

export function undoHoldingsUpdate(portfolio: PortfolioDocument, undo: HoldingsUndo): { portfolio: PortfolioDocument; kept: number } {
  const { assets, kept } = undoUpdate(portfolio.assets, undo.holdings);
  const key = sourceKey(undo.source.platformId, undo.source.owner);
  const others = (portfolio.sources ?? []).filter((record) => sourceKey(record.platformId, record.owner) !== key);
  return {
    portfolio: {
      ...portfolio,
      assets,
      sources: undo.previousSource ? [...others, undo.previousSource] : others,
      holdingsUpdates: (portfolio.holdingsUpdates ?? []).filter((record) => record.id !== undo.updateId),
      ...(portfolio.restorePoints ? { restorePoints: portfolio.restorePoints.filter((point) => point.undo.updateId !== undo.updateId) } : {}),
    },
    kept,
  };
}
