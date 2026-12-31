import type { Asset } from '../store/db';
import { getExpectedQuoteCurrencies, parseListing } from './exchanges';
import type { Valued } from './figures';
import { isCash, same } from './holdingsUpdate';
import { isDebtAssetClass } from './portfolioMetrics';
import { AVERAGE_COST_ID, BACKUP_ID, SPREADSHEET_ID } from './sources';
import type { RestorePoint } from './sources';

/**
 * Finds numbers that are probably wrong. A false alarm is worse than a missed one, so every limit is far
 * from what an ordinary holding does. What Home says elsewhere is left out here: old prices, places that
 * need an update, and holdings without a purchase price.
 */
export type CheckKind = 'worth-zero' | 'twice' | 'jump' | 'currency' | 'units' | 'cost' | 'still';

/** What somebody said is right. It counts only while the same numbers are there. Saved with the portfolio. */
export interface RightNumber { holdingId: string; kind: CheckKind; numbers: string; at: number }

/** Words, or a number that is hidden together with the amounts. */
export type Part = string | { amount: number; currency: Asset['currency'] } | { units: number };

export interface NumberCheck {
  key: string;
  kind: CheckKind;
  holding: Valued;
  title: string;
  text: Part[];
  /** The one thing that settles it. */
  fix: { do: 'edit' | 'repair' | 'open'; label: string };
  /** What `RightNumber` remembers. */
  numbers: string;
}

const DAY = 86_400_000;
/** The price of a traded holding moves within this time. */
const STILL_DAYS = 30;
/** Longer between two prices, and a large change can be an ordinary one. */
const JUMP_DAYS = 14;
const SPLITS = [2, 3, 4, 5, 6, 7, 8, 10, 15, 20, 25, 30, 40, 50];
const near = (value: number, target: number, tolerance: number) => Math.abs(value / target - 1) <= tolerance;

/** Two prices so far apart that a split or another unit is likelier than the market. */
export const isJump = (from: number, to: number) => from > 0 && to > 0 && (SPLITS.some((times) => near(from / to, times, 0.08) || near(to / from, times, 0.08)) || Math.max(from / to, to / from) > 50);

/** Kept with a price when a source answers: since when it stands still, and a jump. Neither is there on an ordinary day. */
export function notePrice(asset: Asset, price: number, asOf: number | null | undefined): Pick<Asset, 'priceSince' | 'priceJump'> {
  const { currentPrice: before, priceAsOf: since } = asset;
  if (before == null || since == null) return { priceSince: undefined, priceJump: undefined };
  if (same(before, price)) return { priceSince: asset.priceSince ?? since, priceJump: asset.priceJump };
  const isSoon = asOf != null && asOf > since && asOf - since <= JUMP_DAYS * DAY;
  return { priceSince: undefined, priceJump: isSoon && isJump(before, price) ? { from: before, to: price, since, at: asOf, units: asset.quantity } : asset.priceJump };
}

const nameDate = (at: number) => new Date(at).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' });
const plain = (text: string | undefined) => (text ?? '').trim().toLowerCase();
const hasUnits = (asset: Asset) => asset.autoUpdate || asset.quantity !== 1;
const isCrypto = (asset: Asset) => /crypto|bitcoin/i.test(asset.assetClass);
/** Its price stands still by design, or so it may. */
const isSteady = ({ name, assetClass, currentPrice = 0 }: Asset) => /money market|liquid|overnight|cash|saving|high interest|deposit|bill|bond|fixed|gold/i.test(`${name} ${assetClass}`) || [1, 10, 100, 1000].some((price) => near(currentPrice, price, 0.005));

function listingOf(asset: Asset) {
  const ticker = asset.ticker?.trim().toUpperCase();
  if (!ticker) return null;
  const listing = parseListing(ticker);
  return listing ? `${listing.exchange}:${listing.symbol}` : `${asset.country}:${ticker}`;
}
const isinOf = (asset: Asset) => asset.statementIds?.find((id) => id.startsWith('isin:'));

type Found = Omit<NumberCheck, 'key' | 'holding' | 'kind'>;
const price = (asset: Asset, amount = asset.currentPrice!): Part => ({ amount, currency: asset.currency });

function worthZero({ asset, native, price: state }: Valued): Found | null {
  if (native !== 0 || isCash(asset) || isDebtAssetClass(asset.assetClass) || asset.connectedProvider === 'splitwise') return null;
  if (asset.quantity === 0) {
    return asset.sourceManaged ? null : { title: 'It has no units', text: ['Nexus counts it as nothing. Enter the units, or delete it.'], fix: { do: 'open', label: 'Open it' }, numbers: '0 units' };
  }
  if (asset.currentPrice == null) {
    // It was just added, and its first price is on the way.
    if (asset.sourceManaged || (asset.autoUpdate && !asset.priceIssue && asset.priceFetchStatus !== 'failed' && !state.problem)) return null;
    return { title: 'It is counted as worth nothing', text: [state.problem ? `${state.problem.title}.` : 'It has no price.'], fix: asset.autoUpdate ? { do: 'repair', label: state.problem?.fix ?? 'Check the ticker' } : { do: 'edit', label: 'Enter its value' }, numbers: 'no price' };
  }
  return asset.sourceManaged ? null : { title: 'It is counted as worth nothing', text: ['Its price is 0.'], fix: asset.autoUpdate ? { do: 'repair', label: 'Check the ticker' } : { do: 'edit', label: 'Enter its value' }, numbers: 'price 0' };
}

function jumped({ asset, updatedAt }: Valued, rates: Record<string, number> | null): (Found & { kind: 'jump' | 'currency' }) | null {
  const jump = asset.priceJump;
  if (!jump || !asset.currentPrice || asset.sourceManaged || isCrypto(asset)) return null;
  // The units were changed or confirmed since, or the price came back.
  if (!same(jump.units, asset.quantity) || (updatedAt !== null && updatedAt >= jump.since) || Math.abs(Math.log(asset.currentPrice / jump.to)) > 0.5) return null;
  const times = Math.max(jump.from / jump.to, jump.to / jump.from);
  const numbers = `${jump.from} ${jump.to} ${jump.units}`;
  const start: Part[] = [`Its price went from `, price(asset, jump.from), ' to ', price(asset, jump.to), ` between ${nameDate(jump.since)} and ${nameDate(jump.at)}. `];
  const rupees = rates ? [rates.INR, rates.INR / rates.CAD] : [];
  if (times > 50) {
    const reason = rupees.some((rate) => near(times, rate, 0.12)) ? 'That is about the exchange rate of the rupee, so one of the two may be in another currency.' : near(times, 100, 0.12) ? 'That is 100 times, so one of the two may be in cents.' : 'The market rarely does that.';
    return { kind: 'currency', title: 'The price may be in another currency', text: [...start, reason], fix: { do: 'repair', label: 'Check the price' }, numbers };
  }
  const split = SPLITS.reduce((best, each) => (Math.abs(times / each - 1) < Math.abs(times / best - 1) ? each : best));
  return { kind: 'jump', title: 'This looks like a split', text: [...start, `That is what a ${jump.from > jump.to ? `${split}-for-1` : `1-for-${split}`} split looks like, and Nexus still has `, { units: asset.quantity }, ' units.'], fix: { do: 'edit', label: 'Check the units' }, numbers };
}

function strangeCost({ asset, cost }: Valued): Found | null {
  if (cost === null || !asset.currentPrice || !asset.quantity || asset.sourceManaged || isCrypto(asset) || isCash(asset)) return null;
  const { quantity, costBasis } = asset;
  const average = costBasis / quantity;
  const [down, up] = [average / asset.currentPrice, asset.currentPrice / average];
  const each: Part[] = ['You paid ', price(asset, average), ' a unit, and the price is ', price(asset), '. '];
  const found = (reason: string): Found => ({ title: 'The cost is far from the price', text: [...each, reason], fix: { do: 'edit', label: 'Check the cost' }, numbers: `${costBasis} ${quantity}` });
  if (hasUnits(asset) && quantity >= 33 && down >= 33 && near(Math.log(down), Math.log(quantity), 0.12)) return found('The total may have been multiplied by the units twice.');
  if (hasUnits(asset) && up >= 120 && up / quantity >= 0.6 && up / quantity <= 3) return found('The cost of one unit may have been entered as the total.');
  if (down >= 60) return found('The cost may be in another currency, or have a digit too many.');
  return hasUnits(asset) && up >= 500 ? found('The cost may be in another currency, or miss some digits.') : null;
}

function standsStill({ asset, price: { state } }: Valued): Found | null {
  if (state !== 'current' || !asset.priceSince || !asset.priceAsOf || isSteady(asset) || asset.priceAsOf - asset.priceSince < STILL_DAYS * DAY) return null;
  return { title: 'The price has stood still', text: ['It has been ', price(asset), ` since ${nameDate(asset.priceSince)}, though the source says it is new.`], fix: { do: 'repair', label: 'Check the ticker' }, numbers: `${asset.currentPrice}` };
}

/** The units the last update from a file or a connection gave it, as far back as Undo goes. */
function unitsStated(points: RestorePoint[]) {
  const stated = new Map<string, { units: number; at: number; place: string }>();
  for (const { at, undo } of points) {
    const { source } = undo;
    if (source.method === 'hand' || [SPREADSHEET_ID, BACKUP_ID, AVERAGE_COST_ID].includes(source.platformId)) continue;
    for (const { before, after } of undo.holdings.steps) if (after && (!before || before.quantity !== after.quantity)) stated.set(after.id, { units: after.quantity, at: source.asOf ?? at, place: source.platformName });
  }
  return stated;
}

function otherUnits({ asset }: Valued, stated: ReturnType<typeof unitsStated>): Found | null {
  const last = stated.get(asset.id);
  if (!last || !(last.units > 0) || !(asset.quantity > 0) || isCash(asset)) return null;
  const times = asset.quantity / last.units;
  // Somebody who bought or sold types that in, and it is right. Only a slipped digit is this far off.
  if (times < 5 && times > 0.1) return null;
  const { priceJump: jump } = asset;
  if (jump && near(jump.from / jump.to, times, 0.1)) return null;
  return { title: 'The units are far from the last statement', text: [`${last.place} said `, { units: last.units }, ` on ${nameDate(last.at)}, and Nexus has `, { units: asset.quantity }, '.'], fix: { do: 'edit', label: 'Check the units' }, numbers: `${last.units} ${asset.quantity}` };
}

/** The same units and cost, once more, in the same account. Two purchases in two rows differ in one of them. */
function areTwice(left: Valued, right: Valued) {
  const [one, two] = [left.asset, right.asset];
  if (!same(one.quantity, two.quantity) || one.quantity === 0 || one.currency !== two.currency || left.person !== right.person || left.platform !== right.platform || one.holdingKind !== two.holdingKind) return false;
  if (one.accountType?.trim() && two.accountType?.trim() && plain(one.accountType) !== plain(two.accountType)) return false;
  if (one.connectedAccountId && two.connectedAccountId && one.connectedAccountId !== two.connectedAccountId) return false;
  if (one.purchaseDate && two.purchaseDate && one.purchaseDate !== two.purchaseDate) return false;
  if (one.costBasis > 0 && two.costBasis > 0) return near(one.costBasis, two.costBasis, 0.005);
  // Without a cost to compare, only a number nobody buys twice by chance says it.
  return one.quantity > 10 && one.quantity % 5 !== 0;
}

/** Every number that is probably wrong, whether or not somebody said it is right. */
export function findNumbers(holdings: Valued[], { rates, points = [] }: { rates: Record<string, number> | null; points?: RestorePoint[] }): NumberCheck[] {
  const checks: NumberCheck[] = [];
  const add = (kind: CheckKind, holding: Valued, found: Found) => checks.push({ ...found, kind, holding, key: `${kind}:${holding.asset.id}` });
  const stated = unitsStated(points);

  const groups = new Map<string, Valued[]>();
  for (const holding of holdings) {
    if (isDebtAssetClass(holding.asset.assetClass)) continue;
    for (const key of [listingOf(holding.asset), isinOf(holding.asset)]) if (key) groups.set(key, [...(groups.get(key) ?? []), holding]);
  }
  const counted = new Set<string>();
  for (const group of groups.values()) {
    group.forEach((holding, index) => group.slice(0, index).forEach((other) => {
      const { asset } = holding;
      if (areTwice(holding, other)) {
        // The one Nexus can delete, and of two the one no file knows.
        const [extra, kept] = asset.sourceManaged || (asset.statementIds?.length && !other.asset.statementIds?.length && !other.asset.sourceManaged) ? [other, holding] : [holding, other];
        if (extra.asset.sourceManaged || counted.has(extra.asset.id)) return;
        counted.add(extra.asset.id);
        add('twice', extra, { title: 'It is here twice', text: [`${extra.person} has it two times at ${extra.platform}, each with `, { units: extra.asset.quantity }, ' units. If that is one holding, delete this one.'], fix: { do: 'open', label: 'Open this one' }, numbers: `${kept.asset.id} ${extra.asset.quantity}` });
      } else if (asset.currency !== other.asset.currency && asset.currentPrice && other.asset.currentPrice && near(asset.currentPrice, other.asset.currentPrice, 0.005)) {
        const expected = asset.ticker ? getExpectedQuoteCurrencies(asset.ticker, asset.country) : null;
        const [wrong, right] = expected?.includes(asset.currency) ? [other, holding] : [holding, other];
        if (wrong.asset.sourceManaged || checks.some(({ key }) => key === `currency:${wrong.asset.id}`)) return;
        add('currency', wrong, { title: 'The price may be in another currency', text: ['It is ', price(wrong.asset), ' here and ', price(right.asset), ` for ${right.person} at ${right.platform}. The same number in two currencies cannot be right.`], fix: { do: 'edit', label: 'Check the currency' }, numbers: `${wrong.asset.currency} ${right.asset.id} ${right.asset.currency}` });
      }
    }));
  }

  for (const holding of holdings) {
    const zero = worthZero(holding);
    if (zero) { add('worth-zero', holding, zero); continue; }
    const jump = jumped(holding, rates);
    const units = otherUnits(holding, stated);
    const has = (kind: CheckKind) => checks.some(({ key }) => key === `${kind}:${holding.asset.id}`);
    if (jump && !has(jump.kind)) add(jump.kind, holding, jump);
    else if (units) add('units', holding, units);
    // One mistake shows in several numbers. Only the likeliest cause is named.
    if (jump || units || has('currency')) continue;
    const cost = strangeCost(holding);
    if (cost) add('cost', holding, cost);
    const still = standsStill(holding);
    if (still) add('still', holding, still);
  }
  const size = ({ holding: { value } }: NumberCheck) => (Number.isFinite(value) ? Math.abs(value) : 0);
  return checks.sort((left, right) => size(right) - size(left));
}

const isAbout = (mark: RightNumber, { holding, kind, numbers }: NumberCheck) => mark.holdingId === holding.asset.id && mark.kind === kind && mark.numbers === numbers;

export function sortNumbers(checks: NumberCheck[], right: RightNumber[] = []) {
  const isRight = (check: NumberCheck) => right.some((mark) => isAbout(mark, check));
  return { open: checks.filter((check) => !isRight(check)), right: checks.filter(isRight) };
}

/** More than this many are never there in practice; the oldest make room. */
const MAX_RIGHT = 300;
export const markOf = ({ holding, kind, numbers }: NumberCheck, now = Date.now()): RightNumber => ({ holdingId: holding.asset.id, kind, numbers, at: now });
/** Says that a number is right, or takes that back. */
export function markNumber(saved: RightNumber[] = [], mark: RightNumber, isRight: boolean): RightNumber[] {
  const others = saved.filter(({ holdingId, kind }) => holdingId !== mark.holdingId || kind !== mark.kind);
  return isRight ? [...others, mark].slice(-MAX_RIGHT) : others;
}

const KINDS: CheckKind[] = ['worth-zero', 'twice', 'jump', 'currency', 'units', 'cost', 'still'];
/** Out of a backup. What was said here stays. */
export function missingMarks(here: RightNumber[] = [], copy: unknown): RightNumber[] {
  const marks = (Array.isArray(copy) ? copy : []).filter((mark): mark is RightNumber => typeof mark?.holdingId === 'string' && KINDS.includes(mark.kind) && typeof mark.numbers === 'string' && typeof mark.at === 'number');
  return marks.filter((mark) => !here.some(({ holdingId, kind }) => holdingId === mark.holdingId && kind === mark.kind)).map(({ holdingId, kind, numbers, at }) => ({ holdingId, kind, numbers, at }));
}
