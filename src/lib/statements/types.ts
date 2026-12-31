/** What every file reader and connection produces: the holdings one platform reports for one person. */
export type StatementCurrency = 'CAD' | 'INR' | 'USD';

export type AccountKind = 'TFSA' | 'RRSP' | 'FHSA' | 'RESP' | 'RDSP' | 'RRIF' | 'LIRA' | 'NON_REGISTERED';

export interface StatementHolding {
  kind: 'security' | 'cash';
  name: string;
  /** The platform's own symbol, without an exchange. */
  symbol?: string;
  /** A Nexus exchange code such as `TSE`; absent when the platform does not say. */
  exchange?: string;
  isin?: string;
  /** AMFI scheme code of an Indian fund. */
  amfi?: string;
  /** Units, or the amount for cash. */
  quantity: number;
  currency: StatementCurrency;
  /** Value of one unit in `currency`, contract size included. */
  price?: number;
  /** What the whole holding cost, in `currency`. */
  cost?: number;
}

export interface StatementAccount {
  /** Tells accounts in one file apart. It may hold an account number, so it is never saved. */
  key: string;
  label: string;
  kind: AccountKind | null;
  holdings: StatementHolding[];
  /**
   * `full`: the platform lists everything in this account, so what is absent is gone.
   * `unknown`: absence may only mean the file was filtered. `partial`: some rows could not be read.
   */
  coverage: 'full' | 'unknown' | 'partial';
}

/** One line of money paid for a holding, or of tax taken from it. */
export interface StatementPayment {
  kind: 'dividend' | 'tax';
  /** Never saved, like the account's own key. */
  accountKey: string;
  accountKind?: AccountKind | null;
  /** `2026-12-30`, as the file gives it. */
  day: string;
  currency: StatementCurrency;
  /** Tax that was taken is below zero, and so is a dividend that was taken back. */
  amount: number;
  symbol?: string;
  isin?: string;
  name: string;
  /** The file shows units bought with it. */
  reinvested?: boolean;
}

export interface StatementDividends {
  payments: StatementPayment[];
  /** The days the file lists in full. */
  periods: Array<{ accountKey: string; from: string; to: string }>;
  /** The file does not say on which day it starts, so the period starts with its first line. */
  isStartUnknown?: boolean;
}

/** One purchase or sale, or units that changed in a way the file only names. */
export interface StatementTrade {
  kind: 'buy' | 'sell' | 'drip' | 'move' | 'event';
  /** Never saved, like the account's own key. */
  accountKey: string;
  accountKind?: AccountKind | null;
  /** The trade date. */
  day: string;
  /** Missing when the file has none. */
  settled?: string;
  currency: StatementCurrency;
  /** Above zero, except for a move out. */
  units: number;
  /** Before fees. Missing for what is not a purchase or sale. */
  amount?: number;
  fee?: number;
  symbol?: string;
  isin?: string;
  name: string;
  /** What the file calls it. */
  note?: string;
}

export interface StatementTrades {
  trades: StatementTrade[];
  /** The days the file lists in full. */
  periods: Array<{ accountKey: string; accountKind?: AccountKind | null; from: string; to: string }>;
}

export interface Statement {
  platform: string;
  /** Lower-case names the platform goes by in Nexus. */
  platformAliases: string[];
  /** When the holdings were true; null when the file does not say. */
  asOf: number | null;
  accounts: StatementAccount[];
  /** Missing when the file has no place for dividends. Empty when it has one and lists none. */
  dividends?: StatementDividends;
  /** Missing when the file has no place for purchases and sales. */
  trades?: StatementTrades;
  /** A list of activity only. It says nothing about what is held. */
  hasNoHoldings?: boolean;
  /** Plain sentences about anything that was not read. */
  warnings: string[];
}

export class StatementError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StatementError';
  }
}

const ACCOUNT_KINDS: Array<[AccountKind, RegExp]> = [
  ['TFSA', /\btfsa\b/],
  ['RRSP', /\brrsp\b/],
  ['FHSA', /\bfhsa\b/],
  ['RESP', /\bresp\b/],
  ['RDSP', /\brdsp\b/],
  ['RRIF', /\brrif\b/],
  ['LIRA', /\b(lira|lrsp|locked in)\b/],
  ['NON_REGISTERED', /\b(non registered|personal|margin|taxable|individual|joint|corporate)\b/],
];

/** The one account type a text names. Nexus's own `TFSA/RRSP/FHSA` class names three, so it settles nothing. */
export function readAccountKind(text: string): AccountKind | null {
  const words = text.toLowerCase().replace(/[^a-z0-9]+/g, ' ');
  const found = ACCOUNT_KINDS.filter(([, pattern]) => pattern.test(words)).map(([kind]) => kind);
  const registered = found.filter((kind) => kind !== 'NON_REGISTERED');
  if (registered.length === 1) return registered[0];
  return registered.length === 0 && found.length === 1 ? found[0] : null;
}

/** `$1,234.50`, `(12.5)` and `1,23,456` as numbers; null for anything that is not one. */
export function readNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  let text = String(value ?? '').trim().replace(/\u2212/g, '-');
  const isNegative = /^\(.*\)$/.test(text);
  if (isNegative) text = text.slice(1, -1);
  text = text.replace(/^(-?)\s*(?:CA\$|US\$|C\$|CAD|USD|INR|Rs\.?|[$₹])\s*/i, '$1').replace(/\s*(?:CAD|USD|INR)$/i, '');
  if (!/^[+-]?(?:\d+|\d{1,3}(?:,\d{2,3})+)?(?:\.\d+)?$/.test(text) || !/\d/.test(text)) return null;
  const number = Number(text.replace(/,/g, ''));
  return isNegative ? -number : number;
}

export function readCurrency(value: unknown): StatementCurrency | null {
  const code = String(value ?? '').trim().toUpperCase();
  return code === 'CAD' || code === 'USD' || code === 'INR' ? code : null;
}

const EXCHANGE_NAMES: Record<string, string> = {
  XTSE: 'TSE', TSX: 'TSE', TSE: 'TSE', TORONTO: 'TSE',
  XTSX: 'CVE', TSXV: 'CVE', VENTURE: 'CVE', CVE: 'CVE',
  NEOE: 'NEOE', XNEO: 'NEOE', NEO: 'NEOE', CBOECANADA: 'NEOE', AEQUITAS: 'NEOE',
  XCNQ: 'CNSX', CSE: 'CNSX', CNSX: 'CNSX', PURE: 'CNSX',
  XNAS: 'NASDAQ', NASDAQ: 'NASDAQ', XNYS: 'NYSE', NYSE: 'NYSE', ARCX: 'NYSEARCA', ARCA: 'NYSEARCA', NYSEARCA: 'NYSEARCA',
  XASE: 'AMEX', AMEX: 'AMEX', NYSEAMERICAN: 'AMEX', BATS: 'BATS', CBOEBZX: 'BATS',
  XNSE: 'NSE', NSE: 'NSE', XBOM: 'BOM', BSE: 'BOM', BOM: 'BOM',
};

/** The Nexus exchange code for a market code or name, or undefined when Nexus does not know it. */
export function readExchange(...values: unknown[]): string | undefined {
  for (const value of values) {
    const key = String(value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (Object.hasOwn(EXCHANGE_NAMES, key)) return EXCHANGE_NAMES[key];
  }
  return undefined;
}

export function normalizePlatform(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}
