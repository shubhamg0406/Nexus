import { StatementError } from '../statements/types';

/** A piece of text and where it stands on the page, in points from the bottom left. */
export interface Piece { text: string; x: number; right: number; y: number; size: number }
export interface Page {
  pieces: Piece[];
  /** Text that runs up the side, such as the mark that names the issuer. */
  sideways: string;
}

export const MAX_PDF_BYTES = 10 * 1024 * 1024;
export const MAX_PDF_PAGES = 300;
const MAX_PIECES = 600_000;

export class PasswordError extends StatementError {
  constructor() {
    super('This password does not open the PDF.');
    this.name = 'PasswordError';
  }
}

const loadReader = async () => {
  const [reader, worker] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.min.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]);
  if (typeof window !== 'undefined') reader.GlobalWorkerOptions.workerSrc = worker.default;
  return reader;
};

const isNumber = (text: string) => /^-?[\d,]+(\.\d+)?$|^\.\d+$/.test(text);

/** Two numbers from neighbouring columns can arrive as one text when they are printed close together. */
function splitNumbers(piece: Piece): Piece[] {
  const words = piece.text.split(/\s+/);
  if (words.length < 2 || !words.every(isNumber)) return [piece];
  const step = (piece.right - piece.x) / piece.text.length;
  let from = 0;
  return words.map((text) => {
    const at = piece.text.indexOf(text, from);
    from = at + text.length;
    return { ...piece, text, x: piece.x + at * step, right: piece.x + from * step };
  });
}

/**
 * Reads the text of a PDF on this device. Nothing is sent anywhere: the reader is Nexus's own copy of PDF.js, it
 * gets the bytes and no address, and it runs no script from the file. What it reports is never shown or logged,
 * because it could quote the file.
 */
export async function readPdf(data: Uint8Array, password: string): Promise<Page[]> {
  if (data.length > MAX_PDF_BYTES) throw new StatementError('This PDF is larger than 10 MB, so it is probably not a statement.');
  if (!new TextDecoder('latin1').decode(data.subarray(0, 1024)).includes('%PDF-')) throw new StatementError('This is not a PDF.');
  let reader: Awaited<ReturnType<typeof loadReader>>;
  try {
    reader = await loadReader();
  } catch {
    throw new StatementError('The PDF reader did not load. Check your connection and reload Nexus. If it fails again, use a computer.');
  }
  // It never leaves a page's own fonts, pictures or forms to run: only text is asked for.
  const task = reader.getDocument({ data, password, enableXfa: false, useWasm: false, disableFontFace: true, useSystemFonts: false, isOffscreenCanvasSupported: false, maxImageSize: 0, verbosity: 0 });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > MAX_PDF_PAGES) throw new StatementError(`This PDF has more than ${MAX_PDF_PAGES} pages. Ask for a statement over a shorter period.`);
    const pages: Page[] = [];
    let count = 0;
    for (let number = 1; number <= pdf.numPages; number += 1) {
      const page = await pdf.getPage(number);
      const { items } = await page.getTextContent();
      count += items.length;
      if (count > MAX_PIECES) throw new StatementError('This PDF holds far more text than a statement. Nothing was read.');
      pages.push(toPage(items as TextItem[]));
      page.cleanup();
    }
    if (pages.reduce((total, { pieces }) => total + pieces.length, 0) < 20) throw new StatementError('This PDF is a picture without text, so Nexus cannot read it. Use the PDF from the e-mail, not a scan or a photo.');
    return pages;
  } catch (failure) {
    if (failure instanceof StatementError) throw failure;
    if ((failure as Error)?.name === 'PasswordException') throw new PasswordError();
    throw new StatementError('Nexus could not open this PDF. Download it again. If it fails again, use a computer.');
  } finally {
    await task.destroy().catch(() => undefined);
  }
}

interface TextItem { str?: string; transform: number[]; width: number; height: number }

function toPage(items: TextItem[]): Page {
  const pieces: Piece[] = [];
  let sideways = '';
  for (const { str, transform, width } of items) {
    const text = str?.trim();
    if (!text) continue;
    const [a, b, , , x, y] = transform;
    if (Math.abs(b) > Math.abs(a)) {
      sideways += text;
      continue;
    }
    // Statements repeat labels in Indian scripts, on top of the English ones.
    if (!/[\x21-\x7e]/.test(text)) continue;
    const lead = str!.length - str!.trimStart().length;
    const start = x + (width * lead) / str!.length;
    pieces.push(...splitNumbers({ text, x: start, right: start + (width * text.length) / str!.length, y, size: Math.abs(a) || 8 }));
  }
  return { pieces: withoutTwins(pieces), sideways };
}

/** Some statements print every text twice, about a point apart. */
function withoutTwins(pieces: Piece[]) {
  const byText = new Map<string, Piece[]>();
  return pieces.filter((piece) => {
    const same = byText.get(piece.text) ?? [];
    if (same.some((other) => Math.abs(other.y - piece.y) <= 1.5 && piece.x < other.right && other.x < piece.right)) return false;
    byText.set(piece.text, [...same, piece]);
    return true;
  });
}
