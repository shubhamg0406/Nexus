import { parseListing } from '../exchanges';
import { getPlatform } from '../platforms';
import { readAccountKind } from '../statements/types';
import type { AccountKind, StatementCurrency } from '../statements/types';
import { at, filled, findTables, heading } from '../tables/detect';
import { applyAnswers, columnChoices, sampleRows, stillOpen } from '../tables/questions';
import type { Answers } from '../tables/questions';
import type { FoundTable, SheetCell, SheetTab, TableSchema } from '../tables/types';
import { cellText, dateOrder, isBlank, key, readDate, readNumber } from '../tables/values';
import type { TabInfo, Workbook } from './xlsx';

/** Finds the tabs that list holdings, and reads every row as one purchase. */
export type HoldingField = 'purchaseDate' | 'owner' | 'name' | 'platform' | 'ticker' | 'type' | 'account' | 'quantity' | 'purchasePrice' | 'cost'
  | 'ratio' | 'currentPrice' | 'currentValue' | 'updatedAt' | 'status' | 'notes' | 'currency';

const SCHEMA: TableSchema<HoldingField> = {
  rules: [
    ['quantity', /^(qty|quantity|units|shares|no\.? of (shares|units)|number of (shares|units))$/, 10],
    ['name', /^(holding|asset|security|stock|fund|scheme|investment|company) ?(name)?$/, 9], ['name', /^(name|description)$/, 7],
    ['ticker', /^(ticker|symbol|google finance( name| ticker| symbol)?|stock symbol|trading symbol|scrip)$/, 10],
    ['owner', /^(owner|member|person|holder|account holder|held by|investor|belongs to)$/, 10],
    ['platform', /^(platform|broker|brokerage|institution|bank|held at|holding platform|where)$/, 10],
    ['type', /^(type|asset (class|type)|class|category|investment type)$/, 9],
    ['account', /^(account|account type|account name)$/, 9],
    ['purchaseDate', /^((avg |average )?(purchase|buy|bought|acquired|investment) ?(date|on)?|date (of purchase|bought|purchased))$/, 9], ['purchaseDate', /^date$/, 5],
    ['purchasePrice', /^((avg|average) )?(purchase|buy|cost) price( per unit)?$|^(avg|average) (cost|price)$/, 10],
    ['cost', /^(purchase|buy|invested|cost|book) (value|amount)$|^(total )?(cost|cost basis|book cost)$|^(invested|amount invested|total invested)$/, 10],
    ['currentPrice', /^(current|market|latest|last|live) price$|^(nav|current nav|ltp)$/, 10], ['currentPrice', /^price$/, 5],
    ['currentValue', /^(current|market|latest|present) (value|amount)$/, 10], ['currentValue', /^(value|balance)$/, 5],
    ['ratio', /^(conversion|cdr|share)( ratio| factor| rate)$|^ratio$/, 10],
    ['updatedAt', /^(last )?updated?( at| on| date)?$|^(as of|as at|price date|valuation date)$/, 9],
    ['status', /^(status|state)$/, 9],
    ['notes', /^(notes?|comments?|remarks?)$/, 9],
    ['currency', /^(currency|ccy|us or cad|currency flag)$/, 10],
  ],
  kinds: { quantity: 'number', purchasePrice: 'number', cost: 'number', currentPrice: 'number', currentValue: 'number', ratio: 'number', purchaseDate: 'date', updatedAt: 'date' },
  anchors: ['quantity'],
  listStart: /^(purchase date|owner|holding name|name|ticker|symbol)$/,
  rowNeeds: [['name', 'ticker'], ['quantity', 'currentValue', 'cost']],
  required: ['quantity', 'name', 'owner'],
  fallbacks: [],
};

const NEVER_OPENED = /\b(tax|taxes|pay|payslips?|paystubs?|payroll|salary|salaries|slips?|t4a?|t5|form 16|itr|dashboard|summary|overview|report|history|historical|room|ledger|transactions?|txns?|trades?|orders?|log|expenses?|budget|income|bills?)\b/i;
const OLD_COPY = /\b(old|archived?|backup|copy|template|sample|test)\b/i;
const plainTitle = (title: string) => title.replace(/[_\-./]+/g, ' ');

export interface HoldingsTab { info: TabInfo; title: string; hidden: boolean; isSuggested: boolean }

const MATCHES = (field: HoldingField, label: string) => SCHEMA.rules.some(([name, pattern]) => name === field && pattern.test(label));

/** Going by the headings alone: a list of what is held names it, counts it and values it. A list of trades also says buy or sell. */
function looksLikeHoldings(tab: SheetTab) {
  return tab.rows.some((_, row) => {
    const labels = filled(tab, row, { firstColumn: 0, lastColumn: tab.rows[row].length - 1 }).map(({ cell }) => heading(cell));
    const has = (...fields: HoldingField[]) => fields.some((field) => labels.some((label) => MATCHES(field, label)));
    if (labels.some((label) => /^(action|side|buy ?\/ ?sell|transaction( type| date| id)?|trade date|order( id| type)?)$/.test(label))) return false;
    return has('quantity') && has('name', 'ticker') && has('currentPrice', 'currentValue') && has('owner', 'platform', 'cost', 'purchasePrice');
  });
}

/** Tabs named after taxes, pay and the like are never opened. For the others only the first rows are read to decide. */
export async function findHoldingsTabs(workbook: Workbook): Promise<HoldingsTab[]> {
  const found: HoldingsTab[] = [];
  for (const info of workbook.tabs) {
    if (NEVER_OPENED.test(plainTitle(info.title))) continue;
    if (!looksLikeHoldings(await workbook.peek(info, 12))) continue;
    found.push({ info, title: info.title, hidden: info.hidden, isSuggested: !info.hidden && !OLD_COPY.test(plainTitle(info.title)) });
  }
  // When the only tabs are hidden ones, one of them is still likelier than none.
  return found.length > 0 && !found.some((tab) => tab.isSuggested) ? found.map((tab) => ({ ...tab, isSuggested: true })) : found;
}

/** One row of the sheet: one purchase, in the sheet's own words and currency. */
export interface Lot {
  tab: string;
  /** As the sheet numbers it. */
  row: number;
  owner: string;
  name: string;
  platform: string;
  ticker: string;
  country: 'India' | 'Canada';
  /** Of `cost` and `price`. Money owed is negative, as in the sheet. */
  currency: StatementCurrency;
  accountType: AccountKind | null;
  /** What "Type" says it is, when that is not an account type. */
  assetClass: string;
  quantity: number;
  /** For all of it. */
  cost: number | null;
  /** For one unit. */
  price: number | null;
  /** The sheet's own Current Value, for its totals. A row in U.S. dollars shows this in Canadian dollars. */
  shown: { amount: number; currency: StatementCurrency };
  purchaseDate: string;
  priceAsOf: number | null;
  notes: string;
  /** Money itself, such as a balance, and not something that has a price. */
  isCash: boolean;
  /** Why it stays out of Nexus's totals, or empty. */
  leftOut: string;
}

export interface SheetProblem { tab: string; row: number; name: string; reason: string }

export type SheetQuestion =
  | { id: string; kind: 'column'; tab: string; field: HoldingField; choices: Array<{ column: number; label: string }>; samples: string[][] }
  | { id: string; kind: 'currency'; tab: string; count: number; example: string }
  | { id: string; kind: 'cash'; tab: string; name: string; account: string };

export interface SheetAnswers {
  /** By tab title. */
  columns?: Record<string, Answers<HoldingField>['columns']>;
  /** The currency of U.S. listings on a tab that does not say, by tab title. */
  usCurrency?: Record<string, StatementCurrency>;
  /** For amounts in a registered account that could be cash or a fund, by question. */
  cash?: Record<string, 'cash' | 'fund'>;
}

export interface SheetReading { lots: Lot[]; problems: SheetProblem[]; questions: SheetQuestion[]; notes: string[] }

const US_EXCHANGES = new Set(['NASDAQ', 'NYSE', 'AMEX', 'NYSEARCA', 'NYSEAMERICAN', 'BATS']);
const SOLD = /\b(sold|closed|exited|redeemed|matured|withdrawn|transferred|inactive)\b/i;
const CREDIT_CARD = /\bcredit ?cards?\b/i;
const CASH = /\b(cash|savings|chequing|checking|splitwise)\b/i;
const FUND = /\b(funds?|etfs?|index|gics?|bonds?|equity|equities|growth|balanced|portfolio|shares?|stocks?|trust|term deposit)\b/i;
const NOT_COUNTED = /\b(not|never|don['’]?t|do not|isn['’]?t|aren['’]?t|no longer)\b[^.;]{0,24}\b(count(ed)?|includ(e|ed)|part of)\b|\b(excluded?|ignored?) (from|in)\b|^\s*(exclude|ignore)d?\b/i;

/**
 * Dates day first, always. Sheets set to U.S. style turn a typed 05/09/2025 into 9 May and leave 25/09/2025
 * as text; a column with both holds swapped dates, so those are swapped back.
 */
function dateReader(table: FoundTable<HoldingField>, column: number | undefined) {
  const none = { read: () => '', swapped: 0, unclear: 0 };
  if (column === undefined) return none;
  const cells: SheetCell[] = [];
  for (let row = table.firstRow; row <= table.lastRow; row += 1) { const cell = at(table.tab, row, column); if (cell && !isBlank(cell)) cells.push(cell); }
  const orders = cells.filter((cell) => !cell.date && typeof cell.value === 'string').map((cell) => dateOrder(cellText(cell)));
  const typedDayFirst = orders.includes('day');
  const typedMonthFirst = orders.includes('month');
  const real = cells.filter((cell) => cell.date && !cell.isDayFirst);
  const isSwapped = typedDayFirst && real.length > 0 && real.every((cell) => Number(cell.date!.slice(8)) <= 12);
  const result = {
    swapped: 0, unclear: 0,
    read: (cell: SheetCell | undefined): string => {
      if (!cell || isBlank(cell)) return '';
      if (cell.date) {
        if (!isSwapped || cell.isDayFirst || cell.date.slice(5, 7) === cell.date.slice(8)) return cell.date;
        result.swapped += 1;
        return `${cell.date.slice(0, 4)}-${cell.date.slice(8)}-${cell.date.slice(5, 7)}`;
      }
      // Somebody also typed dates month first here, so this one could be either.
      if (typedMonthFirst && dateOrder(cellText(cell)) === 'either') { result.unclear += 1; return ''; }
      return readDate(cell, { dayFirst: true }, true);
    },
  };
  return result;
}

const typedCurrency = (cell: SheetCell | undefined): StatementCurrency | null => {
  if (cell?.currency) return cell.currency;
  const text = typeof cell?.value === 'string' ? cell.value : '';
  return /₹|\bINR\b|\bRs\b/i.test(text) ? 'INR' : /US\$|\bUSD\b/i.test(text) ? 'USD' : /\bCA?\$|\bCAD\b/i.test(text) ? 'CAD' : null;
};

/** "TFSA" is an account, "Gold" is what is held, and "Stocks (used)" says it no longer counts. */
export function splitType(text: string): { accountType: AccountKind | null; assetClass: string; isUsed: boolean } {
  const isUsed = /\(\s*(used|spent|sold|gone|closed)\s*\)/i.test(text);
  const bare = text.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  const accountType = readAccountKind(bare);
  const rest = accountType ? bare.replace(/\b(tfsa|rrsp|fhsa|resp|rdsp|rrif|lira|lrsp|non[- ]registered|personal|margin|taxable|individual|joint|corporate|account)\b/gi, ' ').replace(/^[\s\-–/,:]+|[\s\-–/,:]+$/g, '').replace(/\s+/g, ' ') : bare;
  return { accountType, assetClass: rest, isUsed };
}

function readTable(table: FoundTable<HoldingField>, answers: SheetAnswers, reading: SheetReading) {
  const { tab } = table;
  const columns = applyAnswers(table.columns, { columns: answers.columns?.[tab.title] }, SCHEMA);
  const answered = answers.columns?.[tab.title] ?? {};
  const choices = columnChoices(table).filter(({ column }) => !Object.values(columns).includes(column));
  for (const field of stillOpen(table, columns)) {
    // A tab with tickers can do without names.
    if (answered[field] === -1 || (field === 'name' && columns.ticker !== undefined)) continue;
    reading.questions.push({ id: `column:${tab.title}:${field}`, kind: 'column', tab: tab.title, field, choices, samples: sampleRows(table, choices) });
  }
  if (reading.questions.some((question) => question.tab === tab.title)) return;

  const cell = (row: number, field: HoldingField) => (columns[field] === undefined ? undefined : at(tab, row, columns[field]!));
  const text = (row: number, field: HoldingField) => cellText(cell(row, field));
  const purchased = dateReader(table, columns.purchaseDate);
  const updated = dateReader(table, columns.updatedAt);
  const isIndian = /\bindia\b/i.test(plainTitle(tab.title)) || (!/\bcanad/i.test(tab.title) && Array.from({ length: Math.min(50, table.lastRow - table.firstRow + 1) }, (_, index) => table.firstRow + index)
    .some((row) => [cell(row, 'cost'), cell(row, 'currentValue'), cell(row, 'currentPrice')].some((money) => typedCurrency(money) === 'INR')));
  const unsettled: string[] = [];
  // Amounts in Canadian dollars, except where a rate says the prices are in U.S. dollars.
  const hasRates = columns.ratio !== undefined;

  for (let row = table.firstRow; row <= table.lastRow; row += 1) {
    const ticker = text(row, 'ticker').toUpperCase().replace(/\s+/g, '');
    const written = text(row, 'name');
    if ((!written && !ticker) || /^((grand|sub) ?)?totals?\b/i.test(written)) continue;
    const quantity = readNumber(cell(row, 'quantity'));
    const purchasePrice = readNumber(cell(row, 'purchasePrice'));
    const amounts = { cost: readNumber(cell(row, 'cost')), price: readNumber(cell(row, 'currentPrice')), value: readNumber(cell(row, 'currentValue')) };
    const name = written || ticker;
    if (quantity === null && purchasePrice === null && Object.values(amounts).every((number) => number === null)) {
      // A heading inside the list, or a row somebody started.
      if (text(row, 'owner') || text(row, 'platform')) reading.problems.push({ tab: tab.title, row: row + 1, name, reason: 'has no quantity or value' });
      continue;
    }
    const { accountType, assetClass, isUsed } = splitType(text(row, 'type'));
    const status = text(row, 'status');
    const notes = text(row, 'notes');
    const isSold = SOLD.test(status);
    if (!isSold && quantity === 0) { reading.problems.push({ tab: tab.title, row: row + 1, name, reason: 'has a quantity of 0' }); continue; }
    if (!isSold && quantity !== null && quantity < 0) { reading.problems.push({ tab: tab.title, row: row + 1, name, reason: 'has a quantity below 0' }); continue; }
    // The ratio is today's U.S. to Canadian dollar rate. With one, the prices are in U.S. dollars and the values are not.
    const ratio = isIndian ? null : readNumber(cell(row, 'ratio'));
    const rate = ratio !== null && ratio > 0 && ratio !== 1 ? ratio : null;
    const ownCost = amounts.cost !== null ? amounts.cost / (rate ?? 1) : null;
    const ownValue = amounts.value !== null ? amounts.value / (rate ?? 1) : null;
    // Property, gold and provident funds are one thing worth an amount.
    const unitsFromCost = ownCost !== null && purchasePrice ? ownCost / purchasePrice : null;
    const unitsFromValue = ownValue !== null && amounts.price ? ownValue / amounts.price : null;
    const units = quantity ?? unitsFromCost ?? unitsFromValue ?? 1;
    const paid = purchasePrice !== null ? purchasePrice * units : null;
    // The sheet converts an old cost at today's rate, so in U.S. dollars only the purchase price counts.
    const cost = rate ? paid : ownCost ?? paid;
    const price = rate ? amounts.price ?? (ownValue !== null ? ownValue / units : null) : ownValue !== null ? ownValue / units : amounts.price;

    const listing = parseListing(ticker);
    const isUs = Boolean(listing && US_EXCHANGES.has(listing.exchange));
    const named = /^(us|usd)$/i.test(text(row, 'currency')) ? 'USD' : /^(ca|cad)$/i.test(text(row, 'currency')) ? 'CAD' : /^inr$/i.test(text(row, 'currency')) ? 'INR' : null;
    const seen = rate ? 'USD' : named ?? typedCurrency(cell(row, 'currentValue')) ?? typedCurrency(cell(row, 'cost')) ?? typedCurrency(cell(row, 'currentPrice'));
    let currency: StatementCurrency = seen ?? (isIndian ? 'INR' : 'CAD');
    if (!seen && !isIndian && isUs && !hasRates) {
      currency = answers.usCurrency?.[tab.title] ?? 'CAD';
      if (!isSold) unsettled.push(ticker);
    }
    const owner = text(row, 'owner');
    const platform = text(row, 'platform');
    const isCard = !ticker && CREDIT_CARD.test(`${name} ${assetClass}`);
    const kind = isCard ? null : accountType ?? readAccountKind(`${text(row, 'account')} ${platform}`);
    const isAmount = !ticker && !isCard && (units === 1 || price === 1);
    let isCash = isAmount && (CASH.test(`${name} ${assetClass}`) || isGenericName(name, platform));
    if (isAmount && !isCash && !isSold && !isUsed && kind && kind !== 'NON_REGISTERED' && !isIndian && !FUND.test(`${name} ${assetClass}`)) {
      const id = `cash:${tab.title}|${key(owner)}|${kind}|${key(name)}`;
      if (answers.cash?.[id]) isCash = answers.cash[id] === 'cash';
      else if (!reading.questions.some((question) => question.id === id)) reading.questions.push({ id, kind: 'cash', tab: tab.title, name, account: [owner, kind].filter(Boolean).join(', ') });
    }
    const day = updated.read(cell(row, 'updatedAt'));
    reading.lots.push({
      tab: tab.title, row: row + 1, owner, name, platform, ticker, country: isIndian ? 'India' : 'Canada', currency,
      accountType: kind, assetClass: isCard ? 'Credit Card' : assetClass, quantity: units, cost, price, isCash,
      shown: { amount: amounts.value ?? (price !== null ? price * units : cost ?? 0) * (rate ?? 1), currency: rate ? 'CAD' : currency },
      purchaseDate: purchased.read(cell(row, 'purchaseDate')), priceAsOf: day ? Date.parse(`${day}T12:00:00`) : null, notes,
      leftOut: isSold ? `Marked “${status}”` : isUsed ? `Type is “${text(row, 'type')}”` : NOT_COUNTED.test(notes) ? 'Its note says it is not counted' : '',
    });
  }
  if (unsettled.length > 0 && !answers.usCurrency?.[tab.title]) reading.questions.push({ id: `currency:${tab.title}`, kind: 'currency', tab: tab.title, count: unsettled.length, example: unsettled[0] });
  const swapped = purchased.swapped + updated.swapped;
  const unclear = purchased.unclear + updated.unclear;
  if (swapped > 0) reading.notes.push(`${tab.title}: the spreadsheet had stored ${swapped} ${swapped === 1 ? 'date' : 'dates'} month first. Nexus read ${swapped === 1 ? 'it' : 'them'} day first, like the rest of the column.`);
  if (unclear > 0) reading.notes.push(`${tab.title}: ${unclear} ${unclear === 1 ? 'date' : 'dates'} could be day first or month first, so ${unclear === 1 ? 'it was' : 'they were'} left out.`);
}

export function readHoldings(tabs: SheetTab[], answers: SheetAnswers = {}): SheetReading {
  const reading: SheetReading = { lots: [], problems: [], questions: [], notes: [] };
  for (const tab of tabs) {
    const tables = findTables(tab, SCHEMA);
    if (tables.length === 0) reading.notes.push(`${tab.title}: no holdings could be read.`);
    for (const table of tables) readTable(table, answers, reading);
  }
  return reading;
}

/** "Wealthsimple" written as the name of a holding says where it is, not what it is. */
export const isPlatformName = (name: string, platform: string) => {
  const known = getPlatform(name);
  return Boolean(platform.trim()) && (key(name) === key(platform) || (known.id !== '' && known.id === getPlatform(platform).id && key(name).split(' ').length <= 2));
};

/** A name that only says where the money is: "Cash", "TFSA", "Wealthsimple". Splitwise is a balance with other people. */
export const isGenericName = (name: string, platform: string) =>
  /^(cash|cad|usd|balance|cash balance|(cad|usd|canadian|u\.?s\.?)( dollars?)? cash|cash \(?(cad|usd)\)?|tfsa|rrsp|fhsa|resp)$/i.test(name.trim()) || (isPlatformName(name, platform) && !/splitwise/i.test(name));
