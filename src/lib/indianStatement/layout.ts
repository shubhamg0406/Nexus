import type { Page, Piece } from './pdf';

/**
 * Puts the loose texts of a page back into table rows and cells. The distances are the ones casparser found in
 * CDSL and NSDL statements (MIT, see public/third-party-notices.txt): lines within a row are about 7 points apart, rows about 11.
 */
const SAME_LINE = 1.5;
const SAME_ROW = 9;
const SAME_COLUMN = 3;

export interface Cell { text: string; x: number }
export interface Row { cells: Cell[]; text: string }

function toLines(pieces: Piece[], tolerance = SAME_LINE): Piece[][] {
  const lines: Piece[][] = [];
  for (const piece of [...pieces].sort((left, right) => right.y - left.y || left.x - right.x)) {
    const line = lines[lines.length - 1];
    if (line && line[0].y - piece.y <= tolerance) line.push(piece);
    else lines.push([piece]);
  }
  return lines.map((line) => line.sort((left, right) => left.x - right.x));
}

/** Text below text in one column belongs to one cell. */
function toCells(pieces: Piece[]): Cell[] {
  const columns: Piece[][] = [];
  for (const piece of pieces) {
    const column = columns.find((candidate) => {
      const last = candidate[candidate.length - 1];
      const drop = last.y - piece.y;
      return drop > SAME_LINE && drop <= SAME_ROW && Math.abs(last.x - piece.x) <= SAME_COLUMN;
    });
    if (column) column.push(piece);
    else columns.push([piece]);
  }
  return columns
    // A hyphen that only marks the end of a line is not part of an ISIN or a number.
    .map((column) => ({ x: column[0].x, text: column.map(({ text }) => text).join('\n').replace(/[\u00ad\u0002\ufffe]\n?/g, '') }))
    .sort((left, right) => left.x - right.x);
}

export function toRows(pages: Page[]): Row[] {
  return pages.flatMap(({ pieces }) => {
    const rows: Piece[][] = [];
    let lastY = Infinity;
    for (const line of toLines(pieces)) {
      if (rows.length > 0 && lastY - line[0].y <= SAME_ROW) rows[rows.length - 1].push(...line);
      else rows.push([...line]);
      lastY = line[0].y;
    }
    return rows.map((row) => {
      const cells = toCells(row);
      return { cells, text: cells.map(({ text }) => text.replace(/\n/g, ' ')).join(' ') };
    });
  });
}

/** Whole lines of text, for statements that are read as sentences and not as tables. */
export function toTextLines(pages: Page[]): string[] {
  return pages.flatMap(({ pieces }) => toLines(pieces, 2).map((line) => line.reduce((text, piece, index) => {
    if (index === 0) return piece.text;
    const gap = piece.x - line[index - 1].right;
    return `${text}${gap > Math.max(1, piece.size * 0.15) ? ' ' : ''}${piece.text}`;
  }, '')));
}
