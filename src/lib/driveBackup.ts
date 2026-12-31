import { requestGoogleToken } from './priceSheetClient';
import type { NexusExportData } from './dataPortability';

/** The name that Nexus has always used, so that a copy from before is found. */
const FILE = 'portfolio_data.json';
const REFUSED = 'Google Drive did not answer. Please try again.';

async function ask(token: string, url: string, init: RequestInit = {}) {
  const response = await fetch(url, { ...init, headers: { Authorization: `Bearer ${token}` } }).catch(() => null);
  if (!response?.ok) throw new Error(REFUSED);
  return response;
}

async function findCopy(token: string): Promise<{ id: string; modifiedTime?: string } | null> {
  const query = new URLSearchParams({ q: `name='${FILE}' and trashed=false`, spaces: 'drive', orderBy: 'modifiedTime desc', fields: 'files(id,modifiedTime)' });
  // A failed search must not look like "no copy": saving would then make a second one.
  const { files } = await (await ask(token, `https://www.googleapis.com/drive/v3/files?${query}`)).json();
  return files?.[0] ?? null;
}

/** Call from a tap, because Google may open a window. */
export async function saveToDrive(data: NexusExportData) {
  const token = await requestGoogleToken();
  const copy = await findCopy(token);
  const body = new FormData();
  body.append('metadata', new Blob([JSON.stringify({ name: FILE, mimeType: 'application/json' })], { type: 'application/json' }));
  body.append('file', new Blob([JSON.stringify(data)], { type: 'application/json' }));
  await ask(token, `https://www.googleapis.com/upload/drive/v3/files${copy ? `/${copy.id}` : ''}?uploadType=multipart`, { method: copy ? 'PATCH' : 'POST', body });
}

/** What the copy holds. The caller shows it before anything changes. */
export async function loadFromDrive(): Promise<{ raw: unknown; savedAt?: string }> {
  const token = await requestGoogleToken();
  const copy = await findCopy(token);
  if (!copy) throw new Error('There is no copy from Nexus in your Google Drive yet.');
  const response = await ask(token, `https://www.googleapis.com/drive/v3/files/${copy.id}?alt=media`);
  return { raw: await response.json().catch(() => null), savedAt: copy.modifiedTime };
}
