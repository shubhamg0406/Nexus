import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isMissingAiKeyError } from '../../lib/aiKeyError.js';
import { getMissingAiKeyMessage, isServerAiKeyRestrictedFor } from './aiCredentialsTypes.js';

describe('access to the server AI key', () => {
  beforeEach(() => {
    vi.stubEnv('NEXUS_AI_PROVIDER', 'gemini');
    vi.stubEnv('GOOGLE_API_KEY', '');
    vi.stubEnv('GEMINI_API_KEY', 'server-key');
    vi.stubEnv('NEXUS_AI_SERVER_KEY_EMAILS', 'Member@Example.com');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('tells someone who is not on the list why, and what to do', () => {
    expect(isServerAiKeyRestrictedFor('member@example.com')).toBe(false);
    for (const email of ['other@example.com', undefined]) {
      expect(isServerAiKeyRestrictedFor(email)).toBe(true);
      expect(getMissingAiKeyMessage(email)).toMatch(/not on the list.*Add your own key/);
    }
  });

  it('does not mention a list when the server has no key', () => {
    vi.stubEnv('GEMINI_API_KEY', '');
    expect(getMissingAiKeyMessage('other@example.com')).toMatch(/not configured/);
  });

  it('gives messages the app recognizes, so it can offer a link to Settings', () => {
    expect(isMissingAiKeyError(getMissingAiKeyMessage('other@example.com'))).toBe(true);
    vi.stubEnv('GEMINI_API_KEY', '');
    expect(isMissingAiKeyError(getMissingAiKeyMessage())).toBe(true);
  });
});
