import crypto from 'crypto';
import {
  getExternalConnection,
  sanitizeExternalConnection,
  upsertExternalConnection,
  updateExternalConnectionStatus,
} from '../../connections/connectionStore.js';
import {
  deactivateMissingExternalAccounts,
  listExternalAccounts,
  upsertExternalAccounts,
} from '../../connections/accountStore.js';
import {
  deactivateAllExternalHoldings,
  deactivateMissingExternalHoldings,
  listActiveExternalHoldings,
  listExternalAssetOverrides,
  upsertExternalAssetOverride,
  getExternalAssetOverride,
  upsertExternalHoldings,
} from '../../connections/holdingStore.js';
import { finishExternalSyncRun, listLatestSyncRuns, startExternalSyncRun } from '../../connections/syncRunStore.js';
import { decryptJson } from '../../security/encryption.js';
import { UserFacingError } from '../../http/userFacingError.js';
import { getStorageAdapter } from '../../storage/index.js';
import type { ExternalAccount, ExternalAssetOverride, ExternalConnection, ExternalConnectionStatus, ExternalHolding } from '../types.js';
import { UpstoxApiError, UpstoxClient } from './upstoxClient.js';
import { UpstoxAdapter } from './upstoxAdapter.js';

const OAUTH_STATE_COLLECTION = 'external_oauth_states';
const PROVIDER = 'upstox' as const;
const SIGN_IN_MESSAGE = 'Sign in to Upstox to refresh. Nexus signs out after every refresh.';
const STILL_SIGNED_IN_MESSAGE = 'Nexus could not sign out of Upstox. It has not kept the key, and that access ends at 3:30 AM India time.';
const SIGN_OUT_ATTEMPTS = 3;

type SignedStatePayload = {
  uid: string;
  nonce: string;
  exp: number;
  from?: LoginOrigin;
};

/** The screen a login was started on, so the person returns to it. */
export type LoginOrigin = 'sources';

type PersistedOAuthState = {
  provider: typeof PROVIDER;
  uid: string;
  nonce: string;
  expiresAt: number;
  createdAt: number;
};

function now() {
  return Date.now();
}

function getStateSecret() {
  const secret = process.env.CONNECTED_ACCOUNTS_STATE_SECRET?.trim() || process.env.SPLITWISE_STATE_SECRET?.trim();
  if (!secret) {
    throw new Error('Missing CONNECTED_ACCOUNTS_STATE_SECRET (or SPLITWISE_STATE_SECRET).');
  }
  return secret;
}

function base64UrlEncode(input: Buffer | string) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(input: string) {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padding = normalized.length % 4;
  const withPadding = padding ? normalized + '='.repeat(4 - padding) : normalized;
  return Buffer.from(withPadding, 'base64').toString('utf8');
}

function signStatePayload(payloadBase64: string) {
  return base64UrlEncode(crypto.createHmac('sha256', getStateSecret()).update(payloadBase64).digest());
}

function safeError(error: unknown) {
  if (error instanceof Error) {
    return error.message.slice(0, 250);
  }
  return 'Unknown error';
}

export function createSignedState(input: { uid: string; nonce: string; ttlMs?: number; from?: LoginOrigin }) {
  const payload: SignedStatePayload = {
    uid: input.uid,
    nonce: input.nonce,
    exp: now() + (input.ttlMs ?? 10 * 60 * 1000),
    ...(input.from ? { from: input.from } : {}),
  };

  const encoded = base64UrlEncode(JSON.stringify(payload));
  const signature = signStatePayload(encoded);
  return `${encoded}.${signature}`;
}

export function verifySignedState(state: string) {
  const [encodedPayload, signature] = state.split('.');
  if (!encodedPayload || !signature) {
    throw new Error('Invalid state format');
  }

  const expectedSignature = signStatePayload(encodedPayload);
  const actualBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expectedSignature);
  if (actualBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(actualBuffer, expectedBuffer)) {
    throw new Error('State signature mismatch');
  }

  const decoded = JSON.parse(base64UrlDecode(encodedPayload)) as SignedStatePayload;
  if (!decoded.uid || !decoded.nonce || !decoded.exp) {
    throw new Error('State payload malformed');
  }
  if (decoded.exp < now()) {
    throw new Error('State expired');
  }

  return decoded;
}

async function saveOAuthState(input: PersistedOAuthState) {
  await getStorageAdapter().setDoc(OAUTH_STATE_COLLECTION, input.nonce, input);
}

async function consumeOAuthState(nonce: string) {
  const payload = await getStorageAdapter().takeDoc<PersistedOAuthState>(OAUTH_STATE_COLLECTION, nonce);
  if (!payload) {
    throw new Error('OAuth state not found');
  }
  if (payload.provider !== PROVIDER) {
    throw new Error('OAuth provider mismatch');
  }
  if (payload.expiresAt < now()) {
    throw new Error('OAuth state expired');
  }
  return payload;
}

/** An Upstox token works until the next 3:30 AM in India (22:00 UTC) and cannot be renewed. */
export function getUpstoxSessionEnd(connectedAt: number) {
  const end = new Date(connectedAt);
  end.setUTCHours(22, 0, 0, 0);
  if (end.getTime() <= connectedAt) end.setUTCDate(end.getUTCDate() + 1);
  return end.getTime();
}

/** Nexus is signed in only during a refresh, so "connected" means that a refresh has worked. */
export function getEffectiveStatus({ status, lastSuccessfulSyncAt }: ExternalConnection): ExternalConnectionStatus {
  if (status === 'disconnected' || status === 'revoked') return status;
  return lastSuccessfulSyncAt ? 'connected' : 'error';
}

function describeProblem(connection: ExternalConnection) {
  // Older versions saved "reconnect needed" when a session ended, which is now normal.
  const lastError = connection.status === 'reconnect_needed' ? undefined : connection.lastError;
  const mayBeSignedIn = (connection.accessEndsAt ?? 0) > now();
  return [lastError, mayBeSignedIn && STILL_SIGNED_IN_MESSAGE].filter(Boolean).join(' ') || undefined;
}

export function buildLoginRedirect(params: Record<string, string | undefined>, from?: LoginOrigin) {
  const target = new URL('/', process.env.APP_BASE_URL || 'http://localhost:6868');
  if (from === 'sources') {
    target.searchParams.set('view', 'sources');
  } else {
    target.searchParams.set('view', 'settings');
    target.searchParams.set('section', 'integrations');
  }
  for (const [key, value] of Object.entries(params)) {
    if (value) {
      target.searchParams.set(key, value);
    }
  }
  return target.toString();
}

/** Earlier versions stored the key. Returns it while Upstox still accepts it, so it can be signed out. */
function readStoredToken(connection: ExternalConnection) {
  if (!connection.tokenBlob || now() >= getUpstoxSessionEnd(connection.connectedAt)) return null;
  try {
    return decryptJson<{ accessToken?: string }>(connection.tokenBlob).accessToken || null;
  } catch {
    return null;
  }
}

/** Ends an Upstox session, trying again if Upstox does not answer. Returns whether it has ended. */
async function signOut(client: UpstoxClient, accessToken: string) {
  for (let attempt = 1; attempt <= SIGN_OUT_ATTEMPTS; attempt += 1) {
    try {
      await client.logout(accessToken);
      return true;
    } catch (error) {
      if (error instanceof UpstoxApiError && error.isSessionExpired) return true;
      console.warn(`Upstox sign-out failed (attempt ${attempt} of ${SIGN_OUT_ATTEMPTS}):`, safeError(error));
      if (attempt < SIGN_OUT_ATTEMPTS) await new Promise((resolve) => setTimeout(resolve, 300 * attempt));
    }
  }
  return false;
}

/** Deletes a key stored by an earlier version and signs it out. */
async function endStoredSession(connection: ExternalConnection | null) {
  if (!connection?.tokenBlob) return;
  const token = readStoredToken(connection);
  const hasEnded = !token || await signOut(new UpstoxClient(), token);
  await updateExternalConnectionStatus(connection.uid, PROVIDER, connection.status, {
    tokenBlob: undefined,
    accessEndsAt: hasEnded ? undefined : getUpstoxSessionEnd(connection.connectedAt),
  });
}

function toConnectionDisplayName(profile: { user_name?: string; email?: string }) {
  return profile.user_name?.trim() || profile.email?.trim() || 'Upstox';
}

function sumMarketValue(holdings: ExternalHolding[]) {
  return holdings.reduce((sum, holding) => sum + (holding.marketValue || 0), 0);
}

function sumCashLikeValue(holdings: ExternalHolding[]) {
  return holdings
    .filter((holding) => holding.assetType === 'cash')
    .reduce((sum, holding) => sum + (holding.marketValue || 0), 0);
}

function mergeAccountMetrics(accounts: ExternalAccount[], holdings: ExternalHolding[]) {
  const byAccount = new Map<string, ExternalHolding[]>();
  for (const holding of holdings) {
    const rows = byAccount.get(holding.accountId) || [];
    rows.push(holding);
    byAccount.set(holding.accountId, rows);
  }

  return accounts.map((account) => {
    const rows = byAccount.get(account.id) || [];
    return {
      ...account,
      marketValue: sumMarketValue(rows),
      cashValue: sumCashLikeValue(rows),
      currentBalance: sumMarketValue(rows),
      syncedAt: now(),
      isActive: true,
    };
  });
}

export function detectPossibleDuplicates(holdings: ExternalHolding[]) {
  const seen = new Map<string, string>();
  return holdings.map((holding) => {
    const dedupeKey = `${holding.provider}:${holding.isin || holding.ticker || holding.securityName}`.toLowerCase();
    const firstId = seen.get(dedupeKey);
    if (firstId) {
      return {
        ...holding,
        possibleDuplicateOf: firstId,
      };
    }

    seen.set(dedupeKey, holding.id || holding.sourceFingerprint);
    return holding;
  });
}

/**
 * Signs in, reads the holdings and signs out again, whether or not the reading worked.
 * The key is only ever held in memory.
 */
export async function refreshFromLogin(input: { uid: string; code: string; client?: UpstoxClient }) {
  const { uid } = input;
  const client = input.client || new UpstoxClient();
  const { access_token: accessToken } = await client.exchangeCodeForToken(input.code);
  const signedInAt = now();
  let status: ExternalConnectionStatus = 'error';

  try {
    // Noted first, so that a refresh cut short still says that Nexus may be signed in.
    await updateExternalConnectionStatus(uid, PROVIDER, status, {
      connectedAt: signedInAt,
      accessEndsAt: getUpstoxSessionEnd(signedInAt),
    });
    const profile = await client.getProfile(accessToken);
    const connection = await upsertExternalConnection({
      uid,
      provider: PROVIDER,
      status,
      displayName: toConnectionDisplayName(profile),
      externalUserId: profile.user_id,
      externalUserLabel: profile.email || profile.user_name,
      connectedAt: signedInAt,
      lastError: undefined,
    });
    await saveHoldings(connection, new UpstoxAdapter(accessToken, client));
    status = 'connected';
    return connection;
  } finally {
    if (await signOut(client, accessToken)) {
      await updateExternalConnectionStatus(uid, PROVIDER, status, { accessEndsAt: undefined })
        .catch((error) => console.warn('Could not note the Upstox sign-out:', safeError(error)));
    }
  }
}

/** Nexus keeps no key, so only a new sign-in refreshes. Also ends a session kept by an earlier version. */
export async function refuseRefreshWithoutLogin(uid: string): Promise<never> {
  await endStoredSession(await getExternalConnection(uid, PROVIDER));
  throw new UserFacingError(SIGN_IN_MESSAGE, 409);
}

async function saveHoldings(connection: ExternalConnection, adapter: UpstoxAdapter) {
  const { uid } = connection;
  const syncRun = await startExternalSyncRun({
    uid,
    provider: PROVIDER,
    connectionId: connection.id,
  });

  try {
    const accounts = await adapter.fetchAccounts(connection);
    const rawHoldings = await adapter.fetchHoldings(connection);
    const enrichedAccounts = mergeAccountMetrics(accounts, rawHoldings);
    const holdings = detectPossibleDuplicates(rawHoldings);

    const accountsUpserted = await upsertExternalAccounts(
      enrichedAccounts.map(({ id: _id, ...account }) => account),
    );

    const accountIds = enrichedAccounts.map((account) => account.remoteAccountId);
    await deactivateMissingExternalAccounts(uid, connection.id, accountIds);

    const holdingsUpserted = await upsertExternalHoldings(
      holdings.map(({ id: _id, ...holding }) => holding),
    );
    const holdingsDeactivated = await deactivateMissingExternalHoldings(
      uid,
      connection.id,
      holdings.map((holding) => holding.sourceFingerprint),
    );

    const timestamp = now();
    await updateExternalConnectionStatus(uid, PROVIDER, 'connected', {
      lastSyncAt: timestamp,
      lastSuccessfulSyncAt: timestamp,
      lastError: undefined,
    });

    await finishExternalSyncRun(syncRun.id, {
      status: 'success',
      metrics: { accountsUpserted, holdingsUpserted, holdingsDeactivated },
    });
  } catch (error) {
    const reason = safeError(error);
    await finishExternalSyncRun(syncRun.id, {
      status: 'failed',
      metrics: {
        accountsUpserted: 0,
        holdingsUpserted: 0,
        holdingsDeactivated: 0,
      },
      errorSummary: reason,
    });

    throw new UserFacingError(reason, 502);
  }
}

export async function getUpstoxStatus(uid: string) {
  const connection = await getExternalConnection(uid, PROVIDER);
  if (!connection) {
    return {
      provider: PROVIDER,
      status: 'disconnected' as const,
      displayName: 'Upstox',
      accounts: [],
      holdingsSummary: {
        totalMarketValueByCurrency: [] as Array<{ currency: string; value: number }>,
        totalHoldingsCount: 0,
        totalPositionsCount: 0,
      },
      syncRuns: [],
    };
  }

  const [accounts, holdings, syncRuns] = await Promise.all([
    listExternalAccounts(uid, connection.id),
    listActiveExternalHoldings(uid, connection.id),
    listLatestSyncRuns(uid, PROVIDER, 10),
  ]);

  const status = getEffectiveStatus(connection);
  const totalsByCurrency = new Map<string, number>();
  let totalHoldingsCount = 0;
  let totalPositionsCount = 0;

  for (const holding of holdings) {
    const value = holding.marketValue || 0;
    const currency = holding.accountCurrency || holding.priceCurrency || 'INR';
    totalsByCurrency.set(currency, (totalsByCurrency.get(currency) || 0) + value);

    if (holding.holdingKind === 'position') {
      totalPositionsCount += 1;
    } else {
      totalHoldingsCount += 1;
    }
  }

  return {
    ...(sanitizeExternalConnection(connection) || {
      provider: PROVIDER,
      status: 'disconnected' as const,
      displayName: 'Upstox',
    }),
    provider: PROVIDER,
    status,
    lastError: describeProblem(connection),
    accounts: accounts
      .filter((account) => account.isActive)
      .map((account) => ({
        id: account.id,
        accountName: account.accountName,
        currency: account.currency,
        marketValue: account.marketValue,
        cashValue: account.cashValue,
      })),
    holdingsSummary: {
      totalMarketValueByCurrency: Array.from(totalsByCurrency.entries())
        .map(([currency, value]) => ({ currency, value }))
        .sort((left, right) => left.currency.localeCompare(right.currency)),
      totalHoldingsCount,
      totalPositionsCount,
    },
    syncRuns: syncRuns.map((run) => ({
      id: run.id,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      status: run.status,
      metrics: run.metrics,
      errorSummary: run.errorSummary,
    })),
  };
}

export async function disconnectUpstox(uid: string) {
  const connection = await getExternalConnection(uid, PROVIDER);
  if (!connection) {
    return { success: true, deactivatedHoldings: 0 };
  }

  await endStoredSession(connection);
  const deactivatedHoldings = await deactivateAllExternalHoldings(uid, connection.id);
  await updateExternalConnectionStatus(uid, PROVIDER, 'disconnected', {
    lastSyncAt: undefined,
    lastSuccessfulSyncAt: undefined,
    lastError: undefined,
  });

  return {
    success: true,
    deactivatedHoldings,
  };
}

export async function listUpstoxHoldingsWithOverrides(uid: string) {
  const connection = await getExternalConnection(uid, PROVIDER);
  if (!connection) {
    return [] as Array<ExternalHolding & { override: ExternalAssetOverride | null }>;
  }

  const holdings = await listActiveExternalHoldings(uid, connection.id);
  const overrides = await listExternalAssetOverrides(uid, holdings.map((holding) => holding.id));
  const overrideByHoldingId = new Map(overrides.map((override) => [override.holdingId, override]));

  return holdings.map((holding) => ({
    ...holding,
    override: overrideByHoldingId.get(holding.id) || null,
  }));
}

export async function saveUpstoxHoldingOverride(
  uid: string,
  holdingId: string,
  patch: Partial<Omit<ExternalAssetOverride, 'uid' | 'holdingId' | 'updatedAt'>>,
) {
  const connection = await getExternalConnection(uid, PROVIDER);
  if (!connection) {
    throw new Error('Upstox connection not found.');
  }

  const holdings = await listActiveExternalHoldings(uid, connection.id);
  const exists = holdings.some((holding) => holding.id === holdingId);
  if (!exists) {
    const existingOverride = await getExternalAssetOverride(uid, holdingId);
    if (!existingOverride) {
      throw new Error('Holding not found for this user.');
    }
  }

  return upsertExternalAssetOverride(uid, holdingId, patch);
}

export async function buildUpstoxAuthorizeUrl(uid: string, from?: LoginOrigin) {
  await endStoredSession(await getExternalConnection(uid, PROVIDER));
  const nonce = crypto.randomUUID();
  const state = createSignedState({ uid, nonce, from });
  await saveOAuthState({
    provider: PROVIDER,
    uid,
    nonce,
    expiresAt: now() + 10 * 60 * 1000,
    createdAt: now(),
  });

  return { authorizeUrl: new UpstoxClient().getAuthorizeUrl(state), nonce };
}

export async function completeUpstoxCallback(params: {
  state: string;
  code: string;
  client?: UpstoxClient;
}) {
  const verifiedState = verifySignedState(params.state);
  const persisted = await consumeOAuthState(verifiedState.nonce);
  if (persisted.uid !== verifiedState.uid) {
    throw new Error('OAuth state user mismatch.');
  }

  return refreshFromLogin({
    uid: persisted.uid,
    code: params.code,
    client: params.client,
  });
}
