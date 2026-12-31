import type { CasAccount, CasHolding, CasStatement, Issuer } from './types';
import { rupees } from './types';
import type { Cell, Row } from './layout';
import { closes, kindOf, lastFour, looksLikeIsin, oneLine, readableName, readAmount, readDay, readIsin } from './reading';

/**
 * The monthly statement of CDSL or NSDL: first a table of accounts with their values, then each account's holdings,
 * and one table for fund folios. The table shapes come from casparser (MIT, see public/third-party-notices.txt).
 */
const ACCOUNT_TYPE = /^(NSDL|CDSL)\s+Demat\s+Account$/i;
const DP_AND_CLIENT = /DP\s*ID\s*:?\s*([A-Z0-9]{8})\s*(?:\/|,)?\s*Client\s*ID\s*:?\s*(\d{8})/i;
/** `BO ID : 16 characters`; the label can come again in another script before the number. */
const SECTION_BO = /DP\s*Name\s*:.*?(?:BO\s*ID|DP\s*ID)\s*:.*?\b([A-Z0-9]{16})\b/i;
const PERIOD = /period\s+from\s+(\d{2}[-/]\w{2,3}[-/]\d{4})\s+to\s+(\d{2}[-/]\w{2,3}[-/]\d{4})/i;
const AS_ON = /as\s+on\s*:?\s*(\d{2}[-/]\w{2,3}[-/]\d{4})/i;
const HOLDER = /([^()]+?)\s*\(\s*PAN\s*:\s*([^)]+?)\s*\)/gi;

interface Account extends CasAccount { id: string }
const BOND_TERMS = /\b(yearly|annual(ly)?|once|twice|monthly|quarterly|cumulative|maturity)\b|\d{2}-[A-Za-z]{3}-\d{4}/i;
type Mode = 'demat' | 'folios' | null;

const lastAmount = ({ cells }: Row) => (cells.length > 0 ? readAmount(cells[cells.length - 1].text) ?? null : null);

export function readDepository(rows: Row[], issuer: Issuer): CasStatement | null {
  const accounts: Account[] = [];
  const holders = new Map<string, { key: string; name: string }>();
  const problems: string[] = [];
  const notes: string[] = [];
  let names: Array<{ name: string; pan: string }> = [];
  let stated: number | null = null;
  let notRead = 0;
  let periodEnd: number | null = null;
  let asOn: number | null = null;
  let account: Account | null = null;
  let mode: Mode = null;
  let hasStarted = false;

  const holderOf = () => {
    // The PAN only tells two people of one name apart, and is forgotten with this function.
    const id = names.map(({ name, pan }) => pan || name).sort().join('|');
    if (!holders.has(id)) holders.set(id, { key: `p${holders.size + 1}`, name: names.map(({ name }) => name).join(' and ') || 'The holder of this statement' });
    return holders.get(id)!.key;
  };
  const add = (id: string, details: Pick<CasAccount, 'type' | 'label' | 'broker'>, value: number | null) => {
    if (accounts.some((other) => other.id === id)) return;
    accounts.push({ ...details, id, key: `a${accounts.length + 1}`, holderKey: holderOf(), holdings: [], stated: value });
  };
  const enter = (id: string) => {
    hasStarted = true;
    account = accounts.find((other) => other.id === id) ?? null;
    mode = null;
  };

  for (const [index, row] of rows.entries()) {
    const { cells, text } = row;
    const first = oneLine(cells[0]?.text ?? '');
    const lower = text.toLowerCase();
    periodEnd ??= readDay(PERIOD.exec(text)?.[2] ?? '');

    // The table of accounts.
    if (!hasStarted) {
      if (/in the (single|joint) names?( of)?/i.test(text)) names = [];
      // An account's own heading names its holder too, and is not part of this list.
      if (/\(\s*PAN\s*:/i.test(text) && !DP_AND_CLIENT.test(text) && !/Demat\s+Account|account\s+holder/i.test(text)) {
        for (const { text: cell } of cells) for (const [, name, pan] of oneLine(cell).matchAll(HOLDER)) names.push({ name: oneLine(name.replace(/^.*names?\s+of\s*:?/i, '').replace(/^(and|&|,)\s+/i, '')), pan });
        continue;
      }
      const ids = DP_AND_CLIENT.exec(text);
      const value = lastAmount(row);
      if (ACCOUNT_TYPE.test(first) && ids && cells.length >= 4 && value !== null) {
        const broker = readableName(cells.slice(1, -2).map((cell) => cell.text).join(' ').replace(/\s+/g, ' ').replace(DP_AND_CLIENT, ''));
        add(`${ids[1]}${ids[2]}`.toUpperCase(), { type: 'demat', broker, label: `${broker || 'Demat account'}, ${lastFour(ids[2])}` }, value);
        continue;
      }
      if (/^mutual\s+fund\s+folios/i.test(first) && cells.length >= 3 && value !== null) {
        add('folios', { type: 'folios', label: 'Mutual fund folios' }, value);
        continue;
      }
      if (/^(national pension|nps\b)/i.test(first) && value !== null) {
        notRead += value;
        notes.push(`The pension account (NPS, ${rupees(value)}) in this statement is not read. Update it by hand.`);
        continue;
      }
      if (accounts.length > 0 && /^(grand\s+)?total\b/i.test(first) && value !== null) {
        stated ??= value;
        continue;
      }
    }

    // Where one account's part begins.
    const bo = SECTION_BO.exec(text);
    if (bo) {
      enter(bo[1].toUpperCase());
      continue;
    }
    const type = /\b(NSDL|CDSL)\s+Demat\s+Account\b/i.test(text) || /DP\s*Name\s*:/i.test(text);
    if (type && text.length < 500 && (DP_AND_CLIENT.test(text) || /account\s+holders?/i.test(text)) && !ACCOUNT_TYPE.test(text)) {
      // For joint holders the numbers follow a few rows below the title.
      const ids = [row, ...rows.slice(index + 1, index + 4)].map((candidate) => DP_AND_CLIENT.exec(candidate.text)).find(Boolean);
      if (ids) {
        enter(`${ids[1]}${ids[2]}`.toUpperCase());
        continue;
      }
    }
    if (/mutual fund folios \(f\)|mutual fund units held/i.test(text)) {
      enter('folios');
      mode = 'folios';
      asOn = readDay(AS_ON.exec(text)?.[1] ?? '') ?? asOn;
      continue;
    }
    if (/statement of transactions|transaction statement|transactions? (details )?for the period/i.test(lower)) {
      mode = null;
      continue;
    }
    if (/holding statement|statement of holdings|^holdings as on/i.test(text)) {
      if (account) mode = 'demat';
      asOn = readDay(AS_ON.exec(text)?.[1] ?? '') ?? asOn;
      continue;
    }
    // NSDL prints no "holding statement" title: the heads of its columns say it.
    if (account && !mode && lower.includes('isin') && /value|market/.test(lower) && !cells.some((cell) => looksLikeIsin(cell.text.split('\n')[0]))) {
      mode = account.type;
      continue;
    }
    if (!account || !mode) continue;

    const at = cells.findIndex((cell) => looksLikeIsin(cell.text.split('\n')[0]));
    if (at < 0) continue;
    const code = cells[at].text.split('\n')[0];
    const isin = readIsin(code);
    const holding = isin && (mode === 'folios' ? readFolio(cells, at, isin, issuer) : readDemat(cells, at, isin));
    if (!holding) problems.push(`One line could not be read: ${code.trim()} in ${account.label}.`);
    else if (holding.units > 0) account.holdings.push(holding);
  }

  if (accounts.length === 0) return null;
  const asOf = asOn ?? periodEnd;
  if (asOf === null) return null;
  // A pension account counts in the statement's total but not in what Nexus reads.
  const total = stated === null ? null : stated - notRead;
  return { issuer, asOf, holders: [...holders.values()], accounts: accounts.map(({ id: _id, ...rest }) => rest), stated: total, problems, notes };
}

const toNumbers = (cells: Cell[]) => cells.map((cell) => readAmount(cell.text)).filter((value) => value !== undefined);

/** `isin | name | … units … | price | value`. Which of the numbers is the units shows when units × price gives the value. */
function readDemat(cells: Cell[], at: number, isin: string): CasHolding | null {
  const [, second = ''] = cells[at].text.split('\n').map((line) => line.trim());
  const rest = cells.slice(at + 1);
  const start = rest.findIndex((cell) => readAmount(cell.text) !== undefined);
  if (start < 0) return null;
  // For bonds, how often they pay and until when stand between the name and the numbers.
  const name = oneLine(rest.slice(0, start).map((cell) => cell.text).filter((text, index) => text.trim() !== '@' && !(index > 0 && BOND_TERMS.test(text))).join(' '));
  const numbers = toNumbers(rest.slice(start));
  if (numbers.length < 3 || !name) return null;
  const [price, value] = numbers.slice(-2);
  const units = numbers.slice(0, -2);
  const base = { isin, name, kind: kindOf(isin), ...(/^[A-Z0-9&-]+\.NSE$/.test(second) ? { symbol: second.slice(0, -4) } : {}) };
  // Nothing is held: a right that was never used, for example.
  if (!value && units.every((amount) => !amount)) return { ...base, units: 0, value: 0 };
  if (!value) {
    // No market price. The long table starts with the units, the short one has the face value before them.
    const held = units.length >= 7 ? units[0] : units[units.length - 1];
    return held ? { ...base, units: held, value: 0 } : null;
  }
  const held = units.find((amount) => amount && price && closes(amount, price, value));
  return held ? { ...base, units: held, price: price!, value } : null;
}

type Shape = { price: number; value: number; cost?: number; average?: number };
const FOLIO_SHAPES: Record<'NSDL' | 'CDSL', Shape[]> = {
  // units, average cost, total cost, NAV, value, …
  NSDL: [{ average: 1, cost: 2, price: 3, value: 4 }, { price: 1, value: 2 }],
  // units, NAV, invested, value, …; some leave out what was invested.
  CDSL: [{ price: 1, cost: 2, value: 3 }, { price: 1, value: 2 }],
};

function readFolio(cells: Cell[], at: number, isin: string, issuer: Issuer): CasHolding | null {
  let rest = cells.slice(at + 1);
  const before = oneLine(cells.slice(0, at).map((cell) => cell.text).join(' '));
  let name = before;
  if (!name && rest[0] && readAmount(rest[0].text) === undefined && !/^\d+\/\d+$/.test(rest[0].text)) {
    name = oneLine(rest[0].text);
    rest = rest.slice(1);
  }
  // The folio, which can go on in a second cell. It is a plain number too, so it has to go before the amounts are read.
  if (rest[0] && /^\d{4,}(\s*\/\s*\d+)?$/.test(oneLine(rest[0].text))) rest = rest.slice(1);
  const numbers = toNumbers(rest);
  const shapes = issuer === 'NSDL' ? [...FOLIO_SHAPES.NSDL, ...FOLIO_SHAPES.CDSL] : [...FOLIO_SHAPES.CDSL, ...FOLIO_SHAPES.NSDL];
  // A lone digit of the investor's code can stand in the column of the units.
  for (const skip of [0, 1]) {
    const units = numbers[skip];
    if (!units) continue;
    for (const shape of shapes) {
      const price = numbers[skip + shape.price];
      const value = numbers[skip + shape.value];
      if (!price || !value || !closes(units, price, value)) continue;
      const cost = shape.cost === undefined ? null : numbers[skip + shape.cost];
      const average = shape.average === undefined ? null : numbers[skip + shape.average];
      const isCost = Boolean(cost) && cost! > 0 && (!average || closes(units, average, cost!));
      return { isin, name: withoutCode(name), kind: 'fund', units, price, value, ...(isCost ? { cost: cost! } : {}) };
    }
  }
  return numbers.length > 0 && numbers.slice(0, 5).every((number) => !number) ? { isin, name: withoutCode(name), kind: 'fund', units: 0, value: 0 } : null;
}

/** `8042 - Sample Flexi Cap Fund` without the fund house's own code. */
export const withoutCode = (name: string) => name.replace(/^(?=[A-Z0-9 ]*\d|[A-Z0-9]{2,8}\s*-)[A-Z0-9]{1,12}\s*-\s*(?=[A-Za-z])/, '');
