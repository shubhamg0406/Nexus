import type { CasAccount, CasHolding, CasStatement, Issuer } from './types';
import { withoutCode } from './depository';
import { closes, kindOf, oneLine, readAmount, readDay, readIsin } from './reading';

/**
 * The "Detailed" statement of CAMS and KFintech. It is read line by line: a folio, a fund, its transactions, then
 * the closing units with the value and cost. The wording comes from casparser (MIT, see public/third-party-notices.txt).
 */
const PERIOD = /(\d{2}-[A-Za-z]{3}-\d{4})\s+To\s+(\d{2}-[A-Za-z]{3}-\d{4})/i;
const FUND_HOUSE = /^[A-Za-z][\w .&()-]*\s(MF|Mutual\s*Fund|Fund\s*House)$/i;
const FOLIO = /^\s*Folio\s+No\s*:/i;
const PAN = /PAN\s*:\s*([A-Z]{5}\d{4}[A-Z])/i;
const OPENING = /Opening\s+Unit\s+Balance/i;
const CLOSING = /Closing\s+Unit\s+Balance\s*:?\s*([\d,.]+)/i;
const NAV = /NAV\s+on\s+(\d{2}-[A-Za-z]{3}-\d{4})\s*:\s*INR\s*([\d,.]+)/i;
const VALUE = /(?:Valuation|Market\s+Value)\s+on\s+(\d{2}-[A-Za-z]{3}-\d{4})\s*:\s*INR\s*([\d,.]+)/i;
const COST = /Total\s+Cost\s+Value\s*:?\s*(?:INR\s*)?([\d,.]+)/i;
/** A fund's line starts with the registrar's code: `HGFG-Sample Growth Fund - Direct Plan`. `ARN-` is an adviser. */
const FUND = /^(?!ARN)(?=[A-Z0-9 ]{0,40}[A-Z])[A-Z0-9]+(?: [A-Z0-9]+)*-/i;
const HOLDER = /^[A-Z][A-Za-z .'&-]+$/;
const NAME_END = /\(\s*Advisor\s*:|Registrar\s*:?|Nominee\s+\d|\bARN-?\d+\b|\bINA\d+\b|\b(?:CAMS|KFINTECH|KFIN|KARVY)\b/i;

const amount = (text: string | undefined) => (text ? readAmount(text.replace(/[.,]$/, '')) ?? undefined : undefined);

function readFund(lines: string[]) {
  const start = lines.findIndex((line) => FUND.test(line));
  const all = lines.slice(Math.max(start, 0)).join(' ');
  if (start < 0 || !/Registrar/i.test(all)) return null;
  const isin = (all.match(/\bIN[A-Z0-9]{9}\d\b/g) ?? []).map(readIsin).find(Boolean) ?? null;
  // The adviser and the ISIN can stand in the middle of the name, and what follows them still counts.
  const text = all.replace(/[-\s]*\(\s*Advisor\s*:[^)]*\)/gi, '').replace(/[-\s]*ISIN\s*:\s*(INF[A-Z0-9]*)?/gi, ' ');
  const end = text.search(NAME_END);
  const name = oneLine(end >= 0 ? text.slice(0, end) : text).replace(/^[A-Z0-9 ]{1,40}?-/i, '').replace(/[\s(-]+$/, '');
  return { isin, name: withoutCode(name.trim()) };
}

export function readRegistrar(lines: string[], issuer: Issuer): CasStatement | null {
  const people = new Map<string, { key: string; name: string }>();
  const accounts: CasAccount[] = [];
  const problems: string[] = [];
  let periodEnd: number | null = null;
  let latest: number | null = null;
  let stated: number | null = null;
  let hasFolio = false;
  let pan = '';
  let holder = '';
  let nameLines = 0;
  let header: string[] | null = null;
  let fund: { isin: string | null; name: string } | null = null;
  let units: number | undefined;
  let price: number | undefined;
  let value: number | undefined;
  let cost: number | undefined;

  const accountOf = () => {
    // The PAN joins the folios of one person whose name is spelled in two ways. It is forgotten with this function.
    const id = pan || holder.toLowerCase();
    if (!people.has(id)) people.set(id, { key: `p${people.size + 1}`, name: holder || 'The holder of this statement' });
    const person = people.get(id)!;
    let account = accounts.find(({ holderKey }) => holderKey === person.key);
    if (!account) accounts.push(account = { key: `a${accounts.length + 1}`, holderKey: person.key, type: 'folios', label: 'Mutual fund folios', holdings: [], stated: null });
    return account;
  };
  const finish = () => {
    if (fund && units === undefined) problems.push(`One fund has no closing balance: ${fund.name}.`);
    else if (fund && units! > 0) {
      const isSound = fund.isin && price && value && closes(units!, price, value);
      if (!isSound) problems.push(`One fund could not be read: ${fund.name}.`);
      else accountOf().holdings.push({ isin: fund.isin!, name: fund.name, kind: kindOf(fund.isin!), units: units!, price: price!, value: value!, ...(cost ? { cost } : {}) } satisfies CasHolding);
    }
    fund = null;
    units = price = value = cost = undefined;
  };

  for (const raw of lines) {
    const line = oneLine(raw);
    periodEnd ??= readDay(PERIOD.exec(line)?.[2] ?? '');
    if (!hasFolio) {
      const total = /^(?:Grand\s+)?Total\s*:?((?:\s+[\d,]+\.\d+)+)$/i.exec(line);
      if (total) stated = amount(total[1].trim().split(/\s+/).pop()) ?? null;
    }
    if (FUND_HOUSE.test(line)) {
      finish();
      header = null;
      continue;
    }
    if (FOLIO.test(line)) {
      finish();
      hasFolio = true;
      pan = PAN.exec(line)?.[1].toUpperCase() ?? '';
      holder = pan ? people.get(pan)?.name ?? '' : '';
      nameLines = holder ? 0 : 2;
      header = [];
      continue;
    }
    if (nameLines > 0) {
      nameLines -= 1;
      if (FUND.test(line)) nameLines = 0;
      else if (HOLDER.test(line) && line.split(' ').length <= 8 && !/\b(Date|Transaction|Units|Price|Amount)\b/.test(line)) {
        holder = line;
        nameLines = 0;
        continue;
      }
    }
    if (OPENING.test(line)) {
      if (header) {
        fund = readFund(header);
        if (!fund) problems.push('One fund could not be read, because its name was not where Nexus expects it.');
      }
      header = null;
      continue;
    }
    if (fund && CLOSING.test(line)) units = amount(CLOSING.exec(line)![1]);
    if (fund && units !== undefined) {
      const nav = NAV.exec(line);
      const worth = VALUE.exec(line);
      const paid = COST.exec(line);
      if (nav) {
        price = amount(nav[2]);
        latest = Math.max(latest ?? 0, readDay(nav[1]) ?? 0);
      }
      if (worth) value = amount(worth[2]);
      if (paid) cost = amount(paid[1]);
      if (nav || worth || paid || CLOSING.test(line)) continue;
      // The next fund of the same folio begins below the figures of this one.
      if (FUND.test(line)) {
        finish();
        header = [line];
      }
      continue;
    }
    header?.push(line);
  }
  finish();

  const asOf = periodEnd ?? latest;
  if (!hasFolio || asOf === null) return null;
  return { issuer, asOf, holders: [...people.values()], accounts, stated, problems, notes: [] };
}
