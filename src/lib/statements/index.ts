import { readColumns } from './columns';
import type { ColumnMapping } from './columns';
import { isIbkrActivity, readIbkrActivity, readIbkrFlex } from './ibkr';
import { readCsv } from './table';
import { StatementError } from './types';
import type { Statement } from './types';
import { isWealthsimple, readWealthsimple } from './wealthsimple';
import { isWealthsimpleActivity, readWealthsimpleActivity } from './wealthsimpleActivity';

export type ReadResult =
  | { status: 'read'; statement: Statement }
  | { status: 'choose_columns'; headers: string[]; suggested: ColumnMapping };

/** Recognises a file by what is in it, never by its name. The text stays in memory and is not kept. */
export function readStatementFile(text: string): ReadResult {
  if (text.startsWith('%PDF')) throw new StatementError('This is a PDF. Download the CSV version instead.');
  if (text.startsWith('PK')) throw new StatementError('This is an Excel or ZIP file. Save it as CSV first.');
  if (text.includes('\u0000')) throw new StatementError('Nexus cannot read this kind of file. Download it as CSV.');
  if (/<FlexQueryResponse[\s>]/.test(text)) return { status: 'read', statement: readIbkrFlex(text) };
  const lines = readCsv(text);
  if (lines.length === 0) throw new StatementError('This file is empty.');
  if (isWealthsimple(lines)) return { status: 'read', statement: readWealthsimple(text) };
  if (isWealthsimpleActivity(lines)) return { status: 'read', statement: readWealthsimpleActivity(text) };
  if (isIbkrActivity(lines)) return { status: 'read', statement: readIbkrActivity(text) };
  return { status: 'choose_columns', ...readColumns(text) };
}

export { readWithColumns } from './columns';
export type { ColumnMapping, ColumnRole } from './columns';
export { StatementError } from './types';
