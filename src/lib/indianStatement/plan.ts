import type { Asset } from '../../store/db';
import { isIndianFundTicker, parseListing } from '../exchanges';
import { changeSecurity, compare, isCash, markEstimate, mostCommon } from '../holdingsUpdate';
import type { HoldingChange } from '../holdingsUpdate';
import { getPlatform, INDIAN_STATEMENT, INDIAN_STATEMENT_ID } from '../platforms';
import { SPREADSHEET_ID } from '../sources';
import type { Person, SourceRecord } from '../sources';
import type { StatementHolding } from '../statements/types';
import type { CasHolding, CasStatement } from './types';
import { rupees } from './types';

/**
 * Compares an Indian statement with what Nexus holds. A statement covers every broker, so a holding is looked for
 * among everything Indian that a person has, by ISIN. What cannot be told for certain is asked.
 */
export const LEAVE_OUT = 'leave-out';
export interface CasOption { value: string; label: string }
export interface CasQuestion {
  id: string;
  /** `same`: a saved holding looks like it. `place`: it is saved, but the statement does not say which one it is. */
  reason: 'same' | 'place';
  person: string;
  name: string;
  units: number;
  where: string;
  options: CasOption[];
  /** The only saved holding that looks like it. */
  suggested?: string;
}
/** The statement's cost differs from the saved one, which stays unless the user picks the other. */
export interface CasCost { id: string; name: string; where: string; saved: number; stated: number; isAfterChange: boolean }
export interface CasPlan {
  changes: HoldingChange[];
  questions: CasQuestion[];
  costs: CasCost[];
  unchanged: number;
  notes: string[];
  /** The labels of those whose holdings were compared, so that only they count as up to date. */
  updated: string[];
}

interface Line { isin: string; name: string; kind: CasHolding['kind']; units: number; price?: number; value: number; cost?: number; symbol?: string; label: string; place: string; placeName: string; isFolio: boolean }
interface Group { id: string; name: string; rows: Asset[] }

/** Brokers print their legal names, which are not what people call them. */
const BROKERS: Array<[RegExp, string]> = [[/zerodha/i, 'Zerodha'], [/groww|nextbillion/i, 'Groww'], [/upstox|rksv/i, 'Upstox'], [/phonepe/i, 'PhonePe']];
const placeOf = (broker = '') => BROKERS.find(([pattern]) => pattern.test(broker))?.[1] ?? (broker || INDIAN_STATEMENT);

const plain = (text: string) => text.trim().toLowerCase();
const sameUnits = (left: number, right: number) => Math.abs(left - right) <= 0.0005;
const unitsOf = (items: Array<{ units: number }>) => items.reduce((sum, { units }) => sum + units, 0);
const quantityOf = (rows: Asset[]) => rows.reduce((sum, { quantity }) => sum + quantity, 0);
const show = (units: number) => units.toLocaleString('en-CA', { maximumFractionDigits: 4 });
const codeOf = (asset: Asset) => asset.statementIds?.find((id) => id.startsWith('isin:'))?.slice(5) ?? /^AMFI:(IN[A-Z0-9]{10})$/i.exec(asset.ticker?.trim() ?? '')?.[1].toUpperCase();
const isFund = (asset: Asset) => isIndianFundTicker(asset.ticker ?? '') || Boolean(codeOf(asset)?.startsWith('INF')) || /mutual/i.test(asset.assetClass);
const isListed = (asset: Asset) => ['NSE', 'BOM'].includes(parseListing(asset.ticker ?? '')?.exchange ?? '') || Boolean(codeOf(asset));
const toHolding = (line: Line): StatementHolding => ({
  kind: 'security', name: line.name, isin: line.isin, quantity: line.units, currency: 'INR',
  ...(line.symbol ? { symbol: line.symbol, exchange: 'NSE' } : {}), ...(line.price ? { price: line.price } : {}),
});

/** `TCS` for Tata Consultancy Services, `HDFCBANK` for HDFC Bank: the letters come in the same order. */
function isShortFor(symbol: string, name: string) {
  const letters = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  const short = symbol.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (short.length < 2 || short[0] !== letters[0]) return false;
  let at = 0;
  return [...short].every((letter) => (at = letters.indexOf(letter, at) + 1) > 0);
}

/** Words that many funds share say nothing about which one it is. */
const COMMON = new Set(['direct', 'regular', 'growth', 'idcw', 'dividend', 'option', 'plan', 'fund', 'cap', 'india', 'indian', 'limited', 'ltd']);
const ownWords = (name: string) => name.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 1 && !COMMON.has(word));

function looksLike(asset: Asset, line: Line) {
  // A folio holds funds only, and a company is no fund.
  if (codeOf(asset) || (line.isFolio ? isListed(asset) : line.kind !== 'fund' && isIndianFundTicker(asset.ticker ?? ''))) return false;
  if (compare(asset, toHolding(line)) !== 'no' && ownWords(asset.name).some((word) => ownWords(line.name).includes(word))) return true;
  const isPriceClose = Boolean(asset.currentPrice && line.price) && Math.abs(asset.currentPrice! / line.price! - 1) < 0.3;
  if (sameUnits(asset.quantity, line.units) && asset.quantity !== 1 && (isPriceClose || !Number.isInteger(asset.quantity))) return true;
  const symbol = asset.ticker && !isIndianFundTicker(asset.ticker) ? parseListing(asset.ticker)?.symbol ?? asset.ticker : '';
  return isPriceClose && isShortFor(symbol, line.name);
}

function toGroups(rows: Asset[]): Group[] {
  const groups = new Map<string, Group>();
  for (const row of rows) {
    const { id, name } = getPlatform(row.holdingPlatform ?? '');
    const group = groups.get(id) ?? { id, name: id ? name : 'No place named', rows: [] };
    group.rows.push(row);
    groups.set(id, group);
  }
  return [...groups.values()];
}

/** Only the first name, or the whole one, and only when it fits one person. Two joint holders are always asked. */
export function suggestPerson(holder: string, people: Person[]): string | undefined {
  if (/ and /.test(holder)) return undefined;
  const words = plain(holder).split(/\s+/);
  const fits = people.filter(({ name }) => !name.includes('@') && (plain(name) === plain(holder) || plain(name).split(/\s+/).every((word) => words.includes(word))));
  return fits.length === 1 ? fits[0].label : undefined;
}

/** When something this statement would change was last brought up to date, if that is later than the statement. */
export function findNewerUpdate(statement: CasStatement, records: SourceRecord[], people: Person[]): SourceRecord | undefined {
  const places = new Set([INDIAN_STATEMENT_ID, ...statement.accounts.map(({ broker }) => getPlatform(placeOf(broker)).id)]);
  const labels = new Set(people.flatMap(({ aliases }) => aliases.map(plain)));
  const dayOf = (record: SourceRecord) => record.asOf ?? record.updatedAt ?? 0;
  return records
    .filter((record) => record.platformId === SPREADSHEET_ID || (places.has(record.platformId) && labels.has(plain(record.owner))))
    .filter((record) => dayOf(record) - statement.asOf > 86_400_000)
    .sort((left, right) => dayOf(right) - dayOf(left))[0];
}

export function planIndianStatement({ assets, statement, people, holders, answers = {}, useCosts = {}, now = Date.now() }: {
  /** The saved holdings, and those a connection brings in. */
  assets: Asset[];
  statement: CasStatement;
  people: Person[];
  /** The person's label, or `LEAVE_OUT`, for each holder of the statement. */
  holders: Record<string, string>;
  answers?: Record<string, string>;
  /** The costs to take from the statement, by the id of the cost. */
  useCosts?: Record<string, boolean>;
  now?: number;
}): CasPlan {
  const plan: CasPlan = { changes: [], questions: [], costs: [], unchanged: 0, notes: [...statement.notes], updated: [] };
  const covered = [...new Set(Object.values(holders))].flatMap((label) => people.find((person) => person.label === label) ?? []);
  let withoutSymbol = 0;
  let notCompared = 0;

  for (const person of covered) {
    const labels = new Set([person.label, ...person.aliases].map(plain));
    const own = assets.filter((asset) => labels.has(plain(asset.owner)));
    const mine = own.filter((asset) => !asset.sourceManaged && asset.currency === 'INR' && !isCash(asset));
    const isUpstoxLive = own.some((asset) => asset.sourceManaged && asset.connectedProvider === 'upstox');
    const done = new Set<string>();
    const ask = (question: Omit<CasQuestion, 'person'>) => plan.questions.push({ ...question, person: person.name });

    const lines: Line[] = [];
    for (const account of statement.accounts.filter(({ holderKey }) => holders[holderKey] === person.label)) {
      const placeName = placeOf(account.broker);
      const place = getPlatform(placeName).id;
      if (place === 'upstox' && isUpstoxLive) {
        plan.notes.push(`${account.label}: ${account.holdings.length} ${account.holdings.length === 1 ? 'holding stays' : 'holdings stay'} with the Upstox connection, so nothing in it changes.`);
        continue;
      }
      for (const holding of account.holdings) {
        const isFolio = account.type === 'folios';
        const twin = lines.find((line) => line.isin === holding.isin && line.isFolio === isFolio && (isFolio || line.label === account.label));
        if (!twin) lines.push({ ...holding, label: account.label, place, placeName, isFolio });
        else Object.assign(twin, { units: twin.units + holding.units, value: twin.value + holding.value, cost: twin.cost !== undefined && holding.cost !== undefined ? twin.cost + holding.cost : undefined });
      }
    }

    const byCode = new Map<string, Line[]>();
    for (const line of lines) byCode.set(line.isin, [...(byCode.get(line.isin) ?? []), line]);
    const sure = new Map([...byCode].map(([isin, [first]]) => {
      const rows = mine.filter((asset) => !done.has(asset.id) && (codeOf(asset) ? codeOf(asset) === isin : compare(asset, toHolding(first)) === 'sure'));
      rows.forEach(({ id }) => done.add(id));
      return [isin, rows] as const;
    }));

    const isUpdated = () => { if (!plan.updated.includes(person.label)) plan.updated.push(person.label); };
    const add = (line: Line) => {
      isUpdated();
      const siblings = own.filter((asset) => asset.country === 'India' && !isCash(asset) && (line.kind === 'fund' ? isFund(asset) : line.kind === 'stock' && isListed(asset) && !isFund(asset)));
      const ticker = line.kind === 'fund' ? `AMFI:${line.isin}` : line.symbol ? `NSE:${line.symbol}` : undefined;
      if (line.kind === 'stock' && !ticker) withoutSymbol += 1;
      const after: Asset = {
        id: crypto.randomUUID(), name: line.name, currency: 'INR', owner: person.label, country: 'India', quantity: line.units,
        assetClass: mostCommon(siblings.map(({ assetClass }) => assetClass)) ?? { fund: 'Mutual Funds', stock: 'Equity', bond: 'Bonds' }[line.kind],
        // A cost of 0 is how Nexus keeps "not known".
        costBasis: line.cost ?? 0, holdingPlatform: line.placeName, statementIds: [`isin:${line.isin}`], autoUpdate: Boolean(ticker), lastUpdated: now, unitsAsOf: statement.asOf,
        ...(ticker ? { ticker } : {}), ...(line.price ? { currentPrice: line.price, priceAsOf: statement.asOf } : {}),
      };
      plan.changes.push({ id: `add:${person.label}|${line.isin}|${line.label}`, kind: 'added', accountLabel: line.label, name: line.name, before: null, after, costEstimated: false, selected: true, ...(line.cost ? { detail: `Cost ${rupees(line.cost)}` } : { detail: 'Cost not known' }) });
    };

    const update = (rows: Asset[], matched: Line[]) => {
      const [first] = matched;
      const id = `${person.label}|${first.isin}|${rows[0].id}`;
      const accountLabel = [...new Set(matched.map(({ label }) => label))].join(', ');
      const stated = matched.every(({ cost }) => cost !== undefined) ? matched.reduce((sum, { cost }) => sum + cost!, 0) : undefined;
      const units = unitsOf(matched);
      const isSame = sameUnits(units, quantityOf(rows));
      const result = changeSecurity(rows, { ...toHolding(first), quantity: isSame ? quantityOf(rows) : units }, statement.asOf, now);
      if (result === 'single_amount') {
        plan.notes.push(`${rows[0].name} is saved as one amount, but the statement has ${show(units)} units. It stays as it is. Change it in Holdings.`);
        return;
      }
      isUpdated();
      // One row takes the difference in cost, as it takes the difference in units.
      const blank = rows.filter(({ costBasis }) => !costBasis);
      const marked = rows.filter(({ costIsEstimate }) => costIsEstimate);
      const target = result?.before ?? (blank.length === 1 ? blank[0] : marked.length === 1 ? marked[0] : rows.reduce((left, right) => (right.quantity > left.quantity ? right : left)));
      const others = rows.reduce((sum, row) => sum + (row === target ? 0 : row.costBasis), 0);
      const isOthersKnown = rows.every((row) => row === target || (row.costBasis > 0 && !row.costIsEstimate));
      const share = stated !== undefined && isOthersKnown && stated - others > 0 ? stated - others : undefined;
      const isUnknown = !target.costBasis;
      const kept = isUnknown ? 0 : result?.after.costBasis ?? target.costBasis;
      const isOther = share !== undefined && !isUnknown && Math.abs(share - kept) > 1;
      const wasEstimate = Boolean(target.costIsEstimate);
      if (isOther && !wasEstimate) plan.costs.push({ id, name: rows[0].name, where: accountLabel, saved: kept + others, stated: stated!, isAfterChange: !isSame });
      const takesStated = share !== undefined && (isUnknown || wasEstimate || !isOther || Boolean(useCosts[id]));
      // Units changed, and neither the user nor the statement says what the present ones cost.
      const isEstimate = !takesStated && !isUnknown && (!isSame || wasEstimate);
      // Rounding in the statement is no other cost.
      const costBasis = takesStated && (isUnknown || isOther) ? share : kept;
      const detail = takesStated
        ? isUnknown ? `Cost filled in: ${rupees(stated!)}` : wasEstimate ? `Real cost ${rupees(stated!)} replaces the estimate` : isOther ? `Cost ${rupees(kept + others)} becomes ${rupees(stated!)}` : undefined
        : isEstimate && !isSame ? `Cost ${rupees(kept + others)}, an estimate because the units changed` : undefined;
      const code = `isin:${first.isin}`;
      const withCode = (row: Asset) => ({ ...row, statementIds: [...new Set([...(row.statementIds ?? []), code])] });
      // An edit made here after the statement's day, or a newer statement, says more about the same units.
      const knownOn = (row: Asset) => Math.max(row.unitsAsOf ?? 0, row.autoUpdate ? 0 : row.lastUpdated ?? 0);
      const isNews = (row: Asset) => statement.asOf > knownOn(row);
      const withDay = (row: Asset) => (isNews(row) ? { ...withCode(row), unitsAsOf: statement.asOf } : withCode(row));
      const hasNewCost = costBasis !== target.costBasis || isEstimate !== wasEstimate;
      if (result || hasNewCost) {
        plan.changes.push({
          id: `change:${target.id}`, kind: result?.kind ?? 'details', accountLabel, name: target.name, before: target, costEstimated: isEstimate && !isSame, selected: true,
          after: markEstimate({ ...withCode(result?.after ?? target), costBasis, lastUpdated: now, unitsAsOf: isSame ? Math.max(statement.asOf, knownOn(target)) : statement.asOf }, isEstimate), ...(detail ? { detail } : {}),
        });
      } else plan.unchanged += 1;
      for (const row of rows) {
        if ((row === target && (result || hasNewCost)) || (row.statementIds?.includes(code) && !isNews(row))) continue;
        plan.changes.push({ id: `matched:${row.id}`, kind: 'matched', accountLabel, name: row.name, before: row, after: withDay(row), costEstimated: false, selected: true });
      }
    };

    for (const [isin, all] of byCode) {
      let rows = sure.get(isin)!;
      const [first] = all;
      if (rows.length === 0) {
        const candidates = mine.filter((asset) => !done.has(asset.id) && looksLike(asset, first));
        // Several purchases of one holding are one choice.
        const choices = new Map<string, Asset[]>();
        for (const asset of candidates) {
          const key = `${getPlatform(asset.holdingPlatform ?? '').id}|${asset.ticker?.trim() || plain(asset.name)}`;
          choices.set(key, [...(choices.get(key) ?? []), asset]);
        }
        const id = `same|${person.label}|${isin}`;
        const picked = [...choices.values()].find(([asset]) => asset.id === answers[id]);
        if (picked) {
          rows = picked;
          rows.forEach((asset) => done.add(asset.id));
        } else if (choices.size > 0 && answers[id] !== 'new') {
          candidates.forEach((asset) => done.add(asset.id));
          const options = [...choices.values()].map((same) => ({ value: same[0].id, label: `${same[0].name}, ${show(quantityOf(same))}${same[0].holdingPlatform ? `, ${getPlatform(same[0].holdingPlatform).name}` : ''}` }));
          ask({ id, reason: 'same', name: first.name, units: unitsOf(all), where: [...new Set(all.map(({ label }) => label))].join(', '), options: [...options, { value: 'new', label: 'No, it is new' }], ...(options.length === 1 ? { suggested: options[0].value } : {}) });
          continue;
        }
      }
      if (rows.length === 0) {
        all.forEach(add);
        continue;
      }
      if (sameUnits(unitsOf(all), quantityOf(rows))) {
        update(rows, all);
        continue;
      }
      let left = all;
      let groups = toGroups(rows);
      for (const line of all) {
        const group = groups.find(({ id }) => id === line.place);
        if (!group || left.filter(({ place }) => place === line.place).length > 1) continue;
        update(group.rows, [line]);
        left = left.filter((other) => other !== line);
        groups = groups.filter((other) => other !== group);
      }
      if (left.length === 0) {
        // Shown below as not in this statement.
        groups.forEach((group) => group.rows.forEach((row) => done.delete(row.id)));
        continue;
      }
      if (groups.length === 0) {
        left.forEach(add);
        continue;
      }
      const [group] = groups;
      const [line] = left;
      const isElsewhere = line.isFolio ? group.id === 'zerodha' : group.id !== '' && group.id !== line.place;
      if (left.length === 1 && groups.length === 1 && (!isElsewhere || sameUnits(line.units, quantityOf(group.rows)))) {
        update(group.rows, [line]);
        continue;
      }
      // The same holding in two places: only the user knows which one a line is.
      const picks = new Map<string, Line[]>();
      let isOpen = false;
      for (const open of left) {
        const id = `place|${person.label}|${isin}|${open.label}`;
        const answer = answers[id];
        if (!answer) {
          ask({
            id, reason: 'place', name: open.name, units: open.units, where: open.label, options: [
              ...groups.map((choice) => ({ value: `at:${choice.id}`, label: `${choice.name}, ${show(quantityOf(choice.rows))}` })),
              ...(groups.length > 1 ? [{ value: 'all', label: `All of them together, ${show(quantityOf(groups.flatMap(({ rows: saved }) => saved)))}` }] : []),
              { value: 'new', label: 'Another one, add it' }, { value: 'skip', label: 'Leave it as it is' },
            ],
          });
        }
        if (!answer || answer === 'skip') isOpen = true;
        else if (answer === 'new') add(open);
        else picks.set(answer, [...(picks.get(answer) ?? []), open]);
      }
      if (isOpen) continue;
      if (picks.has('all')) update(groups.flatMap(({ rows: saved }) => saved), [...picks.values()].flat());
      else {
        for (const choice of groups) {
          const chosen = picks.get(`at:${choice.id}`);
          if (chosen) update(choice.rows, chosen);
          else choice.rows.forEach((row) => done.delete(row.id));
        }
      }
    }

    // CAMS and KFintech know folios only: neither shares, nor funds in a demat account.
    const isRegistrar = statement.issuer === 'CAMS' || statement.issuer === 'KFintech';
    const missing = mine.filter((asset) => {
      const place = getPlatform(asset.holdingPlatform ?? '').id;
      if (done.has(asset.id) || !(isFund(asset) || (!isRegistrar && isListed(asset)))) return false;
      return !(isRegistrar && place === 'zerodha') && !(isUpstoxLive && place === 'upstox');
    });
    if (statement.problems.length > 0) notCompared += missing.length;
    else for (const asset of missing) plan.changes.push({ id: `missing:${asset.id}`, kind: 'missing', accountLabel: getPlatform(asset.holdingPlatform ?? '').name, name: asset.name, before: asset, after: null, costEstimated: false, selected: null });
  }

  const missing = plan.changes.filter(({ kind }) => kind === 'missing').length;
  if (missing > 1 && missing > plan.unchanged + plan.changes.length - missing) plan.notes.push('Most of what you have is not in this statement. Check that it is the right one before you remove anything.');
  if (notCompared > 0) plan.notes.push(`${notCompared} of your holdings ${notCompared === 1 ? 'is' : 'are'} not in what Nexus read. ${notCompared === 1 ? 'It stays' : 'They stay'}, because the statement was not read completely.`);
  if (withoutSymbol > 0) plan.notes.push(`${withoutSymbol} new ${withoutSymbol === 1 ? 'stock has' : 'stocks have'} no symbol in this statement, so ${withoutSymbol === 1 ? 'its price' : 'their prices'} will not refresh. After saving, choose Find symbols.`);
  return plan;
}
