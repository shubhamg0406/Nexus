/** Write semantics shared by every storage driver, matching Firestore's `set`, `set merge` and `update`. */

export type DocumentData = Record<string, unknown>;

export type WriteMode = 'replace' | 'merge' | 'update';

export type BatchOperation =
  | { type: 'set'; collection: string; docId: string; data: DocumentData }
  | { type: 'delete'; collection: string; docId: string };

export const DELETE_SENTINEL = { __deleteSentinel: true };

export function isDeleteSentinel(value: unknown): boolean {
  return value !== null && typeof value === 'object' && (value as DocumentData).__deleteSentinel === true;
}

function isPlainObject(value: unknown): value is DocumentData {
  return value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;
}

function mergeFields(existing: DocumentData, patch: DocumentData, deep: boolean): DocumentData {
  const result = { ...existing };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (isDeleteSentinel(value)) {
      delete result[key];
    } else if (deep && isPlainObject(value) && Object.keys(value).length > 0) {
      result[key] = mergeFields(isPlainObject(result[key]) ? (result[key] as DocumentData) : {}, value, true);
    } else {
      result[key] = value;
    }
  }
  return result;
}

export function applyWrite(existing: DocumentData | null, data: DocumentData, mode: WriteMode): DocumentData {
  return mergeFields(mode === 'replace' ? {} : existing ?? {}, data, mode === 'merge');
}

export function readUid(data: DocumentData): string | null {
  return typeof data.uid === 'string' && data.uid ? data.uid : null;
}

export function matchesFilter(doc: DocumentData, field: string, op: '==' | 'array-contains', value: unknown) {
  const candidate = doc[field];
  if (op === '==') return candidate === value;
  return Array.isArray(candidate) && candidate.includes(value);
}
