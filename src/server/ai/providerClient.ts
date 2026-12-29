import { fetchWithTimeout } from '../../lib/fetchWithTimeout.js';
import { UserFacingError } from '../http/userFacingError.js';
import { AI_PROVIDER_LABELS, type AiProvider } from '../user/aiCredentialsTypes.js';
import type { GeminiUsage } from './types.js';

export type AiProviderConfig = {
  provider: AiProvider;
  model: string;
  apiKey: string;
  source?: 'user' | 'server-default';
};

export type AiPrompt = {
  text: string;
  system?: string;
  file?: { mimeType: string; base64: string };
};

export type AiAnswer = { answer: string; model: string; usage?: GeminiUsage };

const MAX_OUTPUT_TOKENS = 16_000;
const CHAT_COMPLETIONS_URL = {
  openai: 'https://api.openai.com/v1/chat/completions',
  deepseek: 'https://api.deepseek.com/chat/completions',
};
const COMMON_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

/** The provider's own error text can echo the prompt or key details, so only the status is used. */
function toProviderError(provider: AiProvider, status: number) {
  const label = AI_PROVIDER_LABELS[provider];
  if (status === 401 || status === 403) return new UserFacingError(`${label} rejected the API key. Check it in Settings.`, 502);
  if (status === 404) return new UserFacingError(`${label} does not offer the selected model. Choose another one in Settings.`, 502);
  if (status === 429) return new UserFacingError(`${label} is limiting requests, or the key has no quota left. Try again later.`, 502);
  if (status === 400) return new UserFacingError(`${label} rejected the request. Check the API key and model in Settings.`, 502);
  return new UserFacingError(`${label} is temporarily unavailable. Try again later.`, 502);
}

async function postJson(provider: AiProvider, url: string, headers: Record<string, string>, body: unknown, timeoutMs: number) {
  let response: Response;
  try {
    response = await fetchWithTimeout(
      url,
      { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) },
      timeoutMs,
    );
  } catch (error) {
    const timedOut = error instanceof Error && error.name === 'TimeoutError';
    throw new UserFacingError(
      timedOut ? 'AI request timed out. Please try again.' : `${AI_PROVIDER_LABELS[provider]} could not be reached. Try again later.`,
      504,
    );
  }
  if (!response.ok) {
    console.warn(`AI request to ${provider} failed with status ${response.status}`);
    throw toProviderError(provider, response.status);
  }
  return response.json() as Promise<any>;
}

function joinText(parts: unknown) {
  if (!Array.isArray(parts)) return '';
  return parts.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('').trim();
}

function assertFileSupported({ provider }: AiProviderConfig, mimeType: string) {
  // Gemini also reads HEIC photos and PDFs; Claude also reads PDFs.
  if (provider === 'gemini' || COMMON_IMAGE_TYPES.includes(mimeType)) return;
  if (provider === 'anthropic' && mimeType === 'application/pdf') return;
  throw new UserFacingError(`${AI_PROVIDER_LABELS[provider]} cannot read this file type. Upload a PNG or JPEG image instead.`, 415);
}

/** One request to whichever provider the key belongs to. Throws `UserFacingError` on failure. */
export async function askAi(config: AiProviderConfig, prompt: AiPrompt, timeoutMs = 45_000): Promise<AiAnswer> {
  const { provider, model, apiKey } = config;
  if (!apiKey) throw new UserFacingError('AI API key is not configured.');
  const { file } = prompt;
  if (file) assertFileSupported(config, file.mimeType);

  let answer = '';
  let usage: GeminiUsage | undefined;

  if (provider === 'gemini') {
    const payload = await postJson(
      provider,
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      { 'x-goog-api-key': apiKey },
      {
        ...(prompt.system ? { systemInstruction: { parts: [{ text: prompt.system }] } } : {}),
        contents: [{
          role: 'user',
          parts: [
            { text: prompt.text },
            ...(file ? [{ inline_data: { mime_type: file.mimeType, data: file.base64 } }] : []),
          ],
        }],
      },
      timeoutMs,
    );
    const candidates: any[] = Array.isArray(payload?.candidates) ? payload.candidates : [];
    answer = candidates.map((candidate) => joinText(candidate?.content?.parts)).find(Boolean) ?? '';
    usage = payload?.usageMetadata;
  } else if (provider === 'anthropic') {
    const payload = await postJson(
      provider,
      'https://api.anthropic.com/v1/messages',
      { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      {
        model,
        max_tokens: MAX_OUTPUT_TOKENS,
        ...(prompt.system ? { system: prompt.system } : {}),
        messages: [{
          role: 'user',
          content: [
            ...(file
              ? [{
                  type: file.mimeType === 'application/pdf' ? 'document' : 'image',
                  source: { type: 'base64', media_type: file.mimeType, data: file.base64 },
                }]
              : []),
            { type: 'text', text: prompt.text },
          ],
        }],
      },
      timeoutMs,
    );
    if (payload?.stop_reason === 'refusal') throw new UserFacingError('The AI model declined to answer this request.', 422);
    answer = joinText(payload?.content);
    if (payload?.usage) {
      const { input_tokens: input = 0, output_tokens: output = 0 } = payload.usage;
      usage = { promptTokenCount: input, candidatesTokenCount: output, totalTokenCount: input + output };
    }
  } else {
    const payload = await postJson(
      provider,
      CHAT_COMPLETIONS_URL[provider],
      { Authorization: `Bearer ${apiKey}` },
      {
        model,
        messages: [
          ...(prompt.system ? [{ role: 'system', content: prompt.system }] : []),
          {
            role: 'user',
            content: file
              ? [
                  { type: 'text', text: prompt.text },
                  { type: 'image_url', image_url: { url: `data:${file.mimeType};base64,${file.base64}` } },
                ]
              : prompt.text,
          },
        ],
      },
      timeoutMs,
    );
    answer = payload?.choices?.[0]?.message?.content?.trim() ?? '';
    if (payload?.usage) {
      usage = {
        promptTokenCount: payload.usage.prompt_tokens,
        candidatesTokenCount: payload.usage.completion_tokens,
        totalTokenCount: payload.usage.total_tokens,
      };
    }
  }

  if (!answer) throw new UserFacingError('The AI model returned an empty response. Please try again.', 502);
  return { answer, model, usage };
}
