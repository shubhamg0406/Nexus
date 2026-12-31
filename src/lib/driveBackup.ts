import { requestGoogleToken } from './priceSheetClient';
import type { NexusExportData } from './dataPortability';

const FILE = 'nexus-backup.json';
/** What the button of earlier versions saved. Nexus reads it and never writes it: there may be something in it. */
const OLD_FILE = 'portfolio_data.json';
const REFUSED = 'Google Drive did not answer. Please try again.';

async function ask(token: string, url: string, init: RequestInit = {}) {
  const response = await fetch(url, { ...init, headers: { Authorization: `Bearer ${token}` } }).catch(() => null);
  if (!response?.ok) throw new Error(REFUSED);
  return response;
}

async function findCopy(token: string, name: string): Promise<{ id: string; modifiedTime?: string } | null> {
  const query = new URLSearchParams({ q: `name='${name}' and trashed=false`, spaces: 'drive', orderBy: 'modifiedTime desc', fields: 'files(id,modifiedTime)' });
  // A failed search must not look like "no copy": saving would then make a second one.
  const { files } = await (await ask(token, `https://www.googleapis.com/drive/v3/files?${query}`)).json();
  return files?.[0] ?? null;
}

/** Call from a tap, because Google may open a window. */
export async function saveToDrive(data: NexusExportData) {
  const token = await requestGoogleToken();
  const copy = await findCopy(token, FILE);
  const body = new FormData();
  body.append('metadata', new Blob([JSON.stringify({ name: FILE, mimeType: 'application/json' })], { type: 'application/json' }));
  body.append('file', new Blob([JSON.stringify(data)], { type: 'application/json' }));
  await ask(token, `https://www.googleapis.com/upload/drive/v3/files${copy ? `/${copy.id}` : ''}?uploadType=multipart`, { method: copy ? 'PATCH' : 'POST', body });
}

export interface DriveCopy { raw: unknown; savedAt?: string; /** There is one from an earlier version as well. */ hasOlder: boolean }

/** What the copy holds. The caller shows it before anything changes. */
export async function loadFromDrive(isOlder = false): Promise<DriveCopy> {
  const token = await requestGoogleToken();
  const [copy, old] = await Promise.all([isOlder ? null : findCopy(token, FILE), findCopy(token, OLD_FILE)]);
  const file = copy ?? old;
  if (!file) throw new Error('There is no copy from Nexus in your Google Drive yet.');
  const response = await ask(token, `https://www.googleapis.com/drive/v3/files/${file.id}?alt=media`);
  return { raw: await response.json().catch(() => null), savedAt: file.modifiedTime, hasOlder: Boolean(copy && old) };
}
