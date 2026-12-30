import type { SheetCell, SheetTab } from '../tables/types';
import { serialToDay } from '../tables/values';
import { StatementError } from '../statements/types';

/**
 * Reads an Excel file in the browser. An .xlsx is a ZIP of XML files, one per tab, so a tab that is not
 * wanted stays compressed: nothing in it is ever read.
 */
export interface TabInfo { title: string; hidden: boolean; path: string }

export interface Workbook {
  tabs: TabInfo[];
  /** The first rows of a tab. The rest stays compressed. */
  peek: (tab: TabInfo, rows: number) => Promise<SheetTab>;
  read: (tab: TabInfo) => Promise<SheetTab>;
}

const MAX_TAB_BYTES = 80 * 1024 * 1024;
const BROKEN = 'This Excel file could not be read. Download it again and choose the new copy.';

interface ZipEntry { method: number; size: number; offset: number }

function listEntries(bytes: Uint8Array): Map<string, ZipEntry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end -= 1;
  if (end < 0) throw new StatementError(BROKEN);
  const entries = new Map<string, ZipEntry>();
  let at = view.getUint32(end + 16, true);
  for (let index = view.getUint16(end + 10, true); index > 0; index -= 1) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new StatementError(BROKEN);
    const nameLength = view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    entries.set(name, { method: view.getUint16(at + 10, true), size: view.getUint32(at + 20, true), offset: view.getUint32(at + 42, true) });
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return entries;
}

/** A file inside the ZIP as text. `isEnough` stops early, with the rest never unpacked. */
async function unpack(bytes: Uint8Array, entry: ZipEntry, isEnough?: (text: string) => boolean): Promise<string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const start = entry.offset + 30 + view.getUint16(entry.offset + 26, true) + view.getUint16(entry.offset + 28, true);
  const packed = bytes.slice(start, start + entry.size);
  if (entry.method === 0) return new TextDecoder().decode(packed);
  if (entry.method !== 8) throw new StatementError(BROKEN);
  const reader = new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.length;
    if (size > MAX_TAB_BYTES) throw new StatementError('A tab in this file is too large to read.');
    text += decoder.decode(value, { stream: true });
    if (isEnough?.(text)) {
      await reader.cancel().catch(() => {});
      return text;
    }
  }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const plainText = (xml: string) => xml.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (whole, code: string) => {
  if (code[0] !== '#') return ENTITIES[code] ?? whole;
  const point = code[1].toLowerCase() === 'x' ? Number.parseInt(code.slice(2), 16) : Number(code.slice(1));
  return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : '';
});
const attribute = (xml: string, name: string) => {
  const match = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(xml);
  return match ? plainText(match[1]) : '';
};
/** The pieces of formatted text joined, without the pronunciation hints some languages add. */
const joinText = (xml: string) => [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((match) => plainText(match[1])).join('');

interface Format { isDate: boolean; isDayFirst?: boolean; currency?: SheetCell['currency'] }

const BUILT_IN_DATES = (id: number) => (id >= 14 && id <= 22) || (id >= 27 && id <= 36) || (id >= 45 && id <= 47) || (id >= 50 && id <= 58);

function readFormat(id: number, code: string | undefined): Format {
  if (code === undefined) return { isDate: BUILT_IN_DATES(id) };
  const currency = /₹|\bINR\b|\bRs\b/i.test(code) ? 'INR' as const : /\bUS\$|\bUSD\b/i.test(code) ? 'USD' as const : /\bCA?\$|\bCAD\b/i.test(code) ? 'CAD' as const : undefined;
  const bare = code.split(';')[0].replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
  const isDate = /[dy]/i.test(bare) || /m.*h|h.*m/i.test(bare);
  // A month by name cannot be mixed up either.
  return { isDate, isDayFirst: isDate && (/mmm/i.test(bare) || bare.search(/d/i) < bare.search(/m/i) || /^y/i.test(bare)), ...(currency ? { currency } : {}) };
}

function readFormats(xml: string): Format[] {
  const codes = new Map([...xml.matchAll(/<numFmt\s([^>]*)>/g)].map((match): [number, string] => [Number(attribute(match[1], 'numFmtId')), attribute(match[1], 'formatCode')]));
  const cells = /<cellXfs[\s\S]*?<\/cellXfs>/.exec(xml)?.[0] ?? '';
  return [...cells.matchAll(/<xf\s([^>]*)>/g)].map((match) => {
    const id = Number(attribute(match[1], 'numFmtId'));
    return readFormat(id, codes.get(id));
  });
}

const columnOf = (reference: string) => [...reference.replace(/\d+$/, '')].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;
const MAX_COLUMNS = 200;
const EMPTY: SheetCell = { value: null, text: '' };

type RawCell = { column: number; type: string; style: number; value: string };

function readRows(xml: string, limit = Infinity): RawCell[][] {
  const rows: RawCell[][] = [];
  for (const row of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    // Empty rows may be left out of the file.
    const index = Number(attribute(row[1], 'r')) - 1 || rows.length;
    if (index >= limit || index > 200_000) break;
    while (rows.length < index) rows.push([]);
    const cells: RawCell[] = [];
    for (const cell of (row[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const reference = attribute(cell[1], 'r');
      const column = reference ? columnOf(reference) : (cells.at(-1)?.column ?? -1) + 1;
      if (column >= MAX_COLUMNS) break;
      const type = attribute(cell[1], 't');
      const body = cell[2] ?? '';
      const value = type === 'inlineStr' ? joinText(body) : plainText(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? '');
      if (value !== '') cells.push({ column, type, style: Number(attribute(cell[1], 's')) || 0, value });
    }
    rows[index] = cells;
  }
  return rows;
}

export async function openWorkbook(data: ArrayBuffer): Promise<Workbook> {
  const bytes = new Uint8Array(data);
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new StatementError('This file is an older Excel format or has a password. Save it as .xlsx without a password.');
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new StatementError('This is not an Excel file. In Google Sheets, choose File, Download, Microsoft Excel (.xlsx).');
  if (typeof DecompressionStream === 'undefined') throw new StatementError('This browser is too old to read Excel files. Update it, or use another one.');
  const entries = listEntries(bytes);
  const textOf = async (path: string) => (entries.has(path) ? unpack(bytes, entries.get(path)!) : '');

  const book = await textOf('xl/workbook.xml');
  if (!book) throw new StatementError(BROKEN);
  const targets = new Map([...(await textOf('xl/_rels/workbook.xml.rels')).matchAll(/<Relationship\s([^>]*)>/g)]
    .map((match): [string, string] => [attribute(match[1], 'Id'), attribute(match[1], 'Target')]));
  const tabs = [...book.matchAll(/<sheet\s([^>]*)>/g)].flatMap((match): TabInfo[] => {
    const target = targets.get(attribute(match[1], 'r:id')) ?? '';
    const path = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
    // Charts have tabs of their own, without cells.
    return entries.has(path) && path.includes('worksheets/') ? [{ title: attribute(match[1], 'name'), hidden: /hidden/i.test(attribute(match[1], 'state')), path }] : [];
  });
  const formats = readFormats(await textOf('xl/styles.xml'));
  // Workbooks from old Macs count days from 1904.
  const firstDay = /<workbookPr\b[^>]*date1904="(1|true)"/.test(book) ? 1462 : 0;

  /** All tabs share one list of texts, so only the ones these rows point at are taken from it. */
  const readTexts = async (wanted: Set<number>) => {
    const texts = new Map<number, string>();
    if (wanted.size === 0) return texts;
    let index = 0;
    for (const item of (await textOf('xl/sharedStrings.xml')).matchAll(/<si\s*(?:\/>|>([\s\S]*?)<\/si>)/g)) {
      if (wanted.has(index)) texts.set(index, joinText(item[1] ?? ''));
      index += 1;
    }
    return texts;
  };

  const toTab = async (tab: TabInfo, raw: RawCell[][]): Promise<SheetTab> => {
    const texts = await readTexts(new Set(raw.flat().filter((cell) => cell.type === 's').map((cell) => Number(cell.value))));
    const toCell = ({ type, style, value }: RawCell): SheetCell => {
      if (type === 'e') return EMPTY;
      if (type === 's' || type === 'str' || type === 'inlineStr') {
        const text = type === 's' ? texts.get(Number(value)) ?? '' : value;
        // What a formula leaves behind when it has no answer.
        return /^(#(N\/A|REF!|VALUE!|DIV\/0!|NAME\?|NUM!|ERROR!|NULL!)|Loading\.\.\.)$/i.test(text.trim()) ? EMPTY : { value: text, text };
      }
      if (type === 'b') return { value: value === '1', text: value === '1' ? 'TRUE' : 'FALSE' };
      if (type === 'd') return { value, text: value, date: value.slice(0, 10), isDayFirst: true };
      const number = Number(value);
      if (!Number.isFinite(number)) return EMPTY;
      const format = formats[style];
      const date = format?.isDate && number >= 1 ? serialToDay(number + firstDay) : '';
      return { value: number, text: date || value, ...(date ? { date, isDayFirst: format.isDayFirst } : {}), ...(format?.currency ? { currency: format.currency } : {}) };
    };
    const rows = raw.map((cells) => {
      const row: SheetCell[] = [];
      for (const cell of cells) {
        while (row.length < cell.column) row.push(EMPTY);
        row[cell.column] = toCell(cell);
      }
      return row;
    });
    return { id: tab.path, title: tab.title, hidden: tab.hidden, rows, tables: [] };
  };

  return {
    tabs,
    peek: async (tab, count) => {
      const xml = await unpack(bytes, entries.get(tab.path)!, (text) => (text.match(/<row\b/g)?.length ?? 0) > count);
      return toTab(tab, readRows(xml, count));
    },
    read: async (tab) => toTab(tab, readRows(await unpack(bytes, entries.get(tab.path)!))),
  };
}
