import { cellReader, readCsv, readDate, toTable } from './table';
import { readAccountKind, readCurrency, readNumber, StatementError } from './types';
import type { AccountKind, Statement, StatementPayment, StatementTrade } from './types';

/**
 * Wealthsimple's list of activity ("activities-export"), read for dividends, purchases and sales. Wealthsimple does not publish the
 * columns; these are the ones other people's files have, so a missing one is reported rather than guessed.
 */
const isHeader = (cells: string[]) => cells.includes('activity type') && cells.includes('net cash amount');
export const isWealthsimpleActivity = (lines: string[][]) => toTable(lines, isHeader) !== null;

const DAYS = ['transaction_date', 'effective_date', 'effective_at', 'process_date'];
const NEEDED = ['account_id', 'activity_type', 'symbol', 'currency', 'net_cash_amount'];
const DRIP_DAYS = 7;
const DAY = 86_400_000;
const word = (text: string) => text.toLowerCase().replace(/[^a-z]/g, '');

export function readWealthsimpleActivity(text: string): Statement {
  const table = toTable(readCsv(text), isHeader);
  if (!table) throw new StatementError('This is not a Wealthsimple list of activity.');
  const names = new Set(table.headers.map((header) => header.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_')));
  const missing = [...NEEDED, ...(DAYS.some((name) => names.has(name)) ? [] : [DAYS[0]])].filter((name) => !names.has(name));
  if (missing.length > 0) throw new StatementError(`Wealthsimple seems to have changed this file: ${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} missing. Nothing was read.`);
  const cell = cellReader(table.headers);
  const warnings: string[] = [];
  const payments: StatementPayment[] = [];
  const reinvestments: Array<{ accountKey: string; symbol: string; day: string; amount: number }> = [];
  const firstDays = new Map<string, string>();
  const unread = new Map<string, number>();
  const kinds = new Map<string, AccountKind | null>();
  const trades: StatementTrade[] = [];
  const hasUnits = names.has('quantity');
  let crypto = 0;
  let last = '';

  for (const row of table.rows) {
    const type = word(cell(row, 'activity_type'));
    const sub = word(cell(row, 'activity_sub_type'));
    if (!type) continue;
    // The day as written. A time in the evening is not moved to the next day.
    const day = cell(row, ...DAYS).match(/^\d{4}-\d{2}-\d{2}/)?.[0];
    const accountKey = cell(row, 'account_id') || cell(row, 'account_type');
    const symbol = cell(row, 'symbol');
    const name = cell(row, 'name') || symbol;
    const isDividend = type === 'dividend' || sub === 'dividend';
    const isTax = ['tax', 'nonresidenttax'].includes(type) || sub === 'nrt';
    if (!day || readDate(day) === null) {
      if (isDividend || isTax) warnings.push(`A dividend of ${name || 'one holding'} has no date Nexus can read. It was left out.`);
      continue;
    }
    if (accountKey && (firstDays.get(accountKey) ?? '9') > day) firstDays.set(accountKey, day);
    if (day > last) last = day;
    if (accountKey && !kinds.get(accountKey)) kinds.set(accountKey, readAccountKind(cell(row, 'account_type')));
    const readTrade = () => {
      const side = type === 'trade' ? sub : type;
      const units = readNumber(cell(row, 'quantity'));
      const currency = readCurrency(cell(row, 'currency'));
      const settled = cell(row, 'settlement_date').match(/^\d{4}-\d{2}-\d{2}/)?.[0];
      const base = { accountKey, accountKind: readAccountKind(cell(row, 'account_type')), day, ...(settled ? { settled } : {}), symbol, name };
      if (/^(buy|sell|drip)$/.test(side)) {
        const [net, price, commission] = [readNumber(cell(row, 'net_cash_amount')), readNumber(cell(row, 'unit_price')), readNumber(cell(row, 'commission') || '0')];
        const fee = Math.abs(commission ?? 0);
        const byPrice = units && price ? Math.abs(units * price) : null;
        const gross = net ? Math.abs(net) + (side === 'sell' ? fee : -fee) : byPrice;
        // Two amounts that do not fit can mean two currencies in one line.
        const fits = byPrice === null || (gross !== null && Math.abs(byPrice - gross) <= Math.max(0.05, byPrice * 0.02));
        if (!units || !currency || commission === null || gross === null || gross <= 0 || !fits) warnings.push(`A trade of ${symbol} on ${day} ${fits ? 'could not be read' : 'has a price that does not fit its amount'}. It was left out; add it by hand.`);
        else trades.push({ ...base, kind: side as 'buy' | 'sell' | 'drip', currency, units: Math.abs(units), amount: Math.round(gross * 1e4) / 1e4, ...(fee ? { fee } : {}) });
      } else if (units && currency && type !== 'dividend' && sub !== 'dividend') {
        const note = [cell(row, 'activity_type'), cell(row, 'activity_sub_type')].filter(Boolean).join(', ').slice(0, 120);
        trades.push({ ...base, kind: /transfer|journal/.test(`${type} ${sub}`) ? 'move' : 'event', currency, units, note });
      }
    };
    if (hasUnits && symbol && accountKey) {
      if (/crypto/i.test(cell(row, 'account_type'))) crypto += /^(trade|buy|sell)$/.test(type) ? 1 : 0;
      else readTrade();
    }
    const amount = readNumber(cell(row, 'net_cash_amount'));
    if (sub === 'drip' || type === 'drip') {
      if (amount !== null && symbol) reinvestments.push({ accountKey, symbol, day, amount: Math.abs(amount) });
      continue;
    }
    if (!isDividend && !isTax) {
      if (/divid|distribution/.test(`${type} ${sub}`) && !/noncash/.test(type)) unread.set(cell(row, 'activity_type'), (unread.get(cell(row, 'activity_type')) ?? 0) + 1);
      continue;
    }
    // Tax without a security was taken from interest.
    if (isTax && !symbol) continue;
    const currency = readCurrency(cell(row, 'currency'));
    if (amount === null || !currency || !name || !accountKey) {
      warnings.push(`A dividend of ${name || 'one holding'} on ${day} could not be read. It was left out.`);
      continue;
    }
    if (amount === 0) continue;
    payments.push({ kind: isTax ? 'tax' : 'dividend', accountKey, accountKind: readAccountKind(cell(row, 'account_type')), day, currency, amount, ...(symbol ? { symbol } : {}), name });
  }
  if (!last) throw new StatementError('This list of activity has nothing in it.');
  if (!hasUnits) warnings.push('This file has no column "quantity", so Nexus read no purchases or sales from it.');
  if (crypto > 0) warnings.push(`${crypto} ${crypto === 1 ? 'trade' : 'trades'} of crypto ${crypto === 1 ? 'was' : 'were'} left out. Nexus works out no average cost for it.`);

  let unmatched = 0;
  for (const { accountKey, symbol, day, amount } of reinvestments) {
    const paid = payments.filter((payment) => payment.kind === 'dividend' && !payment.reinvested && payment.accountKey === accountKey && payment.symbol === symbol && payment.amount >= amount - 0.01
      && Math.abs(Date.parse(day) - Date.parse(payment.day)) <= DRIP_DAYS * DAY).sort((left, right) => Math.abs(left.amount - amount) - Math.abs(right.amount - amount))[0];
    if (paid) paid.reinvested = true;
    else unmatched += 1;
  }
  if (unmatched > 0) warnings.push(`${unmatched} ${unmatched === 1 ? 'purchase' : 'purchases'} with a reinvested dividend ${unmatched === 1 ? 'has' : 'have'} no dividend in this file, so nothing was counted for ${unmatched === 1 ? 'it' : 'them'}.`);
  for (const [type, count] of unread) warnings.push(`${count} ${count === 1 ? 'line' : 'lines'} of the kind "${type}" ${count === 1 ? 'was' : 'were'} left out, because Nexus does not know what it is.`);
  if (payments.some(({ day }) => new Date(Date.parse(day) + DAY).getUTCDate() === 1)) {
    warnings.push('Wealthsimple can date a payment one day early. Nexus keeps the date in the file, so one on the last day of a month may belong to the next.');
  }
  const asOfLine = table.loose.find((line) => /as of/i.test(line));
  // The day as printed there, whatever the time zone.
  const to = asOfLine?.match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? last;
  const from = [...firstDays.values()].sort()[0];
  return {
    platform: 'Wealthsimple', platformAliases: ['wealthsimple'], asOf: null, accounts: [], hasNoHoldings: true, warnings,
    dividends: { payments, periods: [...firstDays.keys()].map((accountKey) => ({ accountKey, from, to: to > last ? to : last })), isStartUnknown: true },
    ...(hasUnits ? { trades: { trades, periods: [...firstDays.keys()].map((accountKey) => ({ accountKey, accountKind: kinds.get(accountKey) ?? null, from, to: to > last ? to : last })) } } : {}),
  };
}
