import { Router } from 'express';
import type { Request, Response } from 'express';
import { requireFirebaseUser } from '../../auth/requireFirebaseUser.js';
import { assertSameBrowser, rememberOAuthLogin } from '../../http/oauthBrowserBinding.js';
import { UserFacingError } from '../../http/userFacingError.js';
import {
  buildSettingsRedirect,
  buildUpstoxAuthorizeUrl,
  completeUpstoxCallback,
  disconnectUpstox,
  getUpstoxStatus,
  listUpstoxHoldingsWithOverrides,
  runUpstoxSync,
  saveUpstoxHoldingOverride,
  verifySignedState,
} from './upstoxService.js';
import { updateExternalConnectionStatus } from '../../connections/connectionStore.js';

function safeError(error: unknown) {
  if (error instanceof Error) {
    return error.message.slice(0, 250);
  }
  return 'Unknown error';
}

function sendError(res: Response, error: unknown) {
  return res.status(error instanceof UserFacingError ? error.status : 400).json({ error: safeError(error) });
}

function parseBoolean(value: unknown) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    return normalized === '1' || normalized === 'true' || normalized === 'yes';
  }
  return false;
}

export function createUpstoxRouter() {
  const router = Router();

  router.get('/connect', requireFirebaseUser, async (req: Request, res: Response) => {
    try {
      const { authorizeUrl, nonce } = await buildUpstoxAuthorizeUrl(req.user!.uid);
      rememberOAuthLogin(req, res, 'upstox', nonce);
      return res.json({ authorizeUrl });
    } catch (error) {
      return res.status(400).json({
        error: safeError(error),
        hint: 'Configure Upstox + connected-account server env vars, then retry.',
      });
    }
  });

  router.get('/callback', async (req: Request, res: Response) => {
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const code = typeof req.query.code === 'string' ? req.query.code : '';

    // Set once the login is known to belong to this browser: only then may a failure be recorded.
    let uid = '';

    try {
      if (typeof req.query.error === 'string') {
        throw new UserFacingError('The Upstox login was cancelled.');
      }
      if (!state || !code) {
        throw new Error('Upstox callback is missing required query parameters.');
      }

      const verified = verifySignedState(state);
      assertSameBrowser(req, 'upstox', verified.nonce);
      uid = verified.uid;
      await completeUpstoxCallback({ state, code });
      return res.redirect(buildSettingsRedirect({ upstox: 'success' }));
    } catch (error) {
      const reason = safeError(error);

      if (uid) {
        await updateExternalConnectionStatus(uid, 'upstox', 'error', { lastError: reason }).catch(() => undefined);
      }

      return res.redirect(buildSettingsRedirect({ upstox: 'error', reason }));
    }
  });

  router.get('/status', requireFirebaseUser, async (req: Request, res: Response) => {
    try {
      const status = await getUpstoxStatus(req.user!.uid);
      return res.json(status);
    } catch (error) {
      return res.status(500).json({ error: safeError(error) });
    }
  });

  router.post('/refresh', requireFirebaseUser, async (req: Request, res: Response) => {
    try {
      const result = await runUpstoxSync(req.user!.uid);
      return res.json(result);
    } catch (error) {
      return sendError(res, error);
    }
  });

  router.post('/disconnect', requireFirebaseUser, async (req: Request, res: Response) => {
    try {
      const result = await disconnectUpstox(req.user!.uid);
      return res.json(result);
    } catch (error) {
      return sendError(res, error);
    }
  });

  router.get('/holdings', requireFirebaseUser, async (req: Request, res: Response) => {
    try {
      const holdings = await listUpstoxHoldingsWithOverrides(req.user!.uid);
      return res.json({ holdings });
    } catch (error) {
      return sendError(res, error);
    }
  });

  router.post('/overrides/:holdingId', requireFirebaseUser, async (req: Request, res: Response) => {
    try {
      const holdingId = String(req.params.holdingId || '').trim();
      if (!holdingId) {
        return res.status(400).json({ error: 'holdingId is required.' });
      }

      const patch: Parameters<typeof saveUpstoxHoldingOverride>[2] = {};
      for (const field of ['customLabel', 'ownerOverride', 'assetClassOverride', 'notes'] as const) {
        const value = req.body?.[field];
        if (typeof value === 'string') patch[field] = value.trim().slice(0, 500) || undefined;
      }
      if (req.body?.hidden != null) patch.hidden = parseBoolean(req.body.hidden);
      const override = await saveUpstoxHoldingOverride(req.user!.uid, holdingId, patch);

      return res.json({ override });
    } catch (error) {
      return sendError(res, error);
    }
  });

  return router;
}
