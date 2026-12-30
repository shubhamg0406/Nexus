/// <reference types="vite/client" />
import { buildSheetRow, parseSheetRow, type SheetQuotes } from './priceSheet';

/**
 * Talks to Google with the `drive.file` permission, which reaches only files this app created.
 * The access token lasts about an hour, stays in memory and is never saved or sent to our server.
 */
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const SCRIPT_URL = 'https://accounts.google.com/gsi/client';
const SHEET_TITLE = 'Nexus Prices';
const HEADER = ['Symbol', 'Price', 'Previous close', 'Currency', 'Time'];
/** Up to 4 formulas a row, so a sheet never holds more than 160 Google Finance calls at once. */
export const SHEET_BATCH_ROWS = 40;
const FIRST_WAITS_MS = [2000, 3000, 5000];
const SECOND_WAITS_MS = [3000, 5000];
const RETRY_WAITS_MS = [5000, 15_000, 30_000];

export type PriceSheetProblem = 'signin' | 'missing' | 'blocked' | 'unavailable';

const PROBLEM_TEXT: Record<PriceSheetProblem, string> = {
  signin: 'Google needs you to sign in again. Tap refresh to continue.',
  missing: 'The Nexus Prices sheet was deleted or moved to the trash. Connect again to make a new one.',
  blocked: 'Google refused access to the price sheet. Connect again and allow the file permission.',
  unavailable: 'Google Sheets did not answer. Nexus used its other price sources.',
};

export class PriceSheetError extends Error {
  constructor(readonly problem: PriceSheetProblem) {
    super(PROBLEM_TEXT[problem]);
  }
}

export function getGoogleClientId(): string {
  return import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim() ?? '';
}

let token: { value: string; expiresAt: number } | null = null;
let scriptRequest: Promise<void> | null = null;

/** Load this ahead of the tap: a browser may block a sign-in window that opens long after one. */
export function preloadGoogleSignIn(): Promise<void> {
  if ((window as any).google?.accounts?.oauth2) return Promise.resolve();
  scriptRequest ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      scriptRequest = null;
      script.remove();
      reject(new PriceSheetError('unavailable'));
    };
    document.head.appendChild(script);
  });
  return scriptRequest;
}

export function hasGoogleToken(now: number = Date.now()) {
  return token !== null && token.expiresAt > now;
}

export function forgetGoogleToken() {
  token = null;
}

/** Call from a tap. Google asks for consent the first time and otherwise answers without questions. */
export async function requestGoogleToken(): Promise<string> {
  if (token && hasGoogleToken()) return token.value;
  await preloadGoogleSignIn();
  const response = await new Promise<any>((resolve, reject) => {
    (window as any).google.accounts.oauth2.initTokenClient({
      client_id: getGoogleClientId(),
      scope: SCOPE,
      callback: resolve,
      error_callback: () => reject(new PriceSheetError('signin')),
    }).requestAccessToken({ prompt: '' });
  });
  if (!response?.access_token) throw new PriceSheetError('signin');
  if (!String(response.scope ?? '').split(' ').includes(SCOPE)) throw new PriceSheetError('blocked');
  // A minute early, so a refresh does not start with a token that is about to end.
  token = { value: response.access_token, expiresAt: Date.now() + (Number(response.expires_in) - 60) * 1000 };
  return token.value;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function callGoogle(accessToken: string, url: string, init: { method?: string; body?: unknown } = {}): Promise<any> {
  for (let attempt = 0; ; attempt += 1) {
    const response = await fetch(url, {
      method: init.method ?? 'GET',
      headers: { Authorization: `Bearer ${accessToken}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
    }).catch(() => null);
    if (response?.ok) return response.json();
    if (response?.status === 401) {
      token = null;
      throw new PriceSheetError('signin');
    }
    if (response?.status === 404) throw new PriceSheetError('missing');
    if (response?.status === 403) throw new PriceSheetError('blocked');
    const canRetry = !response || response.status === 429 || response.status >= 500;
    if (!canRetry || attempt >= RETRY_WAITS_MS.length) throw new PriceSheetError('unavailable');
    await sleep(RETRY_WAITS_MS[attempt]);
  }
}

/** Finds the sheet this app made earlier, perhaps on another device, or creates it. */
export async function openPriceSheet(accessToken: string): Promise<string> {
  const query = new URLSearchParams({
    q: "appProperties has { key='nexus' and value='prices' } and trashed = false",
    fields: 'files(id)',
    pageSize: '1',
  });
  const found = await callGoogle(accessToken, `https://www.googleapis.com/drive/v3/files?${query}`);
  if (found.files?.[0]?.id) return found.files[0].id;

  const created = await callGoogle(accessToken, 'https://www.googleapis.com/drive/v3/files?fields=id', {
    method: 'POST',
    body: { name: SHEET_TITLE, mimeType: 'application/vnd.google-apps.spreadsheet', appProperties: { nexus: 'prices' } },
  });
  // Trade times are read as UTC.
  await callGoogle(accessToken, `${sheetApi(created.id)}:batchUpdate`, {
    method: 'POST',
    body: { requests: [{ updateSpreadsheetProperties: { properties: { timeZone: 'Etc/GMT' }, fields: 'timeZone' } }] },
  });
  return created.id;
}

export function getPriceSheetUrl(fileId: string) {
  return `https://docs.google.com/spreadsheets/d/${encodeURIComponent(fileId)}`;
}

const sheetApi = (fileId: string) => `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(fileId)}`;

async function writeRows(accessToken: string, fileId: string, symbols: string[]) {
  // Clearing first makes Google calculate every formula again, which also frees a stuck #N/A.
  await callGoogle(accessToken, `${sheetApi(fileId)}/values/A1:E${SHEET_BATCH_ROWS + 1}:clear`, { method: 'POST', body: {} });
  const values = [HEADER, ...symbols.map((symbol, index) => buildSheetRow(symbol, index + 2))];
  await callGoogle(accessToken, `${sheetApi(fileId)}/values/A1:E${values.length}?valueInputOption=USER_ENTERED`, {
    method: 'PUT',
    body: { values },
  });
}

async function readRows(accessToken: string, fileId: string, symbols: string[]): Promise<SheetQuotes> {
  const data = await callGoogle(
    accessToken,
    `${sheetApi(fileId)}/values/A2:E${symbols.length + 1}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`,
  );
  const now = Date.now();
  return Object.fromEntries(symbols.flatMap((symbol, index) => {
    const quote = parseSheetRow(symbol, data.values?.[index], now);
    return quote ? [[symbol, quote]] : [];
  }));
}

/**
 * Prices as many symbols as Google knows. `onQuotes` gets each batch as it settles, so what was read
 * before a failure is kept; a symbol that never arrives is simply missing.
 */
export async function readPriceSheet(
  accessToken: string,
  fileId: string,
  symbols: string[],
  onQuotes: (quotes: SheetQuotes) => void,
) {
  // The file API still answers for a sheet in the trash, and the sheet API would keep writing to it.
  const file = await callGoogle(accessToken, `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=trashed`);
  if (file.trashed) throw new PriceSheetError('missing');

  for (let start = 0; start < symbols.length; start += SHEET_BATCH_ROWS) {
    let waiting = symbols.slice(start, start + SHEET_BATCH_ROWS);
    for (const waits of [FIRST_WAITS_MS, SECOND_WAITS_MS]) {
      if (waiting.length === 0) break;
      const written = waiting;
      await writeRows(accessToken, fileId, written);
      for (const wait of waits) {
        await sleep(wait);
        const quotes = await readRows(accessToken, fileId, written);
        onQuotes(quotes);
        waiting = written.filter((symbol) => !quotes[symbol]);
        if (waiting.length === 0) break;
      }
    }
  }
}
