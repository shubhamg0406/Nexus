import { existsSync, readFileSync } from 'node:fs';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./firebaseAdmin.js', () => ({
  getFirebaseAdminAuth: () => ({ verifyIdToken: async () => { throw new Error('invalid'); } }),
  getFirebaseAdminFirestore: () => { throw new Error('Firestore must not be reached'); },
}));
vi.mock('../lib/financeServer.js', () => ({
  fetchAutoMatchedPrice: async () => ({ price: 10, currency: 'USD', provider: 'yahoo' }),
  searchInstruments: async () => [],
}));

import { createApiApp } from './app.js';

/** Every public path of the 13 former files in api/, with the answer a signed-out caller must get. */
const splitwise = [['get', '/connect'], ['get', '/status'], ['post', '/sync'], ['post', '/disconnect'], ['get', '/summary']];
const upstox = [['get', '/connect'], ['get', '/status'], ['post', '/refresh'], ['post', '/disconnect'], ['get', '/holdings'], ['post', '/overrides/h1']];
const at = (base: string, routes: string[][], status = 401) => routes.map(([method, path]) => [method, base + path, status] as const);

const OLD_ROUTES = [
  ['get', '/api/finance?ticker=VTI', 200] as const,
  ['get', '/api/setup/status', 200] as const,
  ...['/api/splitwise', '/api/integrations/splitwise'].flatMap((base) => [
    ...at(base, splitwise),
    ...at(base, [['get', '/callback']], 302),
    ...at(base, [['get', '/done']], 200),
  ]),
  ...at('/api/integrations', [['get', '/shared'], ['post', '/shared/disconnect'], ['post', '/shared/refresh']]),
  ...['/api/connections/upstox', '/api/upstox'].flatMap((base) => [
    ...at(base, upstox),
    ...at(base, [['get', '/callback']], 302),
  ]),
  ...at('/api/connections/screenshot', [['post', '/import']]),
  ...at('/api/import', [['post', '/import']]),
  ...at('/api/connections/cas', [['post', '/import']]),
  ...at('/api/cas', [['post', '/import']]),
  ...at('/api/ai', [['post', '/chat']]),
  ...at('/api/user/account', [['delete', '']]),
  ...at('/api/user/ai-credentials', [['get', ''], ['put', ''], ['delete', ''], ['post', '/test']]),
  ...at('/api/user/onboarding', [['get', ''], ['put', ''], ['post', '/complete'], ['post', '/reset']]),
  ...at('/api/user/workspace-ownership', [['get', ''], ['put', '']]),
];

type Method = 'get' | 'post' | 'put' | 'delete';

describe('public paths from before the API became one function', () => {
  beforeEach(() => {
    vi.stubEnv('APP_BASE_URL', 'https://nexus.example');
  });

  it.each(OLD_ROUTES)('%s %s still answers with %i', async (method, url, status) => {
    const response = await request(createApiApp())[method as Method](url);
    expect(response.status).toBe(status);
  });

  it.each([
    ['/api/splitwise/callback', /^\.\/done\?result=error/],
    ['/api/connections/upstox/callback', /upstox=error/],
  ])('%s handles a provider redirect with an unknown state', async (path, location) => {
    const response = await request(createApiApp()).get(`${path}?code=abc&state=unknown`);
    expect(response.status).toBe(302);
    expect(response.headers.location).toMatch(location);
  });

  it('sends every old path to the one function on Vercel', () => {
    const { rewrites } = JSON.parse(readFileSync('vercel.json', 'utf8')) as { rewrites: Array<{ source: string; destination: string }> };
    for (const [, url] of OLD_ROUTES) {
      const path = url.split('?')[0];
      expect(rewrites.find(({ source }) => new RegExp(`^${source}$`).test(path))?.destination).toBe('/api/index');
    }
    expect(existsSync('api/index.ts')).toBe(true);
  });
});
