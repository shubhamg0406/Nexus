import crypto from 'crypto';
import type {
  CurrencyAmount,
  SplitwiseExpenseSummary,
  SplitwiseGroupSummary,
  SplitwiseStatusResponse,
  SplitwiseSummaryResponse,
} from '../../lib/splitwiseTypes.js';
import { fetchExchangeRates } from '../../lib/api.js';
import { getFxRate } from '../../lib/fx.js';
import { UserFacingError } from '../http/userFacingError.js';
import { decryptJson, encryptJson } from '../security/encryption.js';
import {
  SplitwiseClient,
  type SplitwiseCurrentUser,
  type SplitwiseExpense,
  type SplitwiseGroup,
  type SplitwiseTokenPair,
} from './splitwiseClient.js';
import { getStorageAdapter } from '../storage/index.js';

const CONNECTIONS_COLLECTION = 'splitwise_connections';
const OAUTH_STATES_COLLECTION = 'splitwise_oauth_states';
const TARGET_CURRENCY = 'CAD';

type OAuthStatePayload = {
  uid: string;
  nonce: string;
  exp: number;
};

type PersistedOAuthState = {
  uid: string;
  state: string;
  nonce: string;
  expiresAt: number;
  createdAt: number;
};

type StoredTokenBlob = {
  accessToken: string;
  refreshToken?: string;
  tokenType?: string;
  scope?: string[];
};

export type SplitwiseConnectionDoc = {
  uid: string;
  email?: string;

  splitwiseUserId?: number;
  splitwiseEmail?: string;
  splitwiseFirstName?: string;
  splitwiseLastName?: string;
  splitwiseDefaultCurrency?: string;
  splitwisePictureUrl?: string;

  authProvider: 'oauth2';
  encryptedToken?: ReturnType<typeof encryptJson>;

  status: 'connected' | 'error' | 'revoked' | 'reconnect_needed';
  connectedAt: number;
  updatedAt: number;
  lastSyncAt?: number;
  lastError?: string;
  receivableTotal?: number;
  receivableCurrency?: string;
  lastReceivableBreakdown?: CurrencyAmount[];
  lastNetBalances?: CurrencyAmount[];
};

function now() {
  return Date.now();
}

function getStateSecret() {
  const secret = process.env.SPLITWISE_STATE_SECRET?.trim();
  if (!secret) {
    throw new Error('Missing required config: SPLITWISE_STATE_SECRET');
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

function makeHmacSignature(payloadBase64: string, secret: string) {
  return base64UrlEncode(crypto.createHmac('sha256', secret).update(payloadBase64).digest());
}

function parseAmount(value: string | number | undefined) {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0;
  }
  if (typeof value !== 'string') {
    return 0;
  }
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function currencyOrFallback(input: string | undefined) {
  const value = (input || '').trim().toUpperCase();
  return value || 'UNKNOWN';
}

function sortedCurrencyAmounts(map: Map<string, number>) {
  return Array.from(map.entries())
    .filter(([, amount]) => Math.abs(amount) > 0)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([currency, amount]) => ({ currency, amount }));
}

function updateMap(map: Map<string, number>, currency: string, delta: number) {
  map.set(currency, (map.get(currency) || 0) + delta);
}

function toProfile(currentUser: SplitwiseCurrentUser) {
  return {
    id: currentUser.id,
    firstName: currentUser.first_name,
    lastName: currentUser.last_name,
    email: currentUser.email,
    defaultCurrency: currentUser.default_currency,
    pictureUrl:
      currentUser.picture?.custom ||
      currentUser.picture?.medium ||
      currentUser.picture?.small ||
      currentUser.picture?.large,
  };
}

function displayNameFromCreatedBy(expense: SplitwiseExpense) {
  const first = expense.created_by?.first_name?.trim();
  const last = expense.created_by?.last_name?.trim();
  if (first || last) {
    return [first, last].filter(Boolean).join(' ');
  }
  return expense.created_by?.email;
}

function normalizeRecentExpenses(expenses: SplitwiseExpense[], groupsById: Map<number, SplitwiseGroup>): SplitwiseExpenseSummary[] {
  return expenses.map((expense) => {
    const group = typeof expense.group_id === 'number' ? groupsById.get(expense.group_id) : undefined;
    return {
      id: typeof expense.id === 'number' ? expense.id : -1,
      description: expense.description?.trim() || 'Expense',
      cost: expense.cost || '0',
      currencyCode: expense.currency_code,
      date: expense.date || new Date().toISOString(),
      groupId: expense.group_id,
      groupName: group?.name,
      payment: expense.payment,
      createdBy: displayNameFromCreatedBy(expense),
    };
  });
}

function normalizeGroupBalances(currentUserId: number | undefined, group: SplitwiseGroup): CurrencyAmount[] {
  if (!currentUserId) return [];
  const member = (group.members || []).find((candidate) => candidate.id === currentUserId);
  if (!member?.balance) return [];

  const net = new Map<string, number>();
  for (const balance of member.balance) {
    const amount = parseAmount(balance.amount);
    if (!amount) continue;
    const currency = currencyOrFallback(balance.currency_code);
    updateMap(net, currency, amount);
  }

  return sortedCurrencyAmounts(net);
}

function normalizeGroups(groups: SplitwiseGroup[], currentUserId?: number): SplitwiseGroupSummary[] {
  return groups
    .filter((group): group is SplitwiseGroup & { id: number } => typeof group.id === 'number')
    .map((group) => ({
      id: group.id,
      name: group.name?.trim() || `Group ${group.id}`,
      updatedAt: group.updated_at,
      memberCount: Array.isArray(group.members) ? group.members.length : 0,
      balances: normalizeGroupBalances(currentUserId, group),
    }))
    .sort((left, right) => left.name.localeCompare(right.name));
}

function getCurrentUserBalanceEntries(currentUser: SplitwiseCurrentUser) {
  const candidate = Array.isArray(currentUser.balance) ? currentUser.balance : currentUser.balances;
  return Array.isArray(candidate) ? candidate : [];
}

function aggregateBalancesByCurrency(
  entries: Array<{ currency_code?: string; amount?: string | number }>,
) {
  const byCurrency = new Map<string, number>();
  for (const entry of entries) {
    const amount = parseAmount(entry.amount);
    if (!amount) continue;
    const currency = currencyOrFallback(entry.currency_code);
    updateMap(byCurrency, currency, amount);
  }
  return byCurrency;
}

function getGroupFallbackBalanceEntries(
  currentUserId: number | undefined,
  groups: SplitwiseGroup[],
) {
  if (!currentUserId) return [] as Array<{ currency_code: string; amount: string }>;

  const flattened: Array<{ currency_code?: string; amount?: string | number }> = [];
  for (const group of groups) {
    const member = (group.members || []).find((candidate) => candidate.id === currentUserId);
    if (!member?.balance) continue;
    for (const entry of member.balance) {
      flattened.push(entry);
    }
  }

  const aggregated = aggregateBalancesByCurrency(flattened);
  return Array.from(aggregated.entries()).map(([currency_code, amount]) => ({
    currency_code,
    amount: String(amount),
  }));
}

function getEffectiveBalanceEntries(currentUser: SplitwiseCurrentUser, groups: SplitwiseGroup[]) {
  const direct = getCurrentUserBalanceEntries(currentUser);
  if (direct.length > 0) return direct;
  return getGroupFallbackBalanceEntries(currentUser.id, groups);
}

function toTokenPair(connection: SplitwiseConnectionDoc | null): SplitwiseTokenPair {
  // 'error' comes from earlier versions, which set it on temporary failures: the token still works.
  const isUsable = connection?.status === 'connected' || connection?.status === 'error';
  if (!connection?.encryptedToken || !isUsable) {
    throw new UserFacingError('Splitwise is not connected. Connect it in Settings.');
  }

  const token = decryptJson<StoredTokenBlob>(connection.encryptedToken);
  if (!token?.accessToken) {
    throw new Error('Splitwise token is missing.');
  }
  return token;
}

function normalizeTargetCurrency(value: string | undefined) {
  const upper = (value || '').toUpperCase();
  return upper || TARGET_CURRENCY;
}

export function createSignedState(input: { uid: string; nonce: string; ttlMs?: number }) {
  const ttlMs = input.ttlMs ?? 10 * 60 * 1000;
  const payload: OAuthStatePayload = {
    uid: input.uid,
    nonce: input.nonce,
    exp: now() + ttlMs,
  };

  const payloadEncoded = base64UrlEncode(JSON.stringify(payload));
  const signature = makeHmacSignature(payloadEncoded, getStateSecret());
  return `${payloadEncoded}.${signature}`;
}

export function verifySignedState(state: string): OAuthStatePayload {
  const [payloadEncoded, signature] = state.split('.');
  if (!payloadEncoded || !signature) {
    throw new Error('Invalid state format');
  }

  const expectedSignature = makeHmacSignature(payloadEncoded, getStateSecret());
  const actualBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expectedSignature);
  if (actualBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(actualBuffer, expectedBuffer)) {
    throw new Error('State signature mismatch');
  }

  const decoded = JSON.parse(base64UrlDecode(payloadEncoded)) as OAuthStatePayload;
  if (!decoded.uid || !decoded.nonce || !decoded.exp) {
    throw new Error('State payload malformed');
  }
  if (decoded.exp < now()) {
    throw new Error('State expired');
  }

  return decoded;
}

export function normalizeBalancesForCurrentUser(
  balances: Array<{ amount?: string | number; currency_code?: string }> | undefined,
): { owes: CurrencyAmount[]; owed: CurrencyAmount[]; net: CurrencyAmount[] } {
  const owes = new Map<string, number>();
  const owed = new Map<string, number>();
  const net = new Map<string, number>();

  for (const item of balances || []) {
    const amount = parseAmount(item.amount);
    if (!amount) continue;
    const currency = currencyOrFallback(item.currency_code);

    if (amount < 0) {
      updateMap(owes, currency, Math.abs(amount));
    } else {
      updateMap(owed, currency, amount);
    }
    updateMap(net, currency, amount);
  }

  return {
    owes: sortedCurrencyAmounts(owes),
    owed: sortedCurrencyAmounts(owed),
    net: sortedCurrencyAmounts(net),
  };
}

export async function saveOAuthState(input: PersistedOAuthState) {
  await getStorageAdapter().setDoc(OAUTH_STATES_COLLECTION, input.uid, input);
}

export async function consumeOAuthState(uid: string) {
  const data = await getStorageAdapter().takeDoc<PersistedOAuthState>(OAUTH_STATES_COLLECTION, uid);
  if (!data) {
    throw new Error('OAuth state not found');
  }
  if (data.expiresAt < now()) {
    throw new Error('OAuth state expired');
  }
  return data;
}

export async function getConnection(uid: string) {
  return getStorageAdapter().getDoc<SplitwiseConnectionDoc>(CONNECTIONS_COLLECTION, uid);
}

/** Merges the patch into the connection. A field set to `undefined` is removed. */
async function patchConnection(uid: string, patch: Partial<SplitwiseConnectionDoc>) {
  const adapter = getStorageAdapter();
  const data = Object.fromEntries(
    Object.entries({ ...patch, uid, updatedAt: now() })
      .map(([key, value]) => [key, value === undefined ? adapter.deleteFieldSentinel() : value]),
  );
  await adapter.setDoc(CONNECTIONS_COLLECTION, uid, data, true);
}

export async function softRevokeConnection(uid: string) {
  await patchConnection(uid, {
    status: 'revoked',
    encryptedToken: undefined,
    lastError: undefined,
    receivableTotal: undefined,
    lastReceivableBreakdown: undefined,
    lastNetBalances: undefined,
  });
}

function toSavedProfile(connection: SplitwiseConnectionDoc) {
  return {
    id: connection.splitwiseUserId,
    firstName: connection.splitwiseFirstName,
    lastName: connection.splitwiseLastName,
    email: connection.splitwiseEmail,
    defaultCurrency: connection.splitwiseDefaultCurrency,
    pictureUrl: connection.splitwisePictureUrl,
  };
}

function toStatusResponse(connection: SplitwiseConnectionDoc | null): SplitwiseStatusResponse {
  if (!connection) {
    return {
      connected: false,
      status: 'disconnected',
    };
  }

  const status = connection.status === 'error' && connection.encryptedToken ? 'connected' : connection.status;
  return {
    connected: status === 'connected',
    status,
    profile: toSavedProfile(connection),
    lastSyncAt: connection.lastSyncAt,
    lastError: connection.lastError,
    receivableTotal: connection.receivableTotal,
    receivableCurrency: connection.receivableCurrency || TARGET_CURRENCY,
    hasReceivable: (connection.receivableTotal || 0) > 0,
  };
}

export async function getStatusForUid(uid: string) {
  const connection = await getConnection(uid);
  return toStatusResponse(connection);
}

/** The balances of the last successful sync, for when Splitwise cannot be asked. */
export async function getSavedSummary(uid: string): Promise<SplitwiseSummaryResponse | null> {
  const connection = await getConnection(uid);
  if (!connection?.lastNetBalances) return null;
  return {
    connected: false,
    profile: toSavedProfile(connection),
    balances: normalizeBalancesForCurrentUser(
      connection.lastNetBalances.map(({ currency, amount }) => ({ currency_code: currency, amount })),
    ),
    groups: [],
    recentExpenses: [],
    lastSyncAt: connection.lastSyncAt,
    receivableTotal: connection.receivableTotal,
    receivableCurrency: connection.receivableCurrency || TARGET_CURRENCY,
    positiveBalances: connection.lastReceivableBreakdown,
  };
}

async function convertReceivable(balances: CurrencyAmount[], targetCurrency: string) {
  if (balances.every(({ currency }) => currency === targetCurrency)) {
    return balances.reduce((sum, { amount }) => sum + amount, 0);
  }

  const rates = await fetchExchangeRates('USD');
  return balances.reduce((sum, { currency, amount }) => {
    const rate = getFxRate(currency, targetCurrency, rates);
    // Adding an unconverted amount would show a wrong total, so keep the last saved one instead.
    if (rate == null) throw new UserFacingError('Exchange rates are unavailable. Please try again later.', 503);
    return sum + amount * rate;
  }, 0);
}

async function syncConnection(uid: string, client: SplitwiseClient, requestedCurrency?: string) {
  const connection = await getConnection(uid);
  const token = toTokenPair(connection);
  const targetCurrency = normalizeTargetCurrency(requestedCurrency || connection?.receivableCurrency);

  const [currentUser, groups] = await Promise.all([client.getCurrentUser(token), client.getGroups(token)]);
  const balances = normalizeBalancesForCurrentUser(getEffectiveBalanceEntries(currentUser, groups));
  const positiveBalances = balances.net.filter(({ amount }) => amount > 0);
  const receivableTotal = await convertReceivable(positiveBalances, targetCurrency);
  const profile = toProfile(currentUser);
  const lastSyncAt = now();

  await patchConnection(uid, {
    splitwiseUserId: profile.id,
    splitwiseEmail: profile.email,
    splitwiseFirstName: profile.firstName,
    splitwiseLastName: profile.lastName,
    splitwiseDefaultCurrency: profile.defaultCurrency,
    splitwisePictureUrl: profile.pictureUrl,
    status: 'connected',
    lastSyncAt,
    lastError: undefined,
    receivableTotal,
    receivableCurrency: targetCurrency,
    lastReceivableBreakdown: positiveBalances,
    lastNetBalances: balances.net,
  });

  return { token, profile, groups, balances, positiveBalances, receivableTotal, receivableCurrency: targetCurrency, lastSyncAt };
}

export async function synchronizeSplitwiseReceivable(
  uid: string,
  options?: { targetCurrency?: string; client?: SplitwiseClient },
) {
  const synced = await syncConnection(uid, options?.client || new SplitwiseClient(), options?.targetCurrency);
  return {
    value: synced.receivableTotal,
    currency: synced.receivableCurrency,
    lastSyncedAt: synced.lastSyncAt,
    positiveBalances: synced.positiveBalances,
    profile: synced.profile,
  };
}

export async function fetchAndBuildSummary(
  uid: string,
  params: { limit?: number; groupId?: number },
  client: SplitwiseClient = new SplitwiseClient(),
): Promise<SplitwiseSummaryResponse> {
  const { token, groups, ...synced } = await syncConnection(uid, client);
  const expenses = await client.getExpenses(token, {
    limit: Math.min(Math.max(params.limit || 20, 1), 100),
    offset: 0,
    groupId: params.groupId,
  });
  const groupsById = new Map(groups.flatMap((group) => (typeof group.id === 'number' ? [[group.id, group] as const] : [])));

  return {
    connected: true,
    ...synced,
    groups: normalizeGroups(groups, synced.profile.id),
    recentExpenses: normalizeRecentExpenses(expenses, groupsById),
  };
}

export async function markConnectionError(uid: string, message: string) {
  const connection = await getConnection(uid);
  // A temporary failure must not make the user connect again.
  await patchConnection(uid, { status: connection?.encryptedToken ? 'connected' : 'error', lastError: message });
}

export async function markConnectionReconnectNeeded(uid: string, message: string) {
  await patchConnection(uid, { status: 'reconnect_needed', lastError: message, encryptedToken: undefined });
}

/** Saves the new login. The first sync follows separately, so that its failure does not lose the login. */
export async function finalizeConnectionFromOAuth(input: { uid: string; token: SplitwiseTokenPair }) {
  await patchConnection(input.uid, {
    authProvider: 'oauth2',
    encryptedToken: encryptJson(input.token satisfies StoredTokenBlob),
    status: 'connected',
    connectedAt: now(),
    lastError: undefined,
  });
}
