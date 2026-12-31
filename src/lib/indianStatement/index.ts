import { StatementError } from '../statements/types';
import { readDepository } from './depository';
import { toRows, toTextLines } from './layout';
import { readPdf } from './pdf';
import type { Page } from './pdf';
import { readRegistrar } from './registrar';
import type { CasStatement, Issuer } from './types';
import { rupees } from './types';

const OTHER = 'Nexus does not know this PDF. It reads the CDSL or NSDL statement, and the "Detailed" statement from CAMS or KFintech.';

/** The statement says who made it, in its text or in the mark along its side. */
function findIssuer(pages: Page[], lines: string[]): Issuer {
  const mark = pages.slice(0, 3).map(({ sideways }) => sideways).join('');
  const start = lines.slice(0, 400).join(' ');
  const all = `${mark} ${start}`;
  if (/consolidated\s+account\s+summary/i.test(start) && !/Demat\s+Account/i.test(start)) {
    throw new StatementError('This is the "Summary" statement. Ask CAMS or KFintech for the "Detailed" one, which also shows what you paid.');
  }
  if (/CAMSCASWS/.test(all)) return 'CAMS';
  if (/KFINCASWS/.test(all)) return 'KFintech';
  if (/MF\s?Central/i.test(start) && !/Demat\s+Account/i.test(start)) {
    throw new StatementError('This statement is from MFCentral, which Nexus cannot read yet. Use the CDSL or NSDL statement, or the "Detailed" one from CAMS or KFintech.');
  }
  if (/NSDL\s+Consolidated\s+Account\s+Statement|About\s+NSDL/i.test(all)) return 'NSDL';
  if (/Central\s+Depository\s+Services/i.test(all)) return 'CDSL';
  if (/Registrar\s*:/i.test(start) && /Folio\s+No/i.test(start)) return /Registrar\s*:\s*KFIN/i.test(start) && !/Registrar\s*:\s*CAMS/i.test(start) ? 'KFintech' : 'CAMS';
  throw new StatementError(OTHER);
}

const isFar = (read: number, stated: number) => Math.abs(read - stated) > Math.max(1, stated * 0.0001);
export const valueOf = (accounts: CasStatement['accounts']) => accounts.reduce((sum, { holdings }) => sum + holdings.reduce((total, { value }) => total + value, 0), 0);

/** Compares what was read with what the statement itself adds up to. */
function withTotals(statement: CasStatement): CasStatement {
  const problems = [...statement.problems];
  for (const account of statement.accounts) {
    const read = valueOf([account]);
    if (account.stated !== null && isFar(read, account.stated)) problems.push(`${account.label}: Nexus read ${rupees(read)}, the statement says ${rupees(account.stated)}.`);
  }
  const read = valueOf(statement.accounts);
  if (statement.stated !== null && isFar(read, statement.stated)) problems.push(`Everything together: Nexus read ${rupees(read)}, the statement says ${rupees(statement.stated)}.`);
  if (statement.stated === null && statement.accounts.every(({ stated }) => stated === null)) problems.push('Nexus found no total in this statement to compare with.');
  return { ...statement, problems };
}

export function readPages(pages: Page[]): CasStatement {
  const lines = toTextLines(pages);
  const issuer = findIssuer(pages, lines);
  const statement = issuer === 'CDSL' || issuer === 'NSDL' ? readDepository(toRows(pages), issuer) : readRegistrar(lines, issuer);
  if (!statement) throw new StatementError(`This looks like a statement from ${issuer}, but Nexus could not find its accounts. Nothing was changed.`);
  if (statement.accounts.every(({ holdings }) => holdings.length === 0)) throw new StatementError(`This statement from ${issuer} lists no holdings that Nexus could read. Nothing was changed.`);
  return withTotals(statement);
}

/** Opens and reads a statement on this device. The PDF and the password are dropped when it returns. */
export async function readIndianStatement(data: Uint8Array, password: string): Promise<CasStatement> {
  return readPages(await readPdf(data, password));
}
export { PasswordError } from './pdf';
export type { CasAccount, CasHolding, CasStatement } from './types';
