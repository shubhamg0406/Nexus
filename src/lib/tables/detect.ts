import type { ColumnInfo, Columns, FoundTable, Range, SheetCell, SheetTab, TableSchema, ValueKind } from "./types";
import { cellText, isBlank, key, readAmount, readDate } from "./values";

/**
 * Finds the lists in a tab and which column holds what, from the headings and from the values under
 * them. A `TableSchema` says which fields to look for.
 */

/** Headings lose units, currency signs and hints: "Notes (Optional)" and "$ Amount" become "notes" and "amount". */
export const heading = (cell?: SheetCell) => key(cellText(cell)).replace(/\((optional|required|[a-z]{3}|[^a-z]*)\)/g, " ").replace(/[$€£₹*#:_]/g, " ").replace(/\s+/g, " ").trim();

export const at = (tab: SheetTab, row: number, column: number) => tab.rows[row]?.[column];
export const width = (tab: SheetTab) => tab.rows.reduce((most, row) => Math.max(most, row.length), 0);
export const isLabel = (cell?: SheetCell) => Boolean(cell && !cell.date && typeof cell.value === "string" && /[a-z]/i.test(cellText(cell)) && !readDate(cell, { dayFirst: false }) && readAmount(cell) === null);
const overlaps = (a: Range, b: Range) => a.firstColumn <= b.lastColumn && b.firstColumn <= a.lastColumn;
export const filled = (tab: SheetTab, row: number, range: { firstColumn: number; lastColumn: number }) => {
  const cells: Array<{ column: number; cell: SheetCell }> = [];
  for (let column = range.firstColumn; column <= range.lastColumn; column += 1) { const cell = at(tab, row, column); if (cell && !isBlank(cell)) cells.push({ column, cell }); }
  return cells;
};

/** How the values under a heading look. Only the first 300 filled cells are needed to tell. */
export const profile = (tab: SheetTab, column: number, firstRow: number, lastRow: number) => {
  let seen = 0; let dates = 0; let numbers = 0; const texts = new Set<string>();
  for (let row = firstRow; row <= lastRow && seen < 300; row += 1) {
    const cell = at(tab, row, column);
    if (!cell || isBlank(cell)) continue;
    seen += 1;
    if (readDate(cell, { dayFirst: false, year: 2000 }) || readDate(cell, { dayFirst: true, year: 2000 })) dates += 1;
    else if (readAmount(cell) !== null) numbers += 1;
    else texts.add(key(cellText(cell)));
  }
  const text = seen - dates - numbers;
  return { seen, dates, numbers, text, distinct: texts.size, values: [...texts], isDate: seen > 0 && dates / seen >= 0.5, isNumber: seen > 0 && numbers / seen >= 0.5, isText: seen > 0 && text / seen >= 0.5 };
};

const looksRight = (kind: ValueKind | undefined, column: ColumnInfo) => column.seen === 0 || kind === undefined
  // Dates can come as plain day numbers.
  || (kind === "number" ? column.isNumber : kind === "date" ? column.isDate || column.isNumber : column.isText);

const matchColumns = <Field extends string>(described: ColumnInfo[], schema: TableSchema<Field>): Columns<Field> => {
  const options: Array<{ field: Field; column: number; score: number }> = [];
  for (const column of described) for (const [field, pattern, score] of schema.rules) {
    // The values decide between look-alike headings, such as "Expense" as a name and as an amount.
    if (!pattern.test(column.label) || !looksRight(schema.kinds[field], column) || schema.accepts?.(field, column) === false) continue;
    options.push({ field, column: column.column, score: score + (column.seen > 0 ? 0.5 : 0) });
  }
  options.sort((a, b) => b.score - a.score || a.column - b.column);
  const columns: Columns<Field> = {}; const used = new Set<number>();
  for (const { field, column } of options) if (columns[field] === undefined && !used.has(column)) { columns[field] = column; used.add(column); }
  return columns;
};

/** Splits a heading row where a second list starts next to the first one. */
const splitHeader = (tab: SheetTab, row: number, listStart: RegExp): Array<{ firstColumn: number; lastColumn: number }> => {
  const cells = filled(tab, row, { firstColumn: 0, lastColumn: (tab.rows[row]?.length || 1) - 1 });
  if (cells.length === 0) return [];
  const runs: typeof cells[] = [[]];
  cells.forEach((cell, index) => { if (index > 0 && cell.column - cells[index - 1].column > 1) runs.push([]); runs[runs.length - 1].push(cell); });
  const isList = (run: typeof cells) => run.length >= 2 && run.some(({ cell }) => listStart.test(heading(cell)));
  const parts: typeof cells[] = [];
  for (const run of runs) {
    if (parts.length > 0 && !(isList(run) && isList(parts[parts.length - 1]))) parts[parts.length - 1].push(...run); else parts.push([...run]);
  }
  return parts.flatMap((part) => {
    // No gap between two lists: the same first heading comes up again.
    const again = part.findIndex(({ cell }, index) => index > 1 && heading(cell) === heading(part[0].cell));
    const halves = again > 0 && isList(part.slice(0, again)) && isList(part.slice(again)) ? [part.slice(0, again), part.slice(again)] : [part];
    return halves.map((half) => ({ firstColumn: half[0].column, lastColumn: half[half.length - 1].column }));
  });
};

const looksLikeHeader = <Field extends string>(tab: SheetTab, row: number, range: { firstColumn: number; lastColumn: number }, schema: TableSchema<Field>) => {
  const cells = filled(tab, row, range);
  if (cells.length < 2 || !cells.every(({ cell }) => isLabel(cell))) return false;
  const labels = cells.map(({ cell }) => heading(cell));
  const known = labels.filter((label) => schema.rules.some(([, pattern]) => pattern.test(label))).length;
  if (known >= 2 && labels.some((label) => schema.rules.some(([field, pattern]) => schema.anchors.includes(field) && pattern.test(label)))) return true;
  // Unusual headings: go by the values right below.
  if (!schema.valuesBelow?.length || cells.length < 3) return false;
  let next = row + 1; while (next < tab.rows.length && next < row + 4 && filled(tab, next, range).length === 0) next += 1;
  const below = filled(tab, next, range);
  return schema.valuesBelow.every((kind) => below.some(({ cell }) => kind === "number" ? readAmount(cell) !== null : readDate(cell, { dayFirst: false }) || readDate(cell, { dayFirst: true })));
};

const hasValue = (cell: SheetCell | undefined, kind?: ValueKind) => kind === "number" ? readAmount(cell) !== null
  : kind === "date" ? Boolean(readDate(cell, { dayFirst: false, year: 2000 }, true) || readDate(cell, { dayFirst: true, year: 2000 }, true)) : !isBlank(cell);

/** The lists in a tab that have headings. Titles, examples and headings without rows are left out. */
export const findTables = <Field extends string>(tab: SheetTab, schema: TableSchema<Field>): FoundTable<Field>[] => {
  const headers: Array<Range & { headerRow: number; fromTable?: string }> = [];
  const lastRow = tab.rows.length - 1;
  for (const table of tab.tables) {
    const range = { firstRow: table.firstRow + 1, lastRow: Math.min(table.lastRow, lastRow), firstColumn: table.firstColumn, lastColumn: table.lastColumn };
    if (looksLikeHeader(tab, table.firstRow, range, schema)) headers.push({ ...range, headerRow: table.firstRow, fromTable: table.name });
  }
  const tables = [...headers];
  for (let row = 0; row <= lastRow; row += 1) {
    for (const part of splitHeader(tab, row, schema.listStart)) {
      const range = { ...part, firstRow: row + 1, lastRow };
      // Where someone made a real table, a stray heading above or below it is not another list.
      if (tables.some((table) => overlaps(table, range)) || !looksLikeHeader(tab, row, part, schema)) continue;
      headers.push({ ...range, headerRow: row });
    }
  }
  const found = headers.map((header): FoundTable<Field> => {
    const next = headers.filter((other) => other !== header && other.headerRow > header.headerRow && overlaps(other, header)).sort((a, b) => a.headerRow - b.headerRow)[0];
    const range = { ...header, lastRow: next ? Math.min(header.lastRow, next.headerRow - 1) : header.lastRow };
    const described = filled(tab, header.headerRow, range).map(({ column, cell }): ColumnInfo => ({ column, label: heading(cell), ...profile(tab, column, range.firstRow, range.lastRow) }));
    const columns = matchColumns(described, schema);
    const unused = () => described.filter(({ column }) => !Object.values(columns).includes(column));
    schema.settle?.(columns, unused());
    const needsHelp: Field[] = [];
    for (const { field, kind, pick, unless = [], never } of schema.fallbacks) {
      if ([field, ...unless].some((name) => columns[name] !== undefined)) continue;
      const fits = unused().filter((column) => (kind === "date" ? column.isDate : kind === "number" ? column.isNumber : column.isText) && !never?.test(column.label));
      if (pick === "most varied") fits.sort((a, b) => b.distinct - a.distinct);
      if (pick === "only" && fits.length > 1) needsHelp.push(field); else if (fits.length > 0) columns[field] = fits[0].column;
    }
    for (const field of schema.required) if (columns[field] === undefined && !needsHelp.includes(field)) needsHelp.push(field);
    return { ...range, id: "", tab, columns, needsHelp };
  });
  const isFilledRow = (table: FoundTable<Field>, row: number) =>
    schema.rowNeeds.every((group) => group.some((field) => table.columns[field] !== undefined && hasValue(at(tab, row, table.columns[field]!), schema.kinds[field])));
  const sized = found.map((table) => { let rows = 0; for (let row = table.firstRow; row <= table.lastRow; row += 1) if (isFilledRow(table, row)) rows += 1; return { table, rows }; });
  const ordinals = new Map<number, number>();
  return sized.filter(({ table, rows }) => {
    if (table.fromTable) return true;
    if (rows === 0 && table.needsHelp.length === 0) return false;
    // A heading that is not followed by its own rows is a leftover: titles and examples come first.
    const rival = sized.some((other) => other.table !== table && other.table.headerRow > table.headerRow && overlaps(other.table, table) && other.rows > rows);
    if (!rival || rows > 2) return true;
    let first = table.firstRow; while (first <= table.lastRow && filled(tab, first, table).length === 0) first += 1;
    return isFilledRow(table, first);
  }).map(({ table }) => {
    const ordinal = ordinals.get(table.firstColumn) || 0; ordinals.set(table.firstColumn, ordinal + 1);
    return { ...table, id: tableId(tab, table.firstColumn, ordinal) };
  });
};

export const tableId = (tab: SheetTab, firstColumn: number, ordinal = 0) => `${tab.title}:${firstColumn}:${ordinal}`;
