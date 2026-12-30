import { getStorageAdapter } from '../storage/index.js';
import type { AiProviderConfig } from '../ai/providerClient.js';
import { UserFacingError } from '../http/userFacingError.js';
import { encryptJson, decryptJson } from '../security/encryption.js';
import {
  type AiCredentials,
  type AiCredentialsResponse,
  type AiProvider,
  AI_CREDENTIALS_COLLECTION,
  getDefaultUsageCap,
  isServerAiKeyRestrictedFor,
  mayUseServerAiKey,
  toCurrentModel,
  getServerDefaultProvider,
  getServerDefaultModel,
  getServerDefaultApiKey,
} from './aiCredentialsTypes.js';

function now() {
  return Date.now();
}

function toResponse(creds: AiCredentials): AiCredentialsResponse {
  return {
    provider: creds.provider,
    model: toCurrentModel(creds.model),
    apiKeyLast4: creds.apiKeyLast4,
    source: 'user',
    defaultUsageCap: getDefaultUsageCap(),
  };
}

export async function getAiCredentials(uid: string): Promise<AiCredentialsResponse | null> {
  const doc = await getStorageAdapter().getDoc<AiCredentials>(AI_CREDENTIALS_COLLECTION, uid);
  if (!doc) return null;
  return toResponse(doc);
}

export async function upsertAiCredentials(
  uid: string,
  provider: AiProvider,
  model: string,
  apiKey: string,
): Promise<AiCredentialsResponse> {
  const apiKeyLast4 = apiKey.slice(-4);
  const encrypted = encryptJson({ key: apiKey });
  const payload: AiCredentials = {
    uid,
    provider,
    model,
    apiKeyEncrypted: encrypted,
    apiKeyLast4,
    createdAt: now(),
    updatedAt: now(),
  };

  await getStorageAdapter().setDoc(AI_CREDENTIALS_COLLECTION, uid, payload as unknown as Record<string, unknown>, true);
  return {
    provider,
    model,
    apiKeyLast4,
    source: 'user',
    defaultUsageCap: getDefaultUsageCap(),
  };
}

export async function deleteAiCredentials(uid: string): Promise<void> {
  await getStorageAdapter().deleteDoc(AI_CREDENTIALS_COLLECTION, uid);
}

type AiUser = { uid: string; email?: string };

export async function resolveAiApiKey(user: AiUser): Promise<AiProviderConfig | null> {
  const doc = await getStorageAdapter().getDoc<AiCredentials>(AI_CREDENTIALS_COLLECTION, user.uid);
  if (doc) {
    let key: string;
    try {
      ({ key } = decryptJson<{ key: string }>(doc.apiKeyEncrypted));
    } catch {
      // Say so instead of quietly charging the server's key.
      throw new UserFacingError('Your saved AI key can no longer be read. Enter it again in Settings.', 409);
    }
    return { provider: doc.provider, model: toCurrentModel(doc.model), apiKey: key, source: 'user' };
  }

  const envKey = mayUseServerAiKey(user.email) ? getServerDefaultApiKey() : null;
  if (!envKey) return null;
  return {
    provider: getServerDefaultProvider(),
    model: getServerDefaultModel(),
    apiKey: envKey,
    source: 'server-default',
  };
}

export async function resolveAiCredentialsResponse(user: AiUser): Promise<AiCredentialsResponse> {
  const userCreds = await getAiCredentials(user.uid);
  if (userCreds) return userCreds;

  const hasServerKey = mayUseServerAiKey(user.email) && Boolean(getServerDefaultApiKey());
  return {
    provider: hasServerKey ? getServerDefaultProvider() : null,
    model: hasServerKey ? getServerDefaultModel() : null,
    apiKeyLast4: null,
    source: hasServerKey ? 'server-default' : 'none',
    ...(isServerAiKeyRestrictedFor(user.email) ? { serverKeyRestricted: true } : {}),
    defaultUsageCap: getDefaultUsageCap(),
  };
}
