/** Copied from VibeBudget's sheet reader, so both apps find lists the same way. */

/** One spreadsheet cell: the raw value, the text a person sees, and the day when it holds a date. */
export interface SheetCell {
  value: string | number | boolean | null; text: string; date?: string;
  /** The currency its number format names. */
  currency?: "CAD" | "INR" | "USD";
  /** Shown day first, so what a person sees is what was meant. */
  isDayFirst?: boolean;
}

export interface SheetTable { name: string; firstRow: number; lastRow: number; firstColumn: number; lastColumn: number }

/** `dropdowns` lists the choices of a column that has a dropdown, by column number. */
export interface SheetTab { id: string; title: string; hidden: boolean; rows: SheetCell[][]; tables: SheetTable[]; dropdowns?: Record<number, string[]> }

export interface Range { firstRow: number; lastRow: number; firstColumn: number; lastColumn: number }

/** Which column holds which field, counted from 0. */
export type Columns<Field extends string> = Partial<Record<Field, number>>;

export type ValueKind = "date" | "number" | "text";

/** A column with its heading and how the values under it look. */
export interface ColumnInfo {
  column: number; label: string;
  seen: number; dates: number; numbers: number; text: number; distinct: number; values: string[];
  isDate: boolean; isNumber: boolean; isText: boolean;
}

/** What to do about a field that no heading names. */
export interface Fallback<Field extends string> {
  field: Field; kind: ValueKind;
  /** "first" match, the "only" match (asks when there are several), or the text column with the "most varied" values. */
  pick: "first" | "only" | "most varied";
  /** Not needed when one of these is there. */
  unless?: Field[];
  /** Headings that are never this field. */
  never?: RegExp;
}

/** Describes the lists to look for. Everything particular to one app is in here. */
export interface TableSchema<Field extends string> {
  /** Heading patterns, matched against the text `heading` returns. The highest score wins. */
  rules: Array<[Field, RegExp, number]>;
  /** What the values must look like. Leave a field out when anything goes. */
  kinds: Partial<Record<Field, ValueKind>>;
  /** A heading row names at least one of these, and two known fields in all. */
  anchors: Field[];
  /** Also take a row of unknown headings when the first row under it holds all of these. */
  valuesBelow?: Array<"date" | "number">;
  /** A heading that starts a list, to tell two lists side by side from one wide list. */
  listStart: RegExp;
  /** A row counts as filled when it has a value for one field of each group. */
  rowNeeds: Field[][];
  /** Asked about when still missing at the end. */
  required: Field[];
  fallbacks: Fallback<Field>[];
  /** Picking a field by hand also clears these. */
  replaces?: Partial<Record<Field, Field[]>>;
  /** An extra check on a column whose heading matches. */
  accepts?: (field: Field, column: ColumnInfo) => boolean;
  /** Changes the matched columns before the fallbacks run. */
  settle?: (columns: Columns<Field>, unused: ColumnInfo[]) => void;
}

/** A list found in a tab. `headerRow` is -1 when it has no headings. */
export interface FoundTable<Field extends string> extends Range {
  /** Stays the same while the tab's name and the list's first column do. */
  id: string;
  tab: SheetTab; headerRow: number; columns: Columns<Field>;
  /** Fields that a person has to point out. */
  needsHelp: Field[];
  /** The name of the table someone made in the sheet, if they did. */
  fromTable?: string; headerless?: boolean;
}
