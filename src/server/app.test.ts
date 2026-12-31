import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockVerifyIdToken = vi.fn();
vi.mock('./firebaseAdmin.js', () => ({
  getFirebaseAdminAuth: () => ({ verifyIdToken: mockVerifyIdToken }),
  getFirebaseAdminFirestore: () => { throw new Error('Firestore must not be reached'); },
}));
const mockFetchPrice = vi.fn();
vi.mock('../lib/financeServer.js', () => ({
  fetchAutoMatchedPrice: (...args: unknown[]) => mockFetchPrice(...args),
  searchInstruments: async () => [],
}));

import { createApiApp } from './app.js';

const PROTECTED_ROUTES = [
  ['post', '/api/ai/chat'],
  ['get', '/api/splitwise/connect'],
  ['get', '/api/splitwise/status'],
  ['get', '/api/splitwise/summary'],
  ['post', '/api/splitwise/sync'],
  ['post', '/api/splitwise/disconnect'],
  ['get', '/api/integrations/splitwise/connect'],
  ['get', '/api/integrations/shared'],
  ['post', '/api/integrations/shared/disconnect'],
  ['post', '/api/integrations/shared/refresh'],
  ['get', '/api/connections/upstox/connect'],
  ['get', '/api/connections/upstox/status'],
  ['get', '/api/connections/upstox/holdings'],
  ['post', '/api/connections/upstox/refresh'],
  ['post', '/api/connections/upstox/disconnect'],
  ['post', '/api/connections/upstox/overrides/h1'],
  ['post', '/api/connections/screenshot/import'],
  ['get', '/api/user/ai-credentials'],
  ['put', '/api/user/ai-credentials'],
  ['delete', '/api/user/ai-credentials'],
  ['post', '/api/user/ai-credentials/test'],
  ['get', '/api/user/workspace-ownership'],
  ['put', '/api/user/workspace-ownership'],
  ['get', '/api/user/onboarding'],
  ['delete', '/api/user/account'],
  ['get', '/api/user/migration'],
  ['get', '/api/user/history/prices'],
  ['post', '/api/user/history/prices'],
  ['get', '/api/user/members/p1/profiles'],
  ['put', '/api/user/members/p1/link'],
] as const;

describe('the API app', () => {
  beforeEach(() => {
    mockVerifyIdToken.mockRejectedValue(new Error('invalid'));
    mockFetchPrice.mockResolvedValue({ price: 10, currency: 'USD', provider: 'yahoo' });
  });

  it.each(PROTECTED_ROUTES)('requires a sign-in for %s %s', async (method, url) => {
    const app = createApiApp();
    expect((await request(app)[method](url)).status).toBe(401);
    expect((await request(app)[method](url).set('Authorization', 'Bearer forged')).status).toBe(401);
  });

  it('answers health, prices and search without a sign-in', async () => {
    const app = createApiApp();
    expect((await request(app).get('/api/health')).body).toEqual({ status: 'ok' });
    expect((await request(app).get('/api/finance?ticker=VTI')).body.price).toBe(10);
    expect((await request(app).get('/api/finance-auto?ticker=VTI')).body.price).toBe(10);
    expect((await request(app).get('/api/instruments/search?q=vt')).body).toEqual({ suggestions: [] });
  });

  it('rejects unusable tickers without asking a provider', async () => {
    const app = createApiApp();
    for (const query of ['', '?ticker=', `?ticker=${'A'.repeat(41)}`, '?ticker[a]=1']) {
      expect((await request(app).get(`/api/finance${query}`)).status).toBe(400);
    }
    expect(mockFetchPrice).not.toHaveBeenCalled();
  });

  it('answers unknown routes and bad bodies with JSON', async () => {
    const app = createApiApp();
    const missing = await request(app).get('/api/nope');
    expect([missing.status, missing.body]).toEqual([404, { error: 'Not found' }]);

    const malformed = await request(app).post('/api/ai/chat').set('Content-Type', 'application/json').send('{');
    expect([malformed.status, malformed.body]).toEqual([400, { error: 'The request is not valid.' }]);

    const large = await request(app).post('/api/ai/chat').send({ question: 'x'.repeat(3_000_000) });
    expect(large.status).toBe(413);
  });

  it('reports an oversized or wrong upload as JSON', async () => {
    mockVerifyIdToken.mockResolvedValue({ uid: 'u1' });
    const app = createApiApp();
    const upload = (name: string, size: number) => request(app)
      .post('/api/connections/screenshot/import')
      .set('Authorization', 'Bearer token')
      .attach('screenshots', Buffer.alloc(size), name);

    expect((await upload('statement.pdf', 13 * 1024 * 1024)).status).toBe(413);
    const wrong = await upload('statement.txt', 10);
    expect([wrong.status, wrong.body.error]).toEqual([415, 'Please upload an image (PNG, JPEG, WebP, HEIC) or PDF file.']);
  });

  it('limits how often one address can search', async () => {
    const app = createApiApp();
    let last = await request(app).get('/api/instruments/search?q=vt');
    for (let count = 0; count < 60; count += 1) last = await request(app).get('/api/instruments/search?q=vt');
    expect(last.status).toBe(429);
    expect(Number(last.headers['retry-after'])).toBeGreaterThan(0);
  });
});
