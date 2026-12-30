import { getStorageAdapter } from '../storage/index.js';

export const HOUSEHOLD_LINKS_COLLECTION = 'household_links';

type HouseholdLink = { id: string; portfolioId: string; uid: string; createdAt: number };

/**
 * Any member can edit a portfolio's member list, so a uid written there proves nothing. A person's
 * accounts are shared with a household only after they opened that portfolio while signed in.
 */
export async function linkUserToHousehold(portfolioId: string, uid: string) {
  const id = `${portfolioId}:${uid}`;
  const adapter = getStorageAdapter();
  if (await adapter.getDoc(HOUSEHOLD_LINKS_COLLECTION, id)) return;
  const link: HouseholdLink = { id, portfolioId, uid, createdAt: Date.now() };
  await adapter.setDoc(HOUSEHOLD_LINKS_COLLECTION, id, link);
}

/** Uids linked to the household. Links of people who are no longer listed as members are removed. */
export async function listLinkedMembers(portfolioId: string, currentMemberUids: string[]) {
  const adapter = getStorageAdapter();
  const links = await adapter.queryWhere<HouseholdLink>(HOUSEHOLD_LINKS_COLLECTION, 'portfolioId', '==', portfolioId);
  const isCurrent = (link: HouseholdLink) => currentMemberUids.includes(link.uid);
  await Promise.all(
    links.filter((link) => !isCurrent(link)).map((link) => adapter.deleteDoc(HOUSEHOLD_LINKS_COLLECTION, link.id)),
  );
  return new Set(links.filter(isCurrent).map((link) => link.uid));
}
