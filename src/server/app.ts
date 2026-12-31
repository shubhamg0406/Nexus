import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { createAiRouter } from './ai/aiRoutes.js';
import { createPublicMarketRouter } from './http/publicMarketRoutes.js';
import { UserFacingError } from './http/userFacingError.js';
import { rateLimit } from './http/rateLimit.js';
import { createSharedIntegrationsRouter } from './integrations/sharedRoutes.js';
import { createCasRouter } from './providers/cas/casRoutes.js';
import { createScreenshotRouter } from './providers/screenshot/screenshotRoutes.js';
import { createUpstoxRouter } from './providers/upstox/upstoxRoutes.js';
import { createIbkrRouter } from './providers/ibkr/ibkrRoutes.js';
import { createSetupStatusRouter } from './setup/setupStatusRoutes.js';
import { createSplitwiseRouter } from './splitwise/splitwiseRoutes.js';
import { getStorageAdapterAsync } from './storage/index.js';
import { createAccountDeletionRouter } from './user/accountDeletionRoutes.js';
import { createAiCredentialsRouter } from './user/aiCredentialsRoutes.js';
import { createHistoricalImportRouter } from './user/historicalImportRoutes.js';
import { createMigrationRouter } from './user/migrationRoutes.js';
import { createOnboardingRouter } from './user/onboardingRoutes.js';
import { createProfileLinkingRouter } from './user/profileLinkingRoutes.js';
import { createWorkspaceOwnershipRouter } from './user/workspaceOwnershipRoutes.js';

const MINUTE = 60_000;

/** Behind Vercel, or a proxy the operator vouches for, the client address is in X-Forwarded-For. */
function getTrustedProxyHops() {
  const configured = Number(process.env.TRUST_PROXY);
  if (Number.isInteger(configured) && configured > 0) return configured;
  return process.env.VERCEL ? 1 : false;
}

/**
 * Every `/api` route, for every way Nexus runs: the Vercel function (`api/index.ts`),
 * the self-hosted server (`server.ts`) and the Vite dev server (`vite.config.ts`).
 */
export function createApiApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', getTrustedProxyHops());

  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.use('/api', rateLimit({ max: 300, windowMs: MINUTE }));
  // Routes that call paid, slow or quota-limited services, or that destroy data.
  app.use('/api/instruments', rateLimit({ max: 60, windowMs: MINUTE }));
  app.use(['/api/ai', '/api/user/ai-credentials/test'], rateLimit({ max: 20, windowMs: MINUTE }));
  app.use(
    ['/api/connections/screenshot', '/api/import', '/api/connections/cas', '/api/cas'],
    rateLimit({ max: 20, windowMs: 10 * MINUTE }),
  );
  app.use(
    ['/api/splitwise/sync', '/api/integrations/splitwise/sync', '/api/connections/upstox/refresh', '/api/upstox/refresh', '/api/connections/upstox/symbols', '/api/upstox/symbols', '/api/integrations/shared/refresh'],
    rateLimit({ max: 20, windowMs: 10 * MINUTE }),
  );
  // Interactive Brokers itself allows ten requests a minute.
  app.use('/api/connections/ibkr', rateLimit({ max: 20, windowMs: MINUTE }));
  app.use('/api/user/account', rateLimit({ max: 10, windowMs: 60 * MINUTE }));

  app.use('/api', express.json({ limit: '2mb' }));

  app.use('/api', createPublicMarketRouter());
  app.use('/api/setup', createSetupStatusRouter());

  app.use('/api', async (_req, res, next) => {
    try {
      await getStorageAdapterAsync();
      next();
    } catch (error) {
      console.error('Storage is unavailable:', error);
      res.status(503).json({ error: 'Storage is unavailable. Check the server configuration.' });
    }
  });

  app.use(['/api/splitwise', '/api/integrations/splitwise'], createSplitwiseRouter());
  app.use('/api/integrations', createSharedIntegrationsRouter());
  app.use(['/api/connections/upstox', '/api/upstox'], createUpstoxRouter());
  app.use('/api/connections/ibkr', createIbkrRouter());
  app.use(['/api/connections/screenshot', '/api/import'], createScreenshotRouter());
  app.use(['/api/connections/cas', '/api/cas'], createCasRouter());
  app.use('/api/ai', createAiRouter());
  app.use('/api/user/ai-credentials', createAiCredentialsRouter());
  app.use('/api/user/workspace-ownership', createWorkspaceOwnershipRouter());
  app.use('/api/user/onboarding', createOnboardingRouter());
  app.use('/api/user/account', createAccountDeletionRouter());
  app.use('/api/user/migration', createMigrationRouter());
  app.use('/api/user/history', createHistoricalImportRouter());
  app.use('/api/user/members', createProfileLinkingRouter());

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  app.use('/api', (error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(error);
    if (error instanceof multer.MulterError) {
      const tooLarge = error.code === 'LIMIT_FILE_SIZE';
      return res.status(tooLarge ? 413 : 400).json({ error: tooLarge ? 'The file is too large.' : 'The upload is not valid.' });
    }
    if (error instanceof UserFacingError) {
      return res.status(error.status).json({ error: error.message });
    }
    const status = (error as { status?: unknown })?.status;
    if (typeof status === 'number' && status >= 400 && status < 500) {
      return res.status(status).json({ error: status === 413 ? 'The request is too large.' : 'The request is not valid.' });
    }
    console.error('Unhandled API error:', error);
    return res.status(500).json({ error: 'Something went wrong.' });
  });

  return app;
}
