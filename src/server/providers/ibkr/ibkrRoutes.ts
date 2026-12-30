import { Router } from 'express';
import type { Request, Response } from 'express';
import { requireFirebaseUser } from '../../auth/requireFirebaseUser.js';
import { clearExternalConnectionToken, getExternalConnection, updateExternalConnectionStatus, upsertExternalConnection } from '../../connections/connectionStore.js';
import { UserFacingError } from '../../http/userFacingError.js';
import { decryptJson, encryptJson } from '../../security/encryption.js';
import { fetchFlexReport, type FlexAccess } from './ibkrFlexClient.js';

const PROVIDER = 'ibkr' as const;
const DAY = 86_400_000;

function sendError(res: Response, error: unknown) {
  if (error instanceof UserFacingError) return res.status(error.status).json({ error: error.message });
  return res.status(500).json({ error: 'Something went wrong. Please try again.' });
}

/** The key and query number are digits only, which also keeps anything else out of the address. */
function readAccess(body: unknown): FlexAccess & { days: number } {
  const { token, queryId, days } = (body ?? {}) as Record<string, unknown>;
  const digits = (value: unknown) => String(value ?? '').replace(/\s/g, '');
  if (!/^\d{10,40}$/.test(digits(token))) throw new UserFacingError('The key is a long number. Copy it again from Interactive Brokers.', 400);
  if (!/^\d{1,12}$/.test(digits(queryId))) throw new UserFacingError('The query number is a short number. Copy it again from Interactive Brokers.', 400);
  const chosen = Number(days);
  return { token: digits(token), queryId: digits(queryId), days: chosen >= 1 && chosen <= 366 ? Math.floor(chosen) : 365 };
}

/** Each person connects their own Interactive Brokers login: every route works on the signed-in user only. */
export function createIbkrRouter() {
  const router = Router();
  router.use(requireFirebaseUser);

  router.get('/status', async (req: Request, res: Response) => {
    try {
      const connection = await getExternalConnection(req.user!.uid, PROVIDER);
      return res.json({ connected: Boolean(connection?.tokenBlob), accessEndsAt: connection?.accessEndsAt ?? null });
    } catch (error) {
      return sendError(res, error);
    }
  });

  router.post('/connect', async (req: Request, res: Response) => {
    try {
      const { days, ...access } = readAccess(req.body);
      const encrypted = encryptJson(access);
      // Saved only once it has worked.
      const report = await fetchFlexReport(access);
      const now = Date.now();
      const accessEndsAt = now + days * DAY;
      await upsertExternalConnection({
        uid: req.user!.uid, provider: PROVIDER, status: 'connected', displayName: 'Interactive Brokers',
        tokenBlob: encrypted, connectedAt: now, accessEndsAt, lastSyncAt: now, lastError: undefined,
      });
      return res.json({ report, accessEndsAt });
    } catch (error) {
      return sendError(res, error);
    }
  });

  router.post('/refresh', async (req: Request, res: Response) => {
    try {
      const connection = await getExternalConnection(req.user!.uid, PROVIDER);
      if (!connection?.tokenBlob) throw new UserFacingError('Interactive Brokers is not connected.', 409);
      const report = await fetchFlexReport(decryptJson<FlexAccess>(connection.tokenBlob));
      await updateExternalConnectionStatus(req.user!.uid, PROVIDER, 'connected', { lastSyncAt: Date.now() });
      return res.json({ report, accessEndsAt: connection.accessEndsAt ?? null });
    } catch (error) {
      return sendError(res, error);
    }
  });

  router.post('/disconnect', async (req: Request, res: Response) => {
    try {
      await clearExternalConnectionToken(req.user!.uid, PROVIDER);
      await updateExternalConnectionStatus(req.user!.uid, PROVIDER, 'disconnected', { accessEndsAt: undefined });
      return res.json({ success: true });
    } catch (error) {
      return sendError(res, error);
    }
  });

  return router;
}
