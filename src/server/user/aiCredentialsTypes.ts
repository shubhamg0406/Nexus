export type AiProvider = 'gemini' | 'deepseek' | 'openai' | 'anthropic';

export type AiCredentials = {
  uid: string;
  provider: AiProvider;
  model: string;
  apiKeyEncrypted: {
    alg: 'aes-256-gcm';
    iv: string;
    tag: string;
    ciphertext: string;
  };
  apiKeyLast4: string;
  createdAt: number;
  updatedAt: number;
};

export type AiCredentialsResponse = {
  provider: AiProvider | null;
  model: string | null;
  apiKeyLast4: string | null;
  source: 'user' | 'server-default' | 'none';
  /** The server has a key, but this person is not on its list. */
  serverKeyRestricted?: boolean;
  defaultUsageCap: string | null;
};

export type AiCredentialsPutRequest = {
  provider: AiProvider;
  model?: string;
  apiKey: string;
};

export type AiTestResult = {
  success: boolean;
  provider?: AiProvider;
  model?: string;
  message?: string;
  error?: string;
};

export const AI_PROVIDER_MODELS: Record<AiProvider, { label: string; value: string }[]> = {
  gemini: [
    { label: 'Gemini 3.5 Flash Lite (fast, cost-effective)', value: 'gemini-3.5-flash-lite' },
    { label: 'Gemini 3.8 Flash (best accuracy)', value: 'gemini-3.8-flash' },
  ],
  deepseek: [
    { label: 'DeepSeek Flash (general purpose, reads images)', value: 'deepseek-flash' },
    { label: 'DeepSeek V4 Pro (best accuracy, text-only)', value: 'deepseek-v4-pro' },
  ],
  openai: [
    { label: 'GPT-6 Luna', value: 'gpt-6-luna' },
  ],
  anthropic: [
    { label: 'Claude Haiku 5.5 (fast, cost-effective)', value: 'claude-haiku-5-5' },
    { label: 'Claude Sonnet 5.6 (best accuracy)', value: 'claude-sonnet-5-6' },
  ],
};

export const AI_PROVIDER_LABELS: Record<AiProvider, string> = {
  gemini: 'Google Gemini',
  deepseek: 'DeepSeek',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
};

export const AI_PROVIDER_DEFAULT_MODEL: Record<AiProvider, string> = {
  gemini: 'gemini-3.5-flash-lite',
  deepseek: 'deepseek-flash',
  openai: 'gpt-6-luna',
  anthropic: 'claude-haiku-5-5',
};

/** Models saved by earlier versions that the providers have retired or are about to. */
const REPLACED_MODELS: Record<string, string> = {
  'gemini-2.5-flash': 'gemini-3.5-flash-lite',
  'gemini-2.5-pro': 'gemini-3.8-flash',
  'deepseek-chat': 'deepseek-flash',
  'deepseek-reasoner': 'deepseek-v4-pro',
  'gpt-4o-mini': 'gpt-6-luna',
  'gpt-4o': 'gpt-6-luna',
  'claude-3-5-haiku-latest': 'claude-haiku-5-5',
  'claude-3-5-sonnet-latest': 'claude-sonnet-5-6',
};

export function toCurrentModel(model: string): string {
  return REPLACED_MODELS[model] ?? model;
}

export const AI_CREDENTIALS_COLLECTION = 'user_ai_credentials';

export function isAiProvider(value: string): value is AiProvider {
  return value === 'gemini' || value === 'deepseek' || value === 'openai' || value === 'anthropic';
}

export function validateApiKey(provider: AiProvider, apiKey: string): string | null {
  const trimmed = apiKey.trim();
  if (!trimmed) return 'API key is required.';

  if (provider === 'gemini') {
    if (trimmed.length < 10) return 'Gemini API key seems too short.';
    if (!/^[A-Za-z0-9_-]+$/.test(trimmed)) return 'Gemini API key contains invalid characters.';
    return null;
  }

  if (provider === 'deepseek') {
    if (trimmed.length < 10) return 'DeepSeek API key seems too short.';
    if (!/^(sk-)?[A-Za-z0-9_-]+$/.test(trimmed)) return 'DeepSeek API key contains invalid characters.';
    return null;
  }

  if (provider === 'openai') {
    if (trimmed.length < 10) return 'OpenAI API key seems too short.';
    if (!/^sk-[A-Za-z0-9_-]+$/.test(trimmed) && !/^[A-Za-z0-9_-]{10,}$/.test(trimmed)) {
      return 'OpenAI API key contains invalid characters.';
    }
    return null;
  }

  if (provider === 'anthropic') {
    if (trimmed.length < 10) return 'Anthropic API key seems too short.';
    if (!/^sk-ant-[A-Za-z0-9_-]+$/.test(trimmed) && !/^[A-Za-z0-9_-]{10,}$/.test(trimmed)) {
      return 'Anthropic API key contains invalid characters.';
    }
    return null;
  }

  return 'Unknown provider.';
}

export function isVisionCapable(provider: AiProvider, model: string): boolean {
  if (provider === 'gemini') return true;
  if (provider === 'deepseek') return model === 'deepseek-flash';
  if (provider === 'openai') return true;
  if (provider === 'anthropic') return true;
  return false;
}

export function getDefaultUsageCap(): string | null {
  const cap = process.env.NEXUS_AI_DEFAULT_MONTHLY_CAP?.trim();
  return cap || null;
}

export function getServerDefaultProvider(): AiProvider {
  const raw = process.env.NEXUS_AI_PROVIDER?.trim().toLowerCase() || 'gemini';
  if (isAiProvider(raw)) return raw;
  return 'gemini';
}

export function getServerDefaultModel(): string {
  return toCurrentModel((process.env.NEXUS_AI_MODEL || AI_PROVIDER_DEFAULT_MODEL[getServerDefaultProvider()]).trim());
}

/**
 * The operator pays for the server's own AI key, and anyone can sign up, so it is only used for the
 * emails listed in NEXUS_AI_SERVER_KEY_EMAILS (or everyone, with `*`, on a private server).
 */
export function mayUseServerAiKey(email?: string): boolean {
  const allowed = (process.env.NEXUS_AI_SERVER_KEY_EMAILS || '').split(',').map((entry) => entry.trim().toLowerCase());
  return allowed.includes('*') || Boolean(email && allowed.includes(email.trim().toLowerCase()));
}

export function isServerAiKeyRestrictedFor(email?: string): boolean {
  return Boolean(getServerDefaultApiKey()) && !mayUseServerAiKey(email);
}

/** What to tell someone who has no usable AI key. */
export function getMissingAiKeyMessage(email?: string): string {
  return isServerAiKeyRestrictedFor(email)
    ? 'The shared AI key is limited to approved people, and your email is not on the list. Add your own key in Settings, or ask whoever runs this Nexus to add you.'
    : 'AI API key is not configured. Add your own key in Settings.';
}

export function getServerDefaultApiKey(): string | null {
  const provider = getServerDefaultProvider();
  if (provider === 'gemini') return (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim() || null;
  if (provider === 'deepseek') return (process.env.DEEPSEEK_API_KEY || '').trim() || null;
  if (provider === 'openai') return (process.env.OPENAI_API_KEY || '').trim() || null;
  if (provider === 'anthropic') return (process.env.ANTHROPIC_API_KEY || '').trim() || null;
  return null;
}
