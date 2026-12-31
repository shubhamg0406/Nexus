import type { Asset } from '../store/db';
import { compare } from './holdingsUpdate';
import { daysApart, idsOf, isTyped, netOf, placeOf } from './dividends';
import type { Dividend, DividendPeriod } from './dividends';
import type { Statement, StatementHolding, StatementPayment } from './statements/types';
import { readAccountKind } from './statements/types';

/** The same one? A file's payment beside a saved one it looks like. */
export interface DividendQuestion { incoming: Dividend; saved: Dividend }

export interface DividendPlan {
  /** New for certain. */
  fresh: Dividend[];
  questions: DividendQuestion[];
  /** In the file and here already. */
  known: number;
  periods: DividendPeriod[];
}

/** Short codes that say nothing about what they were made of. */
export function code(text: string) {
  const parts = [0x811c9dc5, 0x9e3779b9].map((start) => {
    let hash = start;
    for (let index = 0; index < text.length; index += 1) hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
    hash ^= hash >>> 15;
    hash = Math.imul(hash, 0x85ebca6b);
    return ((hash ^ (hash >>> 13)) >>> 0).toString(36).padStart(7, '0');
  });
  return parts.join('');
}
/** One of about 47,000: enough to tell a household's accounts apart, too few to work the number out. */
export const accountCode = (key: string) => code(`account|${key}`).slice(-3);

const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const securityOf = ({ isin, symbol, name }: StatementPayment) => (symbol || isin || plain(name)).toUpperCase();
const sameMoney = (left: number, right: number) => Math.abs(left - right) < 0.005;
/** A typed date is often a few days off. */
const TYPED_DAYS = 5;

export function planDividends({ statement, saved, assets, owner, platformId, isHere }: {
  statement: Statement;
  saved: Dividend[];
  /** With the ones the same update adds. */
  assets: Asset[];
  owner: { label: string; aliases: string[] };
  platformId: string;
  isHere: (asset: Asset) => boolean;
}): DividendPlan {
  const { payments = [], periods = [] } = statement.dividends ?? {};
  const labels = new Set([owner.label, ...owner.aliases].map((label) => label.trim().toLowerCase()));
  const isTheirs = (label: string) => labels.has(label.trim().toLowerCase());
  const mine = assets.filter((asset) => isTheirs(asset.owner));
  const known = new Set(saved.flatMap(idsOf));

  const seen = new Map<string, number>();
  const lines = payments.map((payment) => {
    const account = accountCode(payment.accountKey);
    // Made from the code, so that the id gives no way to the account number either.
    const key = [account, payment.kind, payment.day, payment.currency, securityOf(payment), payment.amount.toFixed(2)].join('|');
    // Two equal payments on one day are two payments.
    const count = (seen.get(key) ?? 0) + 1;
    seen.set(key, count);
    return { payment, account, id: `${platformId}:${account}:${code(`${key}|${count}`)}` };
  });
  const inFile = new Set(lines.map(({ id }) => id));

  const makeRecord = ({ payment, id }: typeof lines[number]): Dividend => {
    const holding = findHolding(payment, mine, isHere, statement);
    const isTax = payment.kind === 'tax';
    return {
      id, ...(holding ? { holdingId: holding.id } : {}), name: holding?.name ?? payment.name, owner: owner.label, day: payment.day, currency: payment.currency,
      amount: isTax ? 0 : payment.amount, ...(isTax ? { tax: -payment.amount } : {}), ...(payment.reinvested ? { reinvested: true } : {}),
    };
  };
  const isNew = ({ id }: { id: string }) => !known.has(id);
  const made = lines.filter((line) => line.payment.kind === 'dividend' && isNew(line)).map((line) => ({ line, record: makeRecord(line) }));
  for (const line of lines.filter((other) => other.payment.kind === 'tax' && isNew(other))) {
    const { payment } = line;
    const fits = made.filter(({ line: other, record }) => other.payment.kind === 'dividend' && other.account === line.account && record.day === payment.day && record.currency === payment.currency && securityOf(other.payment) === securityOf(payment)
      && Math.sign(record.amount) === -Math.sign(payment.amount));
    const target = fits.find(({ record }) => record.tax === undefined) ?? fits[0];
    // A later correction of the tax alone stands by itself.
    if (!target) made.push({ line, record: makeRecord(line) });
    else Object.assign(target.record, { tax: Math.round(((target.record.tax ?? 0) - payment.amount) * 100) / 100, otherIds: [...(target.record.otherIds ?? []), line.id] });
  }

  const asked = new Set<string>();
  const plan: DividendPlan = { fresh: [], questions: [], known: lines.filter((line) => line.payment.kind === 'dividend' && !isNew(line)).length, periods: [] };
  for (const { record } of made) {
    const twin = saved.find((other) => !asked.has(other.id) && isTheirs(other.owner) && !idsOf(other).some((id) => inFile.has(id)) && isLikely(record, other));
    if (twin) {
      asked.add(twin.id);
      plan.questions.push({ incoming: record, saved: twin });
    } else plan.fresh.push(record);
  }
  plan.periods = periods.map(({ accountKey, from, to }) => ({ platformId, owner: owner.label, account: accountCode(accountKey), from, to }));
  return plan;
}

/** The same payment can be a day apart in two files, and further when somebody typed it. */
export function isLikely(record: Dividend, other: Dividend) {
  if (record.currency !== other.currency || !(record.holdingId && record.holdingId === other.holdingId || plain(record.name) === plain(other.name))) return false;
  if (isTyped(record) || isTyped(other)) {
    return daysApart(record.day, other.day) <= TYPED_DAYS && [record.amount, netOf(record)].some((amount) => sameMoney(amount, other.amount) || sameMoney(amount, netOf(other)));
  }
  const [here, there] = [placeOf(record), placeOf(other)];
  if (here.platformId === there.platformId && here.account !== there.account) return false;
  return daysApart(record.day, other.day) <= 1 && sameMoney(record.amount, other.amount) && (record.amount !== 0 || sameMoney(record.tax ?? 0, other.tax ?? 0));
}

/** One payment, known from two places. A file knows more than somebody's memory, except whether it was reinvested. */
export function joinSame({ incoming, saved }: DividendQuestion): { add?: Dividend; replace?: Dividend; remove?: string } {
  if (isTyped(saved)) return { add: { ...incoming, ...(saved.reinvested ? { reinvested: true } : {}), ...(!incoming.holdingId && saved.holdingId ? { holdingId: saved.holdingId, name: saved.name } : {}) }, remove: saved.id };
  return { replace: { ...saved, otherIds: [...new Set([...(saved.otherIds ?? []), ...idsOf(incoming)])] } };
}

function findHolding(payment: StatementPayment, mine: Asset[], isHere: (asset: Asset) => boolean, statement: Statement) {
  const holding: StatementHolding = { kind: 'security', name: payment.name, ...(payment.symbol ? { symbol: payment.symbol } : {}), ...(payment.isin ? { isin: payment.isin } : {}), quantity: 1, currency: payment.currency };
  const fits = mine.filter((asset) => compare(asset, holding) === 'sure');
  const here = fits.filter(isHere);
  const kind = statement.accounts.find(({ key }) => key === payment.accountKey)?.kind ?? payment.accountKind;
  return here.find((asset) => kind && readAccountKind(`${asset.accountType ?? ''} ${asset.assetClass}`) === kind) ?? here[0] ?? fits[0];
}
