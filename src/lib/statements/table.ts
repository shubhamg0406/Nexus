import Papa from 'papaparse';

export interface Table {
  headers: string[];
  rows: string[][];
  /** Lines before the headers and after the last row, where files put their date and small print. */
  loose: string[];
}

const key = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function readCsv(text: string): string[][] {
  return (Papa.parse<string[]>(text.replace(/^\uFEFF/, ''), { skipEmptyLines: 'greedy' }).data)
    .map((row) => row.map((cell) => String(cell ?? '').trim()));
}

/** Finds the header row, which many platforms put below a title and a date. */
export function toTable(lines: string[][], isHeader: (cells: string[]) => boolean): Table | null {
  const at = lines.slice(0, 40).findIndex((cells) => isHeader(cells.map(key)));
  if (at < 0) return null;
  const headers = lines[at];
  const isRow = (cells: string[]) => cells.filter(Boolean).length > 1;
  const after = lines.slice(at + 1);
  return {
    headers,
    rows: after.filter(isRow),
    loose: [...lines.slice(0, at), ...after.filter((cells) => !isRow(cells))].map((cells) => cells.join(' ').trim()).filter(Boolean),
  };
}

/** Reads cells by header name, so reordered or extra columns do no harm. */
export function cellReader(headers: string[]) {
  const index = new Map(headers.map((header, position) => [key(header), position]));
  return (row: string[], ...names: string[]) => {
    for (const name of names) {
      const position = index.get(key(name));
      if (position !== undefined && row[position]) return row[position];
    }
    return '';
  };
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** A date written year first or with the month's name. `03/04/2026` is left alone: it means two different days. */
export function readDate(text: string): number | null {
  const iso = text.match(/\b(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::\d{2})?\s*(?:(?:GMT|UTC)?\s*([+-])(\d{2}):?(\d{2}))?)?/);
  if (iso) {
    const [, year, month, day, hour, minute, sign, offsetHours, offsetMinutes] = iso;
    const offset = sign ? (sign === '-' ? -1 : 1) * (Number(offsetHours) * 60 + Number(offsetMinutes)) : 0;
    return checkedDate(Number(year), Number(month) - 1, Number(day), Number(hour ?? 12), Number(minute ?? 0) - offset);
  }
  const named = text.match(/\b([A-Za-z]{3})[a-z]*\.?[ -](\d{1,2}),?[ -](\d{4})\b/);
  if (named) return checkedDate(Number(named[3]), MONTHS.indexOf(named[1].toLowerCase()), Number(named[2]), 12, 0);
  const dayFirst = text.match(/\b(\d{1,2})[ -]([A-Za-z]{3})[a-z]*\.?,?[ -](\d{4})\b/);
  if (dayFirst) return checkedDate(Number(dayFirst[3]), MONTHS.indexOf(dayFirst[2].toLowerCase()), Number(dayFirst[1]), 12, 0);
  return null;
}

function checkedDate(year: number, month: number, day: number, hour: number, minute: number) {
  const date = new Date(Date.UTC(year, month, day));
  if (month < 0 || date.getUTCMonth() !== month || date.getUTCDate() !== day) return null;
  return Date.UTC(year, month, day, hour, minute);
}
