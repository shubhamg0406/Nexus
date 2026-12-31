import { deleteSetting, getSetting } from '../store/db';

/** Where earlier versions kept keys that nothing ever read. They are never shown and never in a backup. */
const PREFIXES = ['nexus:provider-key:', 'nexus:provider-pref:'];
const brokerKeys = (uid: string) => `user-broker-connections:${uid}`;
const SECRET = ['clientId', 'clientSecret', 'accessToken'];

function namesOnDevice(prefixes: string[]) {
  try { return Object.keys(window.localStorage).filter((name) => prefixes.some((prefix) => name.startsWith(prefix))); } catch { return []; }
}

export async function hasOldKeys(uid: string): Promise<boolean> {
  if (namesOnDevice(PREFIXES.slice(0, 1)).length > 0) return true;
  const brokers = await getSetting<Record<string, Record<string, unknown> | undefined>>(brokerKeys(uid));
  return Object.values(brokers ?? {}).some((broker) => SECRET.some((field) => Boolean(broker?.[field])));
}

export async function removeOldKeys(uid: string): Promise<void> {
  await deleteSetting(brokerKeys(uid));
  for (const name of namesOnDevice(PREFIXES)) window.localStorage.removeItem(name);
}
