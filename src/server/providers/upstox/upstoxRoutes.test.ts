import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../auth/requireFirebaseUser', () => ({
  requireFirebaseUser: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    req.user = { uid: 'uid-1' };
    next();
  },
}));

vi.mock('./upstoxService', () => ({
  buildLoginRedirect: vi.fn((params: Record<string, string>, from = 'settings') => `/?${new URLSearchParams({ view: from, ...params })}`),
  buildUpstoxAuthorizeUrl: vi.fn(async () => ({ authorizeUrl: 'https://api-v2.upstox.com/dialog', nonce: 'nonce-1' })),
  completeUpstoxCallback: vi.fn(async () => ({})),
  disconnectUpstox: vi.fn(async () => ({ success: true, deactivatedHoldings: 0 })),
  getUpstoxStatus: vi.fn(async () => ({ provider: 'upstox', status: 'disconnected', displayName: 'Upstox', accounts: [], holdingsSummary: { totalMarketValueByCurrency: [], totalHoldingsCount: 0, totalPositionsCount: 0 } })),
  listUpstoxHoldingsWithOverrides: vi.fn(async () => []),
  refuseRefreshWithoutLogin: vi.fn(),
  saveUpstoxHoldingOverride: vi.fn(async () => ({ uid: 'uid-1', holdingId: 'h1', updatedAt: Date.now() })),
  verifySignedState: vi.fn(() => ({ uid: 'uid-1', nonce: 'nonce-1', exp: Date.now() + 10_000 })),
}));

vi.mock('../../connections/connectionStore', () => ({
  updateExternalConnectionStatus: vi.fn(async () => undefined),
}));

describe('upstoxRoutes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('redirects callback success to integrations page', async () => {
    const { createUpstoxRouter } = await import('./upstoxRoutes.js');
    const app = express();
    app.use('/api/connections/upstox', createUpstoxRouter());

    const response = await request(app).get('/api/connections/upstox/callback?state=state&code=code')
      .set('Cookie', 'nexus_oauth_upstox=nonce-1');
    expect(response.status).toBe(302);
    expect(response.headers.location).toContain('upstox=success');
  });

  it('redirects callback failure and marks connection error when state is valid', async () => {
    const { completeUpstoxCallback } = await import('./upstoxService.js');
    vi.mocked(completeUpstoxCallback).mockRejectedValueOnce(new Error('Callback failed'));

    const { updateExternalConnectionStatus } = await import('../../connections/connectionStore.js');
    const { createUpstoxRouter } = await import('./upstoxRoutes.js');
    const app = express();
    app.use('/api/connections/upstox', createUpstoxRouter());

    const response = await request(app).get('/api/connections/upstox/callback?state=state&code=code')
      .set('Cookie', 'nexus_oauth_upstox=nonce-1');

    expect(response.status).toBe(302);
    expect(response.headers.location).toContain('upstox=error');
    expect(vi.mocked(updateExternalConnectionStatus)).toHaveBeenCalledWith('uid-1', 'upstox', 'error', {
      lastError: 'Callback failed',
    });
  });

  it('accepts a callback only in the browser that started the login', async () => {
    const { completeUpstoxCallback } = await import('./upstoxService.js');
    const { updateExternalConnectionStatus } = await import('../../connections/connectionStore.js');
    const { createUpstoxRouter } = await import('./upstoxRoutes.js');
    const app = express();
    app.use('/api/connections/upstox', createUpstoxRouter());

    const connect = await request(app).get('/api/connections/upstox/connect');
    expect(connect.headers['set-cookie'][0]).toMatch(/^nexus_oauth_upstox=nonce-1;.*HttpOnly.*SameSite=Lax/);

    const callback = await request(app).get('/api/connections/upstox/callback?state=state&code=code');
    expect(callback.headers.location).toContain('upstox=error');
    expect(vi.mocked(completeUpstoxCallback)).not.toHaveBeenCalled();
    expect(vi.mocked(updateExternalConnectionStatus)).not.toHaveBeenCalled();
  });

  it.each(['code=code', 'error=access_denied'])('returns to Sources when the login was started there (%s)', async (query) => {
    const { verifySignedState, buildUpstoxAuthorizeUrl } = await import('./upstoxService.js');
    vi.mocked(verifySignedState).mockReturnValueOnce({ uid: 'uid-1', nonce: 'nonce-1', exp: 0, from: 'sources' });
    const { createUpstoxRouter } = await import('./upstoxRoutes.js');
    const app = express();
    app.use('/api/connections/upstox', createUpstoxRouter());

    await request(app).get('/api/connections/upstox/connect?from=sources');
    expect(vi.mocked(buildUpstoxAuthorizeUrl)).toHaveBeenCalledWith('uid-1', 'sources');
    const response = await request(app).get(`/api/connections/upstox/callback?state=state&${query}`).set('Cookie', 'nexus_oauth_upstox=nonce-1');
    expect(response.headers.location).toContain('view=sources');
  });

  it('changes only the override fields in the request, and clears emptied ones', async () => {
    const { saveUpstoxHoldingOverride } = await import('./upstoxService.js');
    const { createUpstoxRouter } = await import('./upstoxRoutes.js');
    const app = express();
    app.use(express.json());
    app.use('/api/connections/upstox', createUpstoxRouter());

    await request(app).post('/api/connections/upstox/overrides/h1').send({ hidden: true, notes: ' ' });

    const patch = vi.mocked(saveUpstoxHoldingOverride).mock.calls[0][2];
    expect(Object.keys(patch).sort()).toEqual(['hidden', 'notes']);
    expect(patch).toEqual({ hidden: true, notes: undefined });
  });
});
