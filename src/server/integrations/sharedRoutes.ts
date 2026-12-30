import { Router } from 'express';
import type { Request, Response } from 'express';
import type { PortfolioDocument, PortfolioMember } from '../ai/types.js';
import { requireFirebaseUser } from '../auth/requireFirebaseUser.js';
import { getPortfolioById, isPortfolioMember, isPortfolioOwner } from '../portfolioAccess.js';
import { disconnectUpstox, getUpstoxStatus, listUpstoxHoldingsWithOverrides, runUpstoxSync } from '../providers/upstox/upstoxService.js';
import { SplitwiseApiError } from '../splitwise/splitwiseClient.js';
import {
  fetchAndBuildSummary,
  getSavedSummary,
  getStatusForUid,
  markConnectionReconnectNeeded,
  softRevokeConnection,
  synchronizeSplitwiseReceivable,
} from '../splitwise/splitwiseService.js';
import { linkUserToHousehold, listLinkedMembers } from './householdLinkStore.js';

const SUMMARY_TTL_MS = 5 * 60 * 1000;
const MAX_CACHED_SUMMARIES = 200;
type SplitwiseSummary = Awaited<ReturnType<typeof fetchAndBuildSummary>>;
const summaryCache = new Map<string, SplitwiseSummary>();

function normalize(value?: string) {
  return (value || '').trim().toLowerCase();
}

function safeError(error: unknown) {
  if (error instanceof Error) return error.message.slice(0, 250);
  return 'Unknown error';
}

function getMemberUids(portfolio: PortfolioDocument) {
  return (Array.isArray(portfolio.members) ? portfolio.members : [])
    .map((member) => (typeof member.uid === 'string' ? member.uid.trim() : ''))
    .filter(Boolean);
}

/** Every household member's page load asks for this, so a recent answer from Splitwise is reused. */
async function getSplitwiseForMember(uid: string) {
  const status = await getStatusForUid(uid);
  if (status.status !== 'connected') {
    // Keep showing the last known balance until the member reconnects.
    return { status, summary: status.status === 'reconnect_needed' ? await getSavedSummary(uid) : null };
  }

  const cached = summaryCache.get(uid);
  const isCurrent = cached?.lastSyncAt != null
    && Date.now() - cached.lastSyncAt < SUMMARY_TTL_MS
    && cached.lastSyncAt >= (status.lastSyncAt ?? 0);
  if (isCurrent) return { status, summary: cached };

  try {
    const summary = await fetchAndBuildSummary(uid, { limit: 20 });
    summaryCache.delete(uid);
    summaryCache.set(uid, summary);
    if (summaryCache.size > MAX_CACHED_SUMMARIES) summaryCache.delete(summaryCache.keys().next().value as string);
    return { status, summary };
  } catch (error) {
    if (error instanceof SplitwiseApiError && error.status === 401) {
      await markConnectionReconnectNeeded(uid, 'Splitwise session expired. Please reconnect.');
      return { status: await getStatusForUid(uid), summary: await getSavedSummary(uid) };
    }
    return { status, summary: await getSavedSummary(uid), error: safeError(error) };
  }
}

function memberLabel(member: PortfolioMember & { uid: string }) {
  const email = normalize(member.email);
  if (email) return email;
  return `member:${member.uid.slice(0, 8)}`;
}

/** People manage their own accounts; an owner also manages those of members who joined the household. */
async function mayManage(portfolioId: string, targetUid: string, user: { uid: string; email?: string }) {
  if (targetUid === user.uid) return true;
  const portfolio = await getPortfolioById(portfolioId);
  if (!portfolio || !isPortfolioOwner(portfolio, user)) return false;
  return (await listLinkedMembers(portfolioId, [...getMemberUids(portfolio), user.uid])).has(targetUid);
}

export function createSharedIntegrationsRouter() {
  const router = Router();

  router.get('/shared', requireFirebaseUser, async (req: Request, res: Response) => {
    const portfolioId = typeof req.query.portfolioId === 'string' ? req.query.portfolioId.trim() : '';
    if (!portfolioId) {
      return res.status(400).json({ error: 'portfolioId is required.' });
    }

    try {
      const user = req.user!;
      const portfolio = await getPortfolioById(portfolioId);
      if (!portfolio || !isPortfolioMember(portfolio, user)) {
        return res.status(403).json({ error: 'Forbidden' });
      }

      await linkUserToHousehold(portfolioId, user.uid);
      const linkedUids = await listLinkedMembers(portfolioId, [...getMemberUids(portfolio), user.uid]);
      const members = (Array.isArray(portfolio.members) ? portfolio.members : [])
        .filter((member): member is PortfolioMember & { uid: string } =>
          typeof member.uid === 'string' && linkedUids.has(member.uid.trim()));

      // Members whose accounts are left out until they open the portfolio, so the app can say who.
      const waitingFor = (Array.isArray(portfolio.members) ? portfolio.members : [])
        .filter((member) => {
          const uid = typeof member.uid === 'string' ? member.uid.trim() : '';
          const isSelf = uid === user.uid || (Boolean(user.email) && normalize(member.email) === normalize(user.email));
          return Boolean(normalize(member.email)) && !isSelf && !linkedUids.has(uid);
        })
        .map((member) => normalize(member.email));

      const envelopes = await Promise.all(members.map(async (member) => {
        const uid = member.uid.trim();

        let upstoxStatus: Awaited<ReturnType<typeof getUpstoxStatus>>;
        let upstoxHoldings: Awaited<ReturnType<typeof listUpstoxHoldingsWithOverrides>>;
        let upstoxError: string | undefined;
        try {
          [upstoxStatus, upstoxHoldings] = await Promise.all([
            getUpstoxStatus(uid),
            listUpstoxHoldingsWithOverrides(uid),
          ]);
        } catch (error) {
          upstoxStatus = {
            id: `upstox-error-${uid}`,
            uid,
            provider: 'upstox',
            status: 'error',
            displayName: 'Upstox',
            lastError: safeError(error),
            connectedAt: 0,
            updatedAt: Date.now(),
            accounts: [],
            holdingsSummary: {
              totalMarketValueByCurrency: [],
              totalHoldingsCount: 0,
              totalPositionsCount: 0,
            },
            syncRuns: [],
          };
          upstoxHoldings = [];
          upstoxError = safeError(error);
        }

        const splitwise = await getSplitwiseForMember(uid).catch((error) => ({
          status: { connected: false, status: 'error' as const, lastError: safeError(error) },
          summary: null,
          error: safeError(error),
        }));

        return {
          member: {
            uid,
            email: member.email || '',
            role: member.role || 'partner',
            label: memberLabel(member),
          },
          upstox: {
            status: upstoxStatus,
            holdings: upstoxHoldings,
            error: upstoxError,
          },
          splitwise,
        };
      }));

      return res.json({
        portfolioId,
        members: envelopes,
        waitingFor,
      });
    } catch (error) {
      return res.status(400).json({ error: safeError(error) });
    }
  });

  router.post('/shared/disconnect', requireFirebaseUser, async (req: Request, res: Response) => {
    const portfolioId = typeof req.body?.portfolioId === 'string' ? req.body.portfolioId.trim() : '';
    const provider = typeof req.body?.provider === 'string' ? req.body.provider.trim() : '';
    const targetUid = typeof req.body?.targetUid === 'string' ? req.body.targetUid.trim() : '';

    if (!portfolioId || !provider || !targetUid) {
      return res.status(400).json({ error: 'portfolioId, provider, and targetUid are required.' });
    }
    if (provider !== 'upstox' && provider !== 'splitwise') {
      return res.status(400).json({ error: 'Unsupported provider.' });
    }

    try {
      if (!await mayManage(portfolioId, targetUid, req.user!)) {
        return res.status(403).json({ error: 'Only portfolio owner can disconnect other members.' });
      }

      if (provider === 'upstox') {
        const result = await disconnectUpstox(targetUid);
        return res.json({ success: true, provider, targetUid, result });
      }

      await softRevokeConnection(targetUid);
      return res.json({ success: true, provider, targetUid });
    } catch (error) {
      return res.status(400).json({ error: safeError(error) });
    }
  });

  router.post('/shared/refresh', requireFirebaseUser, async (req: Request, res: Response) => {
    const portfolioId = typeof req.body?.portfolioId === 'string' ? req.body.portfolioId.trim() : '';
    const provider = typeof req.body?.provider === 'string' ? req.body.provider.trim() : '';
    const targetUid = typeof req.body?.targetUid === 'string' ? req.body.targetUid.trim() : '';

    if (!portfolioId || !provider || !targetUid) {
      return res.status(400).json({ error: 'portfolioId, provider, and targetUid are required.' });
    }
    if (provider !== 'upstox' && provider !== 'splitwise') {
      return res.status(400).json({ error: 'Unsupported provider.' });
    }

    try {
      if (!await mayManage(portfolioId, targetUid, req.user!)) {
        return res.status(403).json({ error: 'Only portfolio owner can refresh other members.' });
      }

      if (provider === 'upstox') {
        const result = await runUpstoxSync(targetUid);
        return res.json({ success: true, provider, targetUid, result });
      }

      const result = await synchronizeSplitwiseReceivable(targetUid);
      return res.json({ success: true, provider, targetUid, result });
    } catch (error) {
      return res.status(400).json({ error: safeError(error) });
    }
  });

  return router;
}
