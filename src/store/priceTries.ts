/**
 * When this device last looked each price up by itself, and how often in a row that did not help.
 * It is stored, so closing and opening Nexus does not start every failed lookup again.
 */
export type PriceTries = Record<string, { at: number; misses: number }>;

const FIRST_WAIT_MS = 30 * 60 * 1000;
const LONGEST_WAIT_MS = 4 * 60 * 60 * 1000;
const PERSON_WAIT_MS = 24 * 60 * 60 * 1000;
const getKey = (uid: string) => `nexus.priceTries.v1.${uid}`;

export function readPriceTries(uid: string): PriceTries {
  try {
    const saved = JSON.parse(window.localStorage.getItem(getKey(uid)) || '{}');
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  } catch {
    return {};
  }
}

export function savePriceTries(uid: string, tries: PriceTries) {
  try {
    window.localStorage.setItem(getKey(uid), JSON.stringify(tries));
  } catch {
    // Storage can be full or blocked; the waits then last for this visit only.
  }
}

/**
 * Half an hour after a lookup, then 1, 2 and at most 4 hours while lookups keep giving nothing new.
 * A row only a person can fix is tried once a day. Editing it removes its entry, so it is tried at once.
 */
export function isWaiting(tries: PriceTries, id: string, now: number, needsPerson = false) {
  const last = tries[id];
  if (!last || typeof last.at !== 'number' || last.at > now) return false;
  if (needsPerson && last.misses > 0) return now - last.at <= PERSON_WAIT_MS;
  const doublings = Math.max(0, (Number(last.misses) || 0) - 1);
  return now - last.at <= Math.min(FIRST_WAIT_MS * 2 ** doublings, LONGEST_WAIT_MS);
}
