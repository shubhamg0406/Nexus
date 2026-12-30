import { Router } from 'express';
import type { Request, Response } from 'express';
import { requireFirebaseUser } from '../auth/requireFirebaseUser.js';
import { askAi } from '../ai/providerClient.js';
import { UserFacingError } from '../http/userFacingError.js';
import {
  upsertAiCredentials,
  deleteAiCredentials,
  resolveAiApiKey,
  resolveAiCredentialsResponse,
} from './aiCredentialsStore.js';
import {
  type AiProvider,
  type AiCredentialsPutRequest,
  isAiProvider,
  validateApiKey,
  AI_PROVIDER_DEFAULT_MODEL,
  AI_PROVIDER_LABELS,
} from './aiCredentialsTypes.js';

function safeError(error: unknown): string {
  if (error instanceof Error) return error.message.slice(0, 300);
  return 'Unknown error';
}

const PROVIDERS_LIST = 'gemini, deepseek, openai, anthropic';

export function createAiCredentialsRouter() {
  const router = Router();

  router.get('/', requireFirebaseUser, async (req: Request, res: Response) => {
    const user = req.user!;
    try {
      const response = await resolveAiCredentialsResponse(user);
      return res.json(response);
    } catch (error) {
      return res.status(500).json({ error: safeError(error) });
    }
  });

  router.put('/', requireFirebaseUser, async (req: Request, res: Response) => {
    const user = req.user!;
    const body = req.body as AiCredentialsPutRequest;

    if (!body.provider || !isAiProvider(body.provider)) {
      return res.status(400).json({ error: `Invalid or missing provider. Supported: ${PROVIDERS_LIST}.` });
    }

    const provider: AiProvider = body.provider;
    const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
    if (apiKey.length > 500) {
      return res.status(400).json({ error: 'API key seems too long.' });
    }
    const validationError = validateApiKey(provider, apiKey);
    if (validationError) {
      return res.status(400).json({ error: validationError });
    }

    const model = (typeof body.model === 'string' ? body.model.trim() : '') || AI_PROVIDER_DEFAULT_MODEL[provider];
    if (!/^[A-Za-z0-9._:/-]{1,100}$/.test(model)) {
      return res.status(400).json({ error: 'The model name is not valid.' });
    }

    try {
      const result = await upsertAiCredentials(user.uid, provider, model, apiKey);
      return res.json(result);
    } catch (error) {
      return res.status(500).json({ error: safeError(error) });
    }
  });

  router.delete('/', requireFirebaseUser, async (req: Request, res: Response) => {
    const user = req.user!;
    try {
      await deleteAiCredentials(user.uid);
      return res.json({ success: true });
    } catch (error) {
      return res.status(500).json({ error: safeError(error) });
    }
  });

  router.post('/test', requireFirebaseUser, async (req: Request, res: Response) => {
    const user = req.user!;

    try {
      const config = await resolveAiApiKey(user);
      if (!config) {
        return res.status(400).json({ success: false, error: 'No AI key is configured. Add your own key in Settings.' });
      }
      await askAi(config, { text: 'Reply with exactly: OK' }, 20_000);
      const { provider, model } = config;
      return res.json({ success: true, provider, model, message: `${AI_PROVIDER_LABELS[provider]} connection successful.` });
    } catch (error) {
      if (error instanceof UserFacingError) {
        return res.status(400).json({ success: false, error: error.message });
      }
      console.error('AI connection test failed:', error);
      return res.status(500).json({ success: false, error: 'Connection test failed.' });
    }
  });

  return router;
}
