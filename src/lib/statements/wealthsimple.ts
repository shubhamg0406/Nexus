import { cellReader, readCsv, readDate, toTable } from './table';
import { readAccountKind, readCurrency, readExchange, readNumber, StatementError } from './types';
import type { Statement, StatementAccount, StatementHolding } from './types';

/**
 * Wealthsimple's "Holdings report (CSV)". Wealthsimple does not publish the columns; these are the ones
 * open-source readers have seen, so a missing one is reported rather than guessed.
 */
export function isWealthsimple(lines: string[][]) {
  return toTable(lines, isHeader) !== null;
}

const isHeader = (cells: string[]) => cells.includes('account type') && cells.includes('position direction') && cells.includes('quantity');

export function readWealthsimple(text: string): Statement {
  const table = toTable(readCsv(text), isHeader);
  if (!table) throw new StatementError('This is not a Wealthsimple holdings report. In Documents, choose "Holdings report (CSV)".');
  const cell = cellReader(table.headers);
  const accounts = new Map<string, StatementAccount>();
  const warnings: string[] = [];

  for (const row of table.rows) {
    const type = cell(row, 'Account Type');
    const key = cell(row, 'Account Number') || cell(row, 'Account Name') || type;
    const name = cell(row, 'Name') || cell(row, 'Symbol');
    if (!accounts.has(key)) {
      const kind = readAccountKind(type) ?? readAccountKind(cell(row, 'Account Name'));
      accounts.set(key, { key, label: cell(row, 'Account Name') || type || 'Account', kind, holdings: [], coverage: 'full' });
    }
    const account = accounts.get(key)!;
    const quantity = readNumber(cell(row, 'Quantity'));
    const currency = readCurrency(cell(row, 'Market Price Currency', 'Market Value Currency', 'Book Value Currency (Market)'));
    const direction = cell(row, 'Position Direction').toUpperCase();
    if (quantity === null || quantity < 0 || !currency || (direction && direction !== 'LONG')) {
      account.coverage = 'partial';
      warnings.push(direction === 'SHORT' ? `${name} is a short position, which Nexus cannot update. It was skipped.` : `${name || 'One row'} could not be read, so it was skipped.`);
      continue;
    }
    account.holdings.push(toHolding(cell, row, name, quantity, currency));
  }
  if (accounts.size === 0) throw new StatementError('This holdings report has no holdings in it.');
  const asOfLine = table.loose.find((line) => /as of/i.test(line));
  return {
    platform: 'Wealthsimple',
    platformAliases: ['wealthsimple'],
    asOf: asOfLine ? readDate(asOfLine) : null,
    accounts: [...accounts.values()],
    warnings,
  };
}

function toHolding(cell: ReturnType<typeof cellReader>, row: string[], name: string, quantity: number, currency: StatementHolding['currency']): StatementHolding {
  const type = cell(row, 'Security Type').toUpperCase();
  if (/CASH|CURRENCY/.test(type) && !/CRYPTO/.test(type)) return { kind: 'cash', name: 'Cash', quantity, currency };
  const price = readNumber(cell(row, 'Market Price'));
  const value = readNumber(cell(row, 'Market Value'));
  // "Book Value (CAD)" is in Canadian dollars even for U.S. shares, so it only fits Canadian ones.
  const cost = readNumber(cell(row, 'Book Value (Market)')) ?? (currency === 'CAD' ? readNumber(cell(row, 'Book Value (CAD)')) : null);
  const isListed = !/OPTION|CRYPTO/.test(type);
  const symbol = cell(row, 'Symbol');
  // An option is quoted per share but held per contract, so its value says more than its price.
  const unitPrice = value !== null && quantity > 0 ? value / quantity : price;
  return {
    kind: 'security',
    name,
    ...(symbol ? { symbol } : {}),
    ...(isListed ? { exchange: readExchange(cell(row, 'MIC'), cell(row, 'Exchange')) } : {}),
    quantity,
    currency,
    ...(unitPrice !== null ? { price: unitPrice } : {}),
    ...(cost !== null ? { cost } : {}),
  };
}
