import { cellReader, readCsv, readDate, toTable } from './table';
import { readAccountKind, readCurrency, readExchange, readNumber, StatementError } from './types';
import type { Statement, StatementAccount, StatementCurrency } from './types';

/** Files with no reader of their own: Nexus suggests what each column is and the user confirms it. */
export type ColumnRole = 'name' | 'symbol' | 'quantity' | 'price' | 'cost' | 'averageCost' | 'currency' | 'isin' | 'account' | 'exchange';

/** Column header by role. */
export type ColumnMapping = Partial<Record<ColumnRole, string>>;

/** Exact names first, in the order they should win. */
const SYNONYMS: Record<ColumnRole, string[]> = {
  symbol: ['symbol', 'ticker', 'trading symbol', 'tradingsymbol', 'instrument', 'stock symbol', 'scrip'],
  name: ['name', 'description', 'security description', 'security name', 'stock name', 'scheme name', 'company name', 'company', 'security', 'fund name'],
  quantity: ['quantity', 'qty', 'units', 'shares', 'quantity available', 'balance units', 'holding quantity', 'total quantity', 'no of shares'],
  price: ['last price', 'market price', 'current price', 'closing price', 'ltp', 'previous closing price', 'price', 'nav', 'current nav'],
  cost: ['cost basis total', 'total cost', 'book value', 'book cost', 'cost basis', 'invested value', 'invested amount', 'buy value', 'total cost basis'],
  averageCost: ['average cost', 'average price', 'avg cost', 'avg price', 'avg cost', 'average buy price', 'average cost basis', 'average cost price', 'buy average'],
  currency: ['currency', 'market currency', 'ccy', 'trading currency'],
  isin: ['isin', 'isin code'],
  account: ['account number', 'account name', 'account', 'account type', 'account no'],
  exchange: ['exchange', 'market', 'mic'],
};

const key = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function isHeader(cells: string[]) {
  const has = (role: ColumnRole) => cells.some((cell) => SYNONYMS[role].includes(cell));
  return has('quantity') && (has('symbol') || has('name') || has('isin'));
}

export function readColumns(text: string): { headers: string[]; suggested: ColumnMapping } {
  const lines = readCsv(text);
  const table = toTable(lines, isHeader) ?? toTable(lines, (cells) => cells.filter(Boolean).length >= 3);
  if (!table) throw new StatementError('This file has no table of holdings in it.');
  const suggested: ColumnMapping = {};
  for (const role of Object.keys(SYNONYMS) as ColumnRole[]) {
    const match = SYNONYMS[role].map((name) => table.headers.find((header) => key(header) === name)).find(Boolean);
    if (match) suggested[role] = match;
  }
  return { headers: table.headers.filter(Boolean), suggested };
}

export function readWithColumns(text: string, mapping: ColumnMapping, options: { platform: string; currency: StatementCurrency }): Statement {
  if (!mapping.quantity || !(mapping.symbol || mapping.name || mapping.isin)) {
    throw new StatementError('Choose the column with the quantity, and the one with the symbol or name.');
  }
  const wanted = Object.values(mapping).map((header) => key(header));
  const table = toTable(readCsv(text), (cells) => wanted.every((header) => cells.includes(header)));
  if (!table) throw new StatementError('The chosen columns are not in this file.');
  const read = cellReader(table.headers);
  const cell = (row: string[], role: ColumnRole) => (mapping[role] ? read(row, mapping[role]) : '');
  const accounts = new Map<string, StatementAccount>();
  const warnings: string[] = [];

  for (const row of table.rows) {
    const symbol = cell(row, 'symbol').replace(/\*+$/, '');
    const name = cell(row, 'name') || symbol || cell(row, 'isin');
    if (/^(grand )?(sub)?\s?total\b/i.test(name || row.find(Boolean) || '')) continue;
    const accountName = cell(row, 'account');
    const accountKey = accountName || options.platform;
    if (!accounts.has(accountKey)) {
      const digits = accountName.replace(/[^A-Za-z0-9]/g, '');
      const isNumber = (digits.match(/\d/g) ?? []).length >= 4;
      accounts.set(accountKey, { key: accountKey, label: isNumber ? `Account ending ${digits.slice(-4)}` : accountName || options.platform, kind: readAccountKind(accountName), holdings: [], coverage: 'unknown' });
    }
    const account = accounts.get(accountKey)!;
    const quantity = readNumber(cell(row, 'quantity'));
    const currencyText = cell(row, 'currency');
    const currency = currencyText ? readCurrency(currencyText) : options.currency;
    if (!name || quantity === null || quantity < 0 || !currency) {
      account.coverage = 'partial';
      warnings.push(`${name || 'One row'} could not be read, so it was skipped.`);
      continue;
    }
    if (quantity === 0) continue;
    const price = readNumber(cell(row, 'price'));
    const average = readNumber(cell(row, 'averageCost'));
    const cost = readNumber(cell(row, 'cost')) ?? (average !== null ? average * quantity : null);
    const isin = cell(row, 'isin').toUpperCase();
    account.holdings.push({
      kind: 'security',
      name,
      ...(symbol ? { symbol } : {}),
      exchange: readExchange(cell(row, 'exchange')),
      ...(/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(isin) ? { isin } : {}),
      quantity,
      currency,
      ...(price !== null ? { price } : {}),
      ...(cost !== null ? { cost } : {}),
    });
  }
  if (![...accounts.values()].some((account) => account.holdings.length > 0)) throw new StatementError('No holdings could be read from this file. Check the chosen columns.');
  const asOf = table.loose.map(readDate).find((date) => date !== null) ?? null;
  return { platform: options.platform, platformAliases: [], asOf, accounts: [...accounts.values()], warnings };
}
