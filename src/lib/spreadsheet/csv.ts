import Papa from 'papaparse';
import type { ListCountry } from '../holdingsCsv';
import type { SheetCell, SheetTab } from '../tables/types';
import { heading } from '../tables/detect';
import type { TabInfo, Workbook } from './xlsx';

const toCell = (text: string): SheetCell => ({ value: text.trim() === '' ? null : text, text });
const countryIn = (text: string): ListCountry | null => (/\bindia\b/i.test(text) ? 'India' : /\bcanad(a|ian)\b/i.test(text) ? 'Canada' : null);

export interface CsvFile {
  /** Null when neither the file nor its name says it. Then the person is asked. */
  country: ListCountry | null;
  /** The rows as one tab for each country, in the shape of an Excel file. */
  open: (country: ListCountry) => Workbook;
}

/** A list saved as CSV or TSV. It has no tabs, so where it belongs comes from a column or the name of the file. */
export function readCsv(name: string, text: string): CsvFile {
  const rows = Papa.parse<string[]>(text.replace(/^\uFEFF/, ''), { skipEmptyLines: 'greedy' }).data.map((row) => row.map(toCell));
  const first = rows.slice(0, 12).findIndex((row) => row.filter((cell) => cell.value !== null).length >= 3);
  const labels = (rows[first] ?? []).map(heading);
  const byRow = labels.indexOf('country');
  const isCanadian = labels.some((label) => /^(us or cad|currency flag)$/.test(label));

  const open = (country: ListCountry): Workbook => {
    const lists: Record<ListCountry, SheetCell[][]> = { Canada: [], India: [] };
    rows.forEach((row, index) => {
      if (index <= first) { lists.Canada.push(row); lists.India.push(row); return; }
      lists[(byRow >= 0 && countryIn(row[byRow]?.text ?? '')) || country].push(row);
    });
    const tabs = (Object.keys(lists) as ListCountry[]).filter((key) => lists[key].length > first + 1)
      .map((key): TabInfo => ({ title: `${key} holdings`, hidden: false, path: key }));
    const read = async ({ title, path }: TabInfo, most?: number): Promise<SheetTab> => ({ id: path, title, hidden: false, rows: lists[path as ListCountry].slice(0, most), tables: [] });
    return { tabs, peek: read, read: (tab) => read(tab) };
  };
  return { country: byRow >= 0 ? 'Canada' : countryIn(name.replace(/[_\-.]+/g, ' ')) ?? (isCanadian ? 'Canada' : null), open };
}
