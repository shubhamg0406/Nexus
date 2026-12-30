import type { SheetQuotes } from './priceSheet';

/** What this device remembers about the sheet. Google's prices stay here and are never saved to the portfolio. */
export interface PriceSheetConnection {
  fileId: string;
  quotes: SheetQuotes;
}

const getKey = (uid: string) => `nexus.priceSheet.v1.${uid}`;

export function readPriceSheetConnection(uid: string): PriceSheetConnection | null {
  try {
    const saved = JSON.parse(window.localStorage.getItem(getKey(uid)) || 'null');
    return typeof saved?.fileId === 'string' ? { fileId: saved.fileId, quotes: saved.quotes ?? {} } : null;
  } catch {
    return null;
  }
}

export function savePriceSheetConnection(uid: string, connection: PriceSheetConnection | null) {
  try {
    if (connection) window.localStorage.setItem(getKey(uid), JSON.stringify(connection));
    else window.localStorage.removeItem(getKey(uid));
  } catch {
    // Storage can be full or blocked; the connection still works for this visit.
  }
}
