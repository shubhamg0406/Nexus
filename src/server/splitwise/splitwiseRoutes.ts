import crypto from 'crypto';
import { Router } from 'express';
import type { Request, Response } from 'express';
import { requireFirebaseUser } from '../auth/requireFirebaseUser.js';
import { assertSameBrowser, rememberOAuthLogin } from '../http/oauthBrowserBinding.js';
import { UserFacingError } from '../http/userFacingError.js';
import { SplitwiseApiError, SplitwiseClient } from './splitwiseClient.js';
import {
  consumeOAuthState,
  createSignedState,
  fetchAndBuildSummary,
  finalizeConnectionFromOAuth,
  getStatusForUid,
  markConnectionError,
  markConnectionReconnectNeeded,
  saveOAuthState,
  softRevokeConnection,
  synchronizeSplitwiseReceivable,
  verifySignedState,
} from './splitwiseService.js';

function getSafeErrorReason(error: unknown) {
  if (!(error instanceof Error)) return 'Unknown error';
  const message = error.message || 'Unknown error';
  return message.slice(0, 200);
}

function parseOptionalPositiveInt(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return undefined;
  return parsed;
}

function getPopupDoneUrl(result: 'success' | 'error' | 'cancelled', reason?: string) {
  const params = new URLSearchParams();
  params.set('result', result);
  if (reason) params.set('reason', reason);
  return `./done?${params.toString()}`;
}

/** Records the failure and answers with a message that says whether waiting or reconnecting helps. */
async function sendSplitwiseError(res: Response, uid: string, error: unknown) {
  if (error instanceof SplitwiseApiError) {
    if (error.status === 401) {
      const message = 'Splitwise session expired. Please reconnect.';
      await markConnectionReconnectNeeded(uid, message);
      return res.status(401).json({ error: message });
    }
    if (error.status === 429) {
      res.setHeader('Retry-After', '60');
      return res.status(429).json({ error: 'Splitwise sync is temporarily rate-limited. Please retry shortly.' });
    }
    const message = error.status >= 500
      ? 'Splitwise is currently unavailable. Please try again later.'
      : `Splitwise refused the request (${error.status}).`;
    await markConnectionError(uid, message).catch(() => undefined);
    return res.status(error.status >= 500 ? 503 : 502).json({ error: message });
  }
  if (error instanceof UserFacingError) {
    return res.status(error.status).json({ error: error.message });
  }
  return res.status(400).json({ error: getSafeErrorReason(error) });
}

export function createSplitwiseRouter(client?: SplitwiseClient) {
  const router = Router();
  const getClient = () => client || new SplitwiseClient();

  router.get('/connect', requireFirebaseUser, async (req: Request, res: Response) => {
    try {
      const { uid } = req.user!;
      const nonce = crypto.randomBytes(16).toString('hex');
      const state = createSignedState({ uid, nonce });
      const authorizeUrl = getClient().getAuthorizeUrl(state);
      const createdAt = Date.now();
      await saveOAuthState({ uid, state, nonce, expiresAt: createdAt + 10 * 60 * 1000, createdAt });

      rememberOAuthLogin(req, res, 'splitwise', nonce);
      return res.json({ authorizeUrl });
    } catch (error) {
      return res.status(400).json({ error: getSafeErrorReason(error) });
    }
  });

  router.get('/callback', async (req: Request, res: Response) => {
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const oauthError = typeof req.query.error === 'string' ? req.query.error : '';

    // Set once the login is known to belong to this browser: only then may a failure be recorded.
    let uid = '';
    if (oauthError === 'access_denied') {
      return res.redirect(getPopupDoneUrl('cancelled'));
    }

    try {
      if (!state || !code) {
        throw new Error('Splitwise callback is missing required OAuth query params.');
      }

      const verifiedState = verifySignedState(state);
      assertSameBrowser(req, 'splitwise', verifiedState.nonce);
      const persistedState = await consumeOAuthState(verifiedState.uid);

      if (persistedState.uid !== verifiedState.uid || persistedState.state !== state) {
        throw new Error('Splitwise callback state mismatch.');
      }
      uid = persistedState.uid;

      const token = await getClient().exchangeCodeForAccessToken(code);
      await finalizeConnectionFromOAuth({ uid, token });
      // The account is connected at this point; a failed first sync is recorded and retried later.
      await synchronizeSplitwiseReceivable(uid, { client: getClient() })
        .catch((error) => markConnectionError(uid, getSafeErrorReason(error)));
      return res.redirect(getPopupDoneUrl('success'));
    } catch (error) {
      const reason = getSafeErrorReason(error);
      if (uid) await markConnectionError(uid, reason).catch(() => undefined);
      return res.redirect(getPopupDoneUrl('error', reason));
    }
  });

  router.get('/done', (req: Request, res: Response) => {
    const result = typeof req.query.result === 'string' ? req.query.result : 'error';
    const reason = typeof req.query.reason === 'string' ? req.query.reason.slice(0, 200) : '';
    const payloadType =
      result === 'success'
        ? 'SPLITWISE_CONNECTED'
        : result === 'cancelled'
          ? 'SPLITWISE_CANCELLED'
          : 'SPLITWISE_ERROR';
    // `<` is escaped so that a reason containing `</script>` cannot end the script.
    const payload = JSON.stringify({ type: payloadType, reason }).replace(/</g, '\\u003c');

    res.setHeader('content-type', 'text/html; charset=utf-8');
    return res.send(`<!doctype html>
<html>
  <body>
    <script>
      (function () {
        var payload = ${payload};
        try {
          localStorage.setItem('splitwise_oauth_result', JSON.stringify({
            type: payload.type,
            reason: payload.reason || '',
            at: Date.now()
          }));
        } catch (_) {}
        try {
          if (window.opener) {
            window.opener.postMessage(payload, window.location.origin);
          }
        } catch (_) {}
        window.close();
      })();
    </script>
  </body>
</html>`);
  });

  router.get('/status', requireFirebaseUser, async (req: Request, res: Response) => {
    try {
      const result = await getStatusForUid(req.user!.uid);
      return res.json(result);
    } catch {
      return res.status(500).json({ error: 'Failed to fetch Splitwise status.' });
    }
  });

  router.post('/sync', requireFirebaseUser, async (req: Request, res: Response) => {
    try {
      const synced = await synchronizeSplitwiseReceivable(req.user!.uid, { client: getClient() });
      return res.json({
        success: true,
        value: synced.value,
        currency: synced.currency,
        lastSyncedAt: synced.lastSyncedAt,
      });
    } catch (error) {
      return sendSplitwiseError(res, req.user!.uid, error);
    }
  });

  router.post('/disconnect', requireFirebaseUser, async (req: Request, res: Response) => {
    try {
      await softRevokeConnection(req.user!.uid);
      return res.json({ success: true });
    } catch {
      return res.status(500).json({ error: 'Failed to disconnect Splitwise.' });
    }
  });

  router.get('/summary', requireFirebaseUser, async (req: Request, res: Response) => {
    try {
      const limit = parseOptionalPositiveInt(req.query.limit);
      const groupId = parseOptionalPositiveInt(req.query.groupId);
      const summary = await fetchAndBuildSummary(
        req.user!.uid,
        { limit, groupId },
        getClient(),
      );
      return res.json(summary);
    } catch (error) {
      return sendSplitwiseError(res, req.user!.uid, error);
    }
  });

  return router;
}
