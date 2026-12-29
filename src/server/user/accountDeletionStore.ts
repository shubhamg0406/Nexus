import { getFirebaseAdminAuth } from '../firebaseAdmin.js';
import { AI_RUNS_COLLECTION } from '../ai/aiRunStore.js';
import { HOUSEHOLD_LINKS_COLLECTION } from '../integrations/householdLinkStore.js';
import { disconnectUpstox } from '../providers/upstox/upstoxService.js';
import type { StorageAdapter } from '../storage/adapter.js';
import { createFirebaseAdapter } from '../storage/firebaseAdapter.js';
import { getStorageAdapter } from '../storage/index.js';
import { HISTORICAL_PRICES_COLLECTION } from './historicalImportStore.js';
import { MEMBER_PROFILES_COLLECTION } from './profileLinkingStore.js';

const PORTFOLIOS_COLLECTION = 'portfolios';

interface PortfolioMember {
  email: string;
  role: 'owner' | 'partner';
  uid?: string;
}

interface PortfolioDocument {
  id: string;
  members?: PortfolioMember[];
  memberEmails?: string[];
  ownerUid?: string;
  ownerEmail?: string;
  isPersonal?: boolean;
  [key: string]: unknown;
}

function getPersonalPortfolioId(uid: string): string {
  return `user-${uid}`;
}

async function deleteWhere(collection: string, field: string, value: string): Promise<number> {
  const adapter = getStorageAdapter();
  const docs = await adapter.queryWhere<{ id: string }>(collection, field, '==', value);
  if (docs.length === 0) return 0;

  const batch = adapter.batch();
  for (const doc of docs) batch.delete(collection, doc.id);
  await batch.commit();
  return docs.length;
}

async function deleteDocIfExists(collection: string, docId: string): Promise<number> {
  return await getStorageAdapter().takeDoc(collection, docId) ? 1 : 0;
}

export async function deleteUserData(uid: string, email?: string): Promise<{ deleted: Record<string, number> }> {
  const normalizedEmail = email?.trim().toLowerCase() || '';

  // Ends the Upstox session while its token is still stored.
  await disconnectUpstox(uid).catch((error) => console.warn('Could not end the Upstox session:', error));

  const deleted: Record<string, number> = {
    externalConnections: await deleteWhere('external_connections', 'uid', uid),
    externalAccounts: await deleteWhere('external_accounts', 'uid', uid),
    externalHoldings: await deleteWhere('external_holdings', 'uid', uid),
    externalOverrides: await deleteWhere('external_asset_overrides', 'uid', uid),
    externalSyncRuns: await deleteWhere('external_sync_runs', 'uid', uid),
    externalOAuthStates: await deleteWhere('external_oauth_states', 'uid', uid),
    splitwiseConnections: await deleteDocIfExists('splitwise_connections', uid),
    splitwiseOAuthStates: await deleteDocIfExists('splitwise_oauth_states', uid),
    aiCredentials: await deleteDocIfExists('user_ai_credentials', uid),
    aiRuns: await deleteWhere(AI_RUNS_COLLECTION, 'uid', uid),
    historicalPrices: await deleteWhere(HISTORICAL_PRICES_COLLECTION, 'uid', uid),
    householdLinks: await deleteWhere(HOUSEHOLD_LINKS_COLLECTION, 'uid', uid),
    memberProfiles: await deleteWhere(MEMBER_PROFILES_COLLECTION, 'linkedByUid', uid)
      + (normalizedEmail ? await deleteWhere(MEMBER_PROFILES_COLLECTION, 'email', normalizedEmail) : 0),
    migration: await deleteDocIfExists('user_migrations', `migration-${uid}`),
    workspaceOwnership: await deleteDocIfExists('user_workspace_ownership', uid),
    onboarding: await deleteDocIfExists('user_onboarding', uid),
    personalPortfolio: 0,
    sharedPortfolios: 0,
  };

  // Portfolios live in Firestore even when another database holds the server-side records.
  const firestore = createFirebaseAdapter();
  const personalPortfolioId = getPersonalPortfolioId(uid);
  if (await firestore.getDoc(PORTFOLIOS_COLLECTION, personalPortfolioId)) {
    await firestore.deleteDoc(PORTFOLIOS_COLLECTION, personalPortfolioId);
    deleted.personalPortfolio = 1;
  }

  const shared = new Map(
    [
      ...(normalizedEmail
        ? await firestore.queryWhere<PortfolioDocument>(PORTFOLIOS_COLLECTION, 'memberEmails', 'array-contains', normalizedEmail)
        : []),
      ...await firestore.queryWhere<PortfolioDocument>(PORTFOLIOS_COLLECTION, 'ownerUid', '==', uid),
    ].map((portfolio) => [portfolio.id, portfolio]),
  );
  for (const portfolio of shared.values()) {
    await leaveSharedPortfolio(firestore, portfolio, uid, normalizedEmail);
    deleted.sharedPortfolios += 1;
  }

  return { deleted };
}

/** Removes the user. If they were the only owner, the first remaining member takes over. */
async function leaveSharedPortfolio(
  firestore: StorageAdapter,
  portfolio: PortfolioDocument,
  uid: string,
  normalizedEmail: string,
): Promise<void> {
  const remaining = (Array.isArray(portfolio.members) ? portfolio.members : []).filter(
    (member) => member.uid !== uid && (member.email || '').toLowerCase() !== normalizedEmail,
  );
  if (remaining.length === 0) {
    await firestore.deleteDoc(PORTFOLIOS_COLLECTION, portfolio.id);
    return;
  }

  const owner = remaining.find((member) => member.role === 'owner') ?? remaining[0];
  const isOwnedByUser = portfolio.ownerUid === uid
    || (Boolean(normalizedEmail) && portfolio.ownerEmail?.toLowerCase() === normalizedEmail);
  await firestore.updateDoc(PORTFOLIOS_COLLECTION, portfolio.id, {
    members: remaining.map((member) => (member === owner ? { ...member, role: 'owner' } : member)),
    memberEmails: remaining.map((member) => member.email.toLowerCase()),
    ...(isOwnedByUser ? { ownerUid: owner.uid || '', ownerEmail: owner.email } : {}),
    updatedAt: Date.now(),
  });
}

export async function deleteFirebaseAuthUser(uid: string): Promise<void> {
  await getFirebaseAdminAuth().deleteUser(uid);
}
