import { deflateRawSync } from 'node:zlib';

/** Builds a small Excel file for tests. A Date becomes a real date cell; `raw` replaces a tab's bytes. */
export interface TestTab { name: string; hidden?: boolean; rows: Array<Array<string | number | Date | { value: number; format: 'usd' | 'rupee' | 'monthFirst' } | null>>; raw?: string }

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const letters = (index: number): string => (index < 26 ? '' : letters(Math.floor(index / 26) - 1)) + String.fromCharCode(65 + (index % 26));
const toSerial = (date: Date) => date.getTime() / 86_400_000 + 25_569;
const STYLES = { date: 1, monthFirst: 2, usd: 3, rupee: 4 };

export function makeXlsx(tabs: TestTab[]): ArrayBuffer {
  const texts: string[] = [];
  const cell = (value: TestTab['rows'][number][number], reference: string) => {
    if (value === null) return '';
    if (typeof value === 'string') return `<c r="${reference}" t="s"><v>${texts.push(value) - 1}</v></c>`;
    if (typeof value === 'number') return `<c r="${reference}"><v>${value}</v></c>`;
    if (value instanceof Date) return `<c r="${reference}" s="${STYLES.date}"><v>${toSerial(value)}</v></c>`;
    return `<c r="${reference}" s="${STYLES[value.format]}"><v>${value.value}</v></c>`;
  };
  const sheets = tabs.map((tab) => tab.raw ?? `<worksheet><sheetData>${tab.rows.map((row, index) => `<row r="${index + 1}">${row.map((value, column) => cell(value, `${letters(column)}${index + 1}`)).join('')}</row>`).join('')}</sheetData></worksheet>`);
  const files: Record<string, string> = {
    'xl/workbook.xml': `<workbook><sheets>${tabs.map((tab, index) => `<sheet name="${escape(tab.name)}" sheetId="${index + 1}"${tab.hidden ? ' state="hidden"' : ''} r:id="rId${index + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships>${tabs.map((_, index) => `<Relationship Id="rId${index + 1}" Target="worksheets/sheet${index + 1}.xml"/>`).join('')}</Relationships>`,
    'xl/styles.xml': `<styleSheet><numFmts><numFmt numFmtId="164" formatCode="dd-mmm-yyyy"/><numFmt numFmtId="165" formatCode="m/d/yyyy"/><numFmt numFmtId="166" formatCode="&quot;US$&quot;#,##0.00"/><numFmt numFmtId="167" formatCode="[$₹]#,##0.00"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="166"/><xf numFmtId="167"/></cellXfs></styleSheet>`,
    ...Object.fromEntries(sheets.map((xml, index) => [`xl/worksheets/sheet${index + 1}.xml`, xml])),
  };
  files['xl/sharedStrings.xml'] = `<sst>${texts.map((text) => `<si><t xml:space="preserve">${escape(text)}</t></si>`).join('')}</sst>`;

  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    // A broken tab is stored as it is, so opening it would fail.
    const isBroken = text === 'broken';
    const data = isBroken ? Buffer.from(text) : deflateRawSync(Buffer.from(text));
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(data.length, 18); local.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(data.length, 20); entry.writeUInt16LE(name.length, 28); entry.writeUInt32LE(offset, 42);
    locals.push(local, Buffer.from(name), data);
    central.push(entry, Buffer.from(name));
    offset += 30 + name.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  const all = Buffer.concat([...locals, directory, end]);
  return all.buffer.slice(all.byteOffset, all.byteOffset + all.length) as ArrayBuffer;
}
