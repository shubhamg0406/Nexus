import type { Asset } from '../store/db';
import { getExpectedQuoteCurrencies, isBareIndianSymbol, isIndianFundTicker, parseListing } from './exchanges';
import { normalizePlatform, readAccountKind } from './statements/types';
import type { AccountKind, Statement, StatementAccount, StatementHolding } from './statements/types';

/**
 * Compares what a platform reports with what Nexus holds, and turns the difference into changes the user
 * can read, apply and undo. Nothing here saves anything.
 */
export interface UpdateOwner {
  /** The label new holdings get. */
  label: string;
  /** Every label this person's holdings carry today. */
  aliases: string[];
}

/**
 * `matched` only saves which holding the user said it is. It is applied without a line in the preview.
 * `details` is a cost, date or note, with the same quantity and price.
 */
export type ChangeKind = 'quantity' | 'cash' | 'price' | 'added' | 'missing' | 'matched' | 'details';

export interface HoldingChange {
  id: string;
  kind: ChangeKind;
  accountLabel: string;
  name: string;
  before: Asset | null;
  after: Asset | null;
  /** The platform gave no cost, so Nexus worked one out from the old average or the current price. */
  costEstimated: boolean;
  /** Whether it will be applied. Null for a missing holding until the user picks Remove or Keep. */
  selected: boolean | null;
  /** What else changes, in a few words. */
  detail?: string;
}

/** A row Nexus will not place by guessing. `candidates` may be the same holding. */
export interface HoldingQuestion {
  id: string;
  accountLabel: string;
  holding: StatementHolding;
  candidates: Asset[];
  reason: 'maybe_same' | 'single_amount';
}

export interface UpdatePlan {
  platform: string;
  asOf: number | null;
  changes: HoldingChange[];
  questions: HoldingQuestion[];
  /** Accounts whose type the file does not give and Nexus cannot tell. Nothing in them changes until the user says. */
  unknownAccounts: Array<{ key: string; label: string; options: AccountKind[] }>;
  /** Accounts whose holdings a live connection already brings in. Nothing in them changes until the user says. */
  doubleAccounts: Array<{ key: string; label: string; connectedTo: string; count: number }>;
  /** Holdings that already agree with the platform. */
  unchanged: number;
  notes: string[];
}

/** Answers to questions: the id of the matching holding, or `new`. */
export type UpdateAnswers = Record<string, string>;

type Region = 'CA' | 'US' | 'IN' | 'other' | null;

const REGION_BY_EXCHANGE: Record<string, Region> = {
  TSE: 'CA', CVE: 'CA', NEOE: 'CA', CNSX: 'CA',
  NASDAQ: 'US', NYSE: 'US', AMEX: 'US', NYSEARCA: 'US', NYSEAMERICAN: 'US', BATS: 'US',
  NSE: 'IN', BOM: 'IN',
};

const regionOf = (exchange?: string): Region => (exchange ? REGION_BY_EXCHANGE[exchange] ?? 'other' : null);
const plainSymbol = (symbol: string) => symbol.trim().toUpperCase().replace(/[-\s/]/g, '.');
const plainName = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export const same = (left: number, right: number) => Math.abs(left - right) <= 1e-6 * Math.max(1, Math.abs(left), Math.abs(right));

/** What the platform calls this holding. Saved with the match, so an answer is only needed once. */
export function getStatementIds(holding: StatementHolding): string[] {
  const ids: string[] = [];
  if (holding.isin) ids.push(`isin:${holding.isin.toUpperCase()}`);
  if (holding.amfi) ids.push(`amfi:${holding.amfi}`);
  if (holding.symbol) ids.push(`symbol:${plainSymbol(holding.symbol)}:${regionOf(holding.exchange) ?? holding.currency}`);
  if (ids.length === 0) ids.push(`name:${plainName(holding.name)}`);
  return ids;
}

type Match = 'sure' | 'maybe' | 'no';

export function compare(asset: Asset, holding: StatementHolding): Match {
  const ids = getStatementIds(holding);
  // An ISIN names one security. Two different ones on record are two different holdings.
  const savedIsin = asset.statementIds?.find((id) => id.startsWith('isin:'));
  if (savedIsin && holding.isin) return ids.includes(savedIsin) ? 'sure' : 'no';
  if (asset.statementIds?.some((id) => ids.includes(id))) return 'sure';

  const ticker = asset.ticker?.trim().toUpperCase() ?? '';
  if (holding.amfi && ticker.startsWith('AMFI:')) return ticker === `AMFI:${holding.amfi}` ? 'sure' : 'no';
  if (ticker && holding.symbol && !isIndianFundTicker(ticker)) {
    const listing = parseListing(ticker);
    if (plainSymbol(listing?.symbol ?? ticker) !== plainSymbol(holding.symbol)) {
      // Bombay lists by number, so `BOM:500325` and `RELIANCE` can still be one company.
      return /^\d+$/.test(listing?.symbol ?? '') ? compareNames(asset, holding) : 'no';
    }
    const assetRegion = listing ? regionOf(listing.exchange) : isBareIndianSymbol(ticker, asset.country) ? 'IN' : null;
    const region = regionOf(holding.exchange);
    if (assetRegion && region) return assetRegion === region ? 'sure' : 'no';
    const currency = assetRegion ? getExpectedQuoteCurrencies(ticker, asset.country)?.[0] : asset.currency;
    return currency === holding.currency ? 'sure' : 'maybe';
  }
  return compareNames(asset, holding);
}

const FILLER = new Set(['the', 'inc', 'ltd', 'limited', 'corp', 'corporation', 'company', 'co', 'plc', 'fund', 'plan', 'etf', 'class', 'shares', 'units', 'of', 'and', 'option']);
const words = (name: string) => plainName(name).split(' ').filter((word) => word && !FILLER.has(word));

function compareNames(asset: Asset, holding: StatementHolding): Match {
  const name = plainName(asset.name);
  const isUnlisted = !asset.ticker?.trim() || isIndianFundTicker(asset.ticker);
  if (isUnlisted && (name === plainName(holding.name) || (holding.symbol && plainSymbol(asset.name) === plainSymbol(holding.symbol)))) {
    return asset.currency === holding.currency ? 'sure' : 'maybe';
  }
  const left = new Set(words(asset.name));
  const right = new Set(words(holding.name));
  // "Direct" and "Regular", or "Growth" and "IDCW", are different funds however alike the rest is.
  for (const [one, two] of [['direct', 'regular'], ['growth', 'idcw'], ['growth', 'dividend']]) {
    if ((left.has(one) && right.has(two)) || (left.has(two) && right.has(one))) return 'no';
  }
  const shared = [...left].filter((word) => right.has(word)).length;
  return shared >= 2 && shared / Math.min(left.size, right.size) >= 0.75 ? 'maybe' : 'no';
}

export function isCash(asset: Asset) {
  return !asset.ticker?.trim() && /\b(cash|liquid|savings|chequing)\b/i.test(`${asset.name} ${asset.assetClass}`) && !/\betf\b/i.test(asset.name);
}

/** The platform's holding as a new Nexus row, filed next to this account's other holdings. */
function toAsset(holding: StatementHolding, account: StatementAccount, statement: Statement, owner: UpdateOwner, siblings: Asset[], now: number): Asset {
  const sibling = mostCommon(siblings.map((asset) => asset.assetClass));
  const country: Asset['country'] = siblings[0]?.country ?? (holding.currency === 'INR' ? 'India' : 'Canada');
  const base = {
    id: crypto.randomUUID(),
    name: holding.name,
    currency: holding.currency,
    owner: owner.label,
    country,
    assetClass: sibling ?? (account.kind && account.kind !== 'NON_REGISTERED' ? account.kind : holding.kind === 'cash' ? 'Cash' : country === 'India' ? 'Equity' : 'Stocks'),
    holdingPlatform: siblings.find((asset) => asset.holdingPlatform)?.holdingPlatform ?? statement.platform,
    // A registered account is in the type above.
    ...(account.kind === 'NON_REGISTERED' ? { accountType: 'Non-registered' } : {}),
    statementIds: getStatementIds(holding),
    lastUpdated: now,
  };
  if (holding.kind === 'cash') {
    return { ...base, name: `Cash (${holding.currency})`, quantity: 1, costBasis: holding.quantity, currentPrice: holding.quantity, autoUpdate: false, priceAsOf: statement.asOf ?? now };
  }
  const ticker = toTicker(holding);
  const cost = holding.cost ?? (holding.price != null ? holding.price * holding.quantity : 0);
  return {
    ...base,
    ...(ticker ? { ticker } : {}),
    quantity: holding.quantity,
    costBasis: cost,
    autoUpdate: Boolean(ticker),
    ...(holding.price != null ? { currentPrice: holding.price, priceAsOf: statement.asOf ?? now } : {}),
  };
}

/** Only a ticker whose exchange is known may be priced; bare letters could be another security. */
function toTicker(holding: StatementHolding) {
  if (holding.amfi) return `AMFI:${holding.amfi}`;
  if (!holding.symbol || !holding.exchange) return undefined;
  return `${holding.exchange}:${plainSymbol(holding.symbol)}`;
}

const titleCase = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function mostCommon(values: string[]) {
  const counts = new Map<string, number>();
  values.filter(Boolean).forEach((value) => counts.set(value, (counts.get(value) ?? 0) + 1));
  return [...counts].sort((left, right) => right[1] - left[1])[0]?.[0];
}

/** Marks a cost as an estimate, or takes the mark off. The field is missing, never undefined, when it does not apply. */
export function markEstimate(asset: Asset, isEstimate: boolean): Asset {
  const { costIsEstimate: _old, ...rest } = asset;
  return isEstimate && asset.costBasis > 0 ? { ...rest, costIsEstimate: true } : rest;
}

/** A cost somebody typed is no estimate any more. Any other edit leaves the mark as it is saved. */
export const settleEditedCost = (edited: Asset, saved: Asset | undefined): Asset =>
  markEstimate(edited, Boolean(saved?.costIsEstimate) && same(edited.costBasis, saved!.costBasis));

const withoutUndefined = <T extends object>(value: T) => Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;

/** The holding with the platform's figures. The name, ticker, purchase date, notes and class stay the user's. */
function withQuantity(asset: Asset, holding: StatementHolding, quantity: number, others: Asset[], asOf: number | null, now: number) {
  const otherCost = others.reduce((sum, { costBasis }) => sum + costBasis, 0);
  const reported = holding.cost != null && holding.currency === asset.currency ? holding.cost - otherCost : null;
  const added = quantity - asset.quantity;
  const addedCost = added > 0 && holding.price != null && holding.currency === asset.currency ? added * holding.price : null;
  const average = asset.quantity ? asset.costBasis / asset.quantity : 0;
  const costEstimated = reported == null || reported < 0;
  const costBasis = !costEstimated ? reported! : addedCost != null ? asset.costBasis + addedCost : average * quantity;
  // What is left of a real total is only as good as the costs taken off it.
  const isEstimate = Boolean(asset.costIsEstimate) && (costEstimated || others.some(({ costIsEstimate }) => costIsEstimate));
  return { after: markEstimate({ ...asset, ...newPrice(asset, holding, asOf, now), quantity, costBasis, lastUpdated: now }, isEstimate), costEstimated };
}

/** A price from the file, only for holdings no price source covers. */
function newPrice(asset: Asset, holding: StatementHolding, asOf: number | null, now: number): Partial<Asset> {
  const isPriced = asset.autoUpdate && Boolean(asset.ticker?.trim());
  if (isPriced || holding.price == null || holding.currency !== asset.currency || asset.priceConversionFactor || asset.priceUnitConversionFactor) return {};
  const at = asOf ?? now;
  return (asset.priceAsOf ?? 0) > at ? {} : { currentPrice: holding.price, previousClose: undefined, priceAsOf: at };
}

export function planUpdate({ assets, statement, owner, accountKinds = {}, answers = {}, useAccounts = {}, isHere, now = Date.now() }: {
  assets: Asset[];
  statement: Statement;
  owner: UpdateOwner;
  /** The account type the user picked for an account the file does not name, by account key. */
  accountKinds?: Record<string, AccountKind>;
  answers?: UpdateAnswers;
  /** For an account a live connection also covers, by account key: whether to update it from this file too. */
  useAccounts?: Record<string, boolean>;
  /** Whether a holding is on this platform. By default its platform name decides. */
  isHere?: (asset: Asset) => boolean;
  now?: number;
}): UpdatePlan {
  const labels = new Set([owner.label, ...owner.aliases].map((label) => label.trim().toLowerCase()));
  const aliases = [statement.platform, ...statement.platformAliases].map(normalizePlatform);
  const mine = assets.filter((asset) => !asset.sourceManaged && labels.has(asset.owner.trim().toLowerCase()));
  const here = mine.filter(isHere ?? ((asset) => {
    const platform = normalizePlatform(asset.holdingPlatform ?? '');
    return platform !== '' && aliases.some((alias) => platform.includes(alias));
  }));
  const connected = assets.filter((asset) => asset.sourceManaged && asset.connectedProvider !== 'splitwise' && labels.has(asset.owner.trim().toLowerCase()));
  const homeless = mine.filter((asset) => !asset.holdingPlatform?.trim());
  const kindOf = (asset: Asset) => readAccountKind([asset.assetClass, asset.holdingPlatform, asset.name].filter(Boolean).join(' '));

  const plan: UpdatePlan = { platform: statement.platform, asOf: statement.asOf, changes: [], questions: [], unknownAccounts: [], doubleAccounts: [], unchanged: 0, notes: [...statement.warnings] };
  const used = new Set<string>();
  const asked = new Set<string>();
  const knownKinds = [...new Set(here.map(kindOf))].filter((kind): kind is AccountKind => kind !== null);
  const accounts = statement.accounts.map((account) => ({ ...account, kind: accountKinds[account.key] ?? account.kind }));
  const reportedKinds = new Set(accounts.map((account) => account.kind));
  /** The same security in two accounts of the file can only be told apart by the account. */
  const timesReported = (holding: StatementHolding, among: StatementAccount[]) => {
    const ids = getStatementIds(holding);
    return among.filter((account) => account.holdings.some((other) => other.kind === holding.kind && getStatementIds(other).some((id) => ids.includes(id)))).length;
  };

  for (const account of accounts) {
    if (account.holdings.length === 0) {
      plan.notes.push(`${account.label} is empty in this file, so nothing in it changes.`);
      continue;
    }
    // Two accounts can share a stock; when at least half of one is already here, it is likely the same account.
    const securities = account.holdings.filter((holding) => holding.kind === 'security');
    const doubles = securities.filter((holding) => connected.some((asset) => compare(asset, holding) !== 'no'));
    if (doubles.length > 0 && doubles.length * 2 >= securities.length && !useAccounts[account.key]) {
      const connectedTo = titleCase(connected[0].connectedProvider ?? 'another source');
      if (useAccounts[account.key] === undefined) plan.doubleAccounts.push({ key: account.key, label: account.label, connectedTo, count: doubles.length });
      else plan.notes.push(`${account.label} stays with ${connectedTo}, so nothing in it changes.`);
      continue;
    }
    if (account.kind === null && knownKinds.length > 1) {
      plan.unknownAccounts.push({ key: account.key, label: account.label, options: knownKinds });
      continue;
    }
    const sameKind = accounts.filter((other) => other.kind === account.kind);
    const exact = here.filter((asset) => account.kind !== null && kindOf(asset) === account.kind);
    const unsorted = here.filter((asset) => account.kind === null || kindOf(asset) === null);
    const matchedHere: Asset[] = [];
    const open: StatementHolding[] = [];

    for (const holding of mergeRows(account.holdings)) {
      const questionId = `${account.key}|${holding.kind}|${getStatementIds(holding)[0]}|${holding.currency}`;
      const fits = (asset: Asset): Match => {
        if (used.has(asset.id)) return 'no';
        if (holding.kind === 'cash') return isCash(asset) && asset.currency === holding.currency ? 'sure' : 'no';
        return isCash(asset) ? 'no' : compare(asset, holding);
      };
      const answer = answers[questionId];
      let rows = exact.filter((asset) => fits(asset) === 'sure');
      // Two accounts of one type, such as two TFSAs, cannot be told apart by type.
      if (timesReported(holding, sameKind) > 1) rows = [];
      else if (rows.length === 0 && timesReported(holding, accounts) === 1) rows = unsorted.filter((asset) => fits(asset) === 'sure');

      if (answer && answer !== 'new') rows = mine.filter((asset) => asset.id === answer && !used.has(asset.id));
      if (rows.length === 0 && answer !== 'new') {
        const candidates = [...exact, ...unsorted, ...homeless].filter((asset, index, all) => all.indexOf(asset) === index && fits(asset) !== 'no');
        if (candidates.length > 0) {
          candidates.forEach((asset) => asked.add(asset.id));
          plan.questions.push({ id: questionId, accountLabel: account.label, holding, candidates, reason: 'maybe_same' });
          continue;
        }
        if (holding.kind === 'cash' && same(holding.quantity, 0)) continue;
      }
      if (rows.length === 0) {
        open.push(holding);
        continue;
      }

      rows.forEach((asset) => used.add(asset.id));
      matchedHere.push(...rows);
      const change = holding.kind === 'cash' ? changeCash(rows, holding, statement.asOf, now) : changeSecurity(rows, holding, statement.asOf, now);
      if (change === 'single_amount') {
        plan.questions.push({ id: questionId, accountLabel: account.label, holding, candidates: rows, reason: 'single_amount' });
      } else if (change) {
        // Remembering what the platform calls it is not worth a line of its own.
        const after = { ...change.after, statementIds: [...new Set([...(change.after.statementIds ?? []), ...getStatementIds(holding)])] };
        plan.changes.push({ ...change, after, id: `change:${change.before.id}`, accountLabel: account.label, name: change.before.name, selected: true });
      } else {
        plan.unchanged += rows.length;
        const [asset] = rows;
        const ids = getStatementIds(holding);
        if (answer && holding.kind === 'security' && !ids.some((id) => asset.statementIds?.includes(id))) {
          plan.changes.push({ id: `matched:${asset.id}`, kind: 'matched', accountLabel: account.label, name: asset.name, before: asset, after: { ...asset, statementIds: [...(asset.statementIds ?? []), ...ids] }, costEstimated: false, selected: true });
        }
      }
    }

    for (const holding of open) {
      const after = toAsset(holding, account, statement, owner, matchedHere.length > 0 ? matchedHere.filter((asset) => !isCash(asset)) : exact, now);
      const costEstimated = holding.kind === 'security' && holding.cost == null;
      plan.changes.push({ id: `add:${account.key}|${holding.kind}|${getStatementIds(holding)[0]}|${holding.currency}`, kind: 'added', accountLabel: account.label, name: after.name, before: null, after, costEstimated, selected: true });
    }

    const missing = exact.filter((asset) => !used.has(asset.id) && !asked.has(asset.id) && !isCash(asset));
    if (missing.length === 0 || account.coverage === 'partial' || sameKind.length > 1) continue;
    // Most of an account vanishing at once is far likelier to be the wrong file than a sale.
    const isMostly = missing.length > 1 && missing.length > matchedHere.length;
    if (isMostly) plan.notes.push(`${missing.length} of your ${account.label} holdings are not in this file. Check it is the right file before you remove them.`);
    for (const asset of missing) {
      plan.changes.push({ id: `missing:${asset.id}`, kind: 'missing', accountLabel: account.label, name: asset.name, before: asset, after: null, costEstimated: false, selected: null });
    }
  }

  if (!reportedKinds.has(null)) {
    for (const kind of knownKinds.filter((known) => !reportedKinds.has(known))) plan.notes.push(`${kind === 'NON_REGISTERED' ? 'Your non-registered account' : kind} is not in this file, so nothing in it changes.`);
  }
  return plan;
}

/** One line per security: some platforms list each purchase separately. */
function mergeRows(holdings: StatementHolding[]) {
  const merged = new Map<string, StatementHolding>();
  for (const holding of holdings) {
    const key = `${holding.kind}|${holding.kind === 'cash' ? '' : getStatementIds(holding)[0]}|${holding.currency}`;
    const first = merged.get(key);
    merged.set(key, first ? {
      ...first,
      quantity: first.quantity + holding.quantity,
      cost: first.cost != null && holding.cost != null ? first.cost + holding.cost : undefined,
    } : holding);
  }
  return [...merged.values()];
}

type Changed = Pick<HoldingChange, 'kind' | 'costEstimated' | 'detail'> & { before: Asset; after: Asset };

export function changeSecurity(rows: Asset[], holding: StatementHolding, asOf: number | null, now: number): Changed | 'single_amount' | null {
  const total = rows.reduce((sum, asset) => sum + asset.quantity, 0);
  if (same(total, holding.quantity)) {
    const [asset] = rows;
    const price = rows.length === 1 ? newPrice(asset, holding, asOf, now) : {};
    const marked = rows.filter(({ costIsEstimate }) => costIsEstimate);
    const real = marked.length === 1 && holding.cost != null && holding.currency === marked[0].currency
      ? holding.cost - rows.reduce((sum, row) => sum + (row === marked[0] ? 0 : row.costBasis), 0) : 0;
    if (real > 0) {
      const after = markEstimate({ ...marked[0], ...price, costBasis: real, lastUpdated: now }, false);
      return { kind: price.currentPrice == null ? 'details' : 'price', before: marked[0], after, costEstimated: false, detail: 'The real cost replaces the estimate' };
    }
    if (price.currentPrice == null || same(price.currentPrice, asset.currentPrice ?? Number.NaN)) return null;
    return { kind: 'price', before: asset, after: { ...asset, ...price, lastUpdated: now }, costEstimated: false };
  }
  // The difference goes to the largest purchase; the others keep their own dates and costs.
  const largest = rows.reduce((left, right) => (right.quantity > left.quantity ? right : left));
  const quantity = largest.quantity + holding.quantity - total;
  const canPrice = largest.autoUpdate || (holding.price != null && holding.currency === largest.currency);
  // Entered as "1 × the whole amount": 145 units at that price would be 145 times too much.
  if (quantity <= 0 || (largest.quantity === 1 && !canPrice)) return 'single_amount';
  return { kind: 'quantity', before: largest, ...withQuantity(largest, holding, quantity, rows.filter((asset) => asset !== largest), asOf, now) };
}

function changeCash(rows: Asset[], holding: StatementHolding, asOf: number | null, now: number): Changed | 'single_amount' | null {
  if (rows.length > 1) return 'single_amount';
  const [asset] = rows;
  const amount = asset.currentPrice != null ? asset.quantity * asset.currentPrice : asset.costBasis;
  if (Math.abs(amount - holding.quantity) < 0.005) return null;
  const isUnits = asset.quantity !== 1 && asset.currentPrice === 1;
  const after = { ...asset, quantity: isUnits ? holding.quantity : 1, currentPrice: isUnits ? 1 : holding.quantity, costBasis: holding.quantity, previousClose: undefined, priceAsOf: asOf ?? now, lastUpdated: now };
  return { kind: 'cash', before: asset, after, costEstimated: false };
}

/** "3 quantities changed, 1 new, 1 no longer there, cash updated" */
export function describePlan(changes: HoldingChange[]): string {
  const count = (kind: ChangeKind) => changes.filter((change) => change.kind === kind).length;
  const parts = [
    count('quantity') && `${count('quantity')} ${count('quantity') === 1 ? 'quantity' : 'quantities'} changed`,
    count('added') && `${count('added')} new`,
    count('missing') && `${count('missing')} no longer there`,
    count('price') && `${count('price')} ${count('price') === 1 ? 'value' : 'values'} updated`,
    count('cash') && 'cash updated',
    count('details') && `${count('details')} ${count('details') === 1 ? 'cost' : 'costs'} updated`,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : 'Nothing has changed';
}

/** Whether anything went up, so new money may have gone in. */
export function mayBeNewMoney(changes: HoldingChange[]) {
  return changes.some(({ kind, before, after }) => {
    if (kind === 'added') return true;
    if (!before || !after) return false;
    return kind === 'cash' ? amountOf(after) > amountOf(before) : kind === 'quantity' && after.quantity > before.quantity;
  });
}

const amountOf = (asset: Asset | null) => (asset ? asset.quantity * (asset.currentPrice ?? (asset.quantity ? asset.costBasis / asset.quantity : 0)) : 0);

/** What was bought less what was sold, by currency, at the current price. A price move alone counts for nothing. */
export function netBought(changes: HoldingChange[]): Partial<Record<Asset['currency'], number>> {
  const net: Partial<Record<Asset['currency'], number>> = {};
  for (const { kind, before, after } of changes) {
    const asset = after ?? before;
    if (!asset || kind === 'price' || kind === 'matched' || kind === 'details') continue;
    const change = before && after && kind === 'quantity'
      ? amountOf({ ...after, quantity: after.quantity - before.quantity })
      : amountOf(after) - amountOf(before);
    net[asset.currency] = Math.round(((net[asset.currency] ?? 0) + change) * 100) / 100;
  }
  return net;
}

/** What the user typed for one holding: a quantity, or what the whole holding is worth now. */
export interface HandEdit {
  quantity?: number;
  value?: number;
  remove?: boolean;
}

/** Holdings updated by hand, as the same kind of changes a file gives. */
export function planByHand(assets: Asset[], edits: Record<string, HandEdit>, now = Date.now()): HoldingChange[] {
  return assets.flatMap((asset): HoldingChange[] => {
    const edit = edits[asset.id];
    if (!edit) return [];
    const base = { id: `hand:${asset.id}`, accountLabel: asset.assetClass, name: asset.name, before: asset, costEstimated: false, selected: true };
    if (edit.remove) return [{ ...base, kind: 'missing', after: null }];
    const quantity = edit.quantity ?? asset.quantity;
    const isMoved = !same(quantity, asset.quantity);
    const average = asset.quantity ? asset.costBasis / asset.quantity : 0;
    const added = quantity - asset.quantity;
    const costBasis = !isMoved ? asset.costBasis : added > 0 ? asset.costBasis + added * (asset.currentPrice ?? average) : average * quantity;
    const isValued = edit.value != null && quantity > 0 && !(asset.currentPrice != null && Math.abs(edit.value - quantity * asset.currentPrice) < 0.005);
    if (!isMoved && !isValued) return [];
    const price = isValued ? { currentPrice: edit.value! / quantity, previousClose: undefined, priceAsOf: now } : {};
    if (isCash(asset)) return [{ ...base, kind: 'cash', after: { ...asset, ...price, quantity, costBasis: edit.value ?? costBasis, lastUpdated: now } }];
    return [{ ...base, kind: isMoved ? 'quantity' : 'price', costEstimated: isMoved, after: { ...asset, ...price, quantity, costBasis, lastUpdated: now } }];
  });
}

/** What one applied update did, so it can be taken back. */
export interface UpdateUndo {
  appliedAt: number;
  steps: Array<{ before: Asset | null; after: Asset | null }>;
  /** From a backup, which can change every field and not only what a statement says. */
  isWhole?: boolean;
}

export class StaleUpdateError extends Error {
  constructor() {
    super('These holdings changed while you were looking at the preview. Open the file again to see the current changes.');
    this.name = 'StaleUpdateError';
  }
}

const isUntouched = (saved: Asset | undefined, expected: Asset) =>
  Boolean(saved) && same(saved!.quantity, expected.quantity) && same(saved!.costBasis, expected.costBasis) && (!isCash(expected) || saved!.currentPrice === expected.currentPrice);

/** Enough of an update to take it back later, without a second copy of every holding. */
export function trimUndo({ appliedAt, steps }: UpdateUndo): UpdateUndo {
  const trim = (asset: Asset, other: Asset | null) => withoutUndefined({
    id: asset.id, name: asset.name, assetClass: asset.assetClass, quantity: asset.quantity, costBasis: asset.costBasis,
    ...(asset.ticker ? { ticker: asset.ticker } : {}), ...(asset.currentPrice != null ? { currentPrice: asset.currentPrice } : {}),
    ...(other ? changedFields(other, asset) : {}),
  }) as Asset;
  return { appliedAt, steps: steps.map(({ before, after }) => (!after ? { before, after } : { before: before && trim(before, after), after: trim(after, before) })) };
}

/** The fields an update may write. Everything else on the saved row wins, so a price fetched meanwhile survives. */
function changedFields(before: Asset, after: Asset): Partial<Asset> {
  const fields = ['quantity', 'costBasis', 'costIsEstimate', 'unitsAsOf', 'currentPrice', 'previousClose', 'priceAsOf', 'lastUpdated', 'statementIds', 'purchaseDate', 'comments', 'accountType', 'holdingPlatform', 'ticker', 'autoUpdate'] as const;
  return Object.fromEntries(fields.filter((field) => before[field] !== after[field]).map((field) => [field, after[field]]));
}

/** Applies the ticked changes to the holdings as saved now; all of them, or none. */
export function applyUpdate(saved: Asset[], changes: HoldingChange[], now = Date.now()): { assets: Asset[]; undo: UpdateUndo } {
  const byId = new Map(saved.map((asset) => [asset.id, asset]));
  const steps: UpdateUndo['steps'] = [];
  for (const { before, after } of changes) {
    if (before) {
      const current = byId.get(before.id);
      if (!isUntouched(current, before)) throw new StaleUpdateError();
      if (after) {
        const next = withoutUndefined({ ...current!, ...changedFields(before, after) });
        byId.set(before.id, next);
        steps.push({ before: current!, after: next });
      } else {
        byId.delete(before.id);
        steps.push({ before: current!, after: null });
      }
    } else if (after && !byId.has(after.id)) {
      byId.set(after.id, after);
      steps.push({ before: null, after });
    }
  }
  return { assets: [...byId.values()], undo: { appliedAt: now, steps } };
}

/** The same content, whatever the order of the fields. A field without a value counts as missing. */
export function isSame(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object' || Array.isArray(left) !== Array.isArray(right)) return false;
  return Object.keys({ ...left, ...right }).every((field) => isSame(left[field as keyof typeof left], right[field as keyof typeof right]));
}

/** What goes back, field by field: one that changed again since, such as a price or a note, stays. */
function takeBackFields(current: Asset, before: Asset, after: Asset): Asset {
  const fields = Object.keys({ ...before, ...after }) as Array<keyof Asset>;
  const back = fields.filter((field) => !isSame(before[field], after[field]) && isSame(current[field], after[field]));
  return withoutUndefined({ ...current, ...Object.fromEntries(back.map((field) => [field, before[field]])) });
}

/** Takes an update back. A holding edited since then keeps the edit and is counted in `kept`. */
export function undoUpdate(saved: Asset[], undo: UpdateUndo): { assets: Asset[]; kept: number } {
  const byId = new Map(saved.map((asset) => [asset.id, asset]));
  let kept = 0;
  for (const { before, after } of undo.steps) {
    if (!after) {
      if (before && !byId.has(before.id)) byId.set(before.id, before);
      continue;
    }
    const current = byId.get(after.id);
    if (!current) continue;
    if (!isUntouched(current, after)) kept += 1;
    else if (before && undo.isWhole) byId.set(before.id, takeBackFields(current, before, after));
    else if (before) {
      const back = changedFields(after, before);
      // A symbol that was corrected since stays.
      if (current.ticker !== after.ticker) for (const field of ['ticker', 'autoUpdate'] as const) delete back[field];
      byId.set(before.id, withoutUndefined({ ...current, ...back }));
    }
    else byId.delete(after.id);
  }
  return { assets: [...byId.values()], kept };
}
