import express from 'express';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { StorageAdapter } from '../../storage/adapter.js';
import { createSqliteAdapter } from '../../storage/sqliteAdapter.js';
import { UpstoxClient } from './upstoxClient.js';

let storage: StorageAdapter;
vi.mock('../../storage/index.js', () => ({ getStorageAdapter: () => storage }));
vi.mock('../../auth/requireFirebaseUser', () => ({
  requireFirebaseUser: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    req.user = { uid: 'u1' };
    next();
  },
}));

import { createUpstoxRouter } from './upstoxRoutes.js';
import { getUpstoxStatus } from './upstoxService.js';

let server: http.Server;
let written: unknown[];

beforeEach(async () => {
  process.env.CONNECTED_ACCOUNTS_STATE_SECRET = 'state-secret';
  process.env.CONNECTED_ACCOUNTS_ENCRYPTION_KEY = 'encryption-secret';
  process.env.UPSTOX_CLIENT_ID = 'client';
  process.env.UPSTOX_REDIRECT_URI = 'http://localhost:6868/callback';
  const sqlite = await createSqliteAdapter(':memory:');
  written = [];
  // Every call that could store something, whichever method it uses.
  storage = new Proxy(sqlite, {
    get(target, name) {
      const value = Reflect.get(target, name);
      if (typeof value !== 'function') return value;
      if (name === 'batch') {
        return () => {
          const batch = target.batch();
          return { ...batch, commit: () => batch.commit(), delete: batch.delete.bind(batch), set: (...args: Parameters<typeof batch.set>) => { written.push(args); batch.set(...args); } };
        };
      }
      return (...args: unknown[]) => {
        if (name === 'setDoc' || name === 'updateDoc') written.push(args);
        return value.apply(target, args);
      };
    },
  });
  vi.spyOn(UpstoxClient.prototype, 'exchangeCodeForToken').mockResolvedValue({ access_token: 'new-key' });
  vi.spyOn(UpstoxClient.prototype, 'getProfile').mockResolvedValue({ user_id: 'x1', user_name: 'Asha' });
  vi.spyOn(UpstoxClient.prototype, 'getPositions').mockResolvedValue([]);
  const app = express();
  app.use('/upstox', createUpstoxRouter());
  server = app.listen(0);
  await new Promise((resolve) => { server.once('listening', resolve); });
});
afterEach(async () => {
  vi.restoreAllMocks();
  server.closeAllConnections();
  await new Promise((resolve) => { server.close(resolve); });
  await storage.close();
});

it('stores no key and still signs out when the tab is closed halfway through a refresh', async () => {
  let answer: (rows: never[]) => void = () => {};
  const holdings = vi.spyOn(UpstoxClient.prototype, 'getHoldings').mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  const logout = vi.spyOn(UpstoxClient.prototype, 'logout').mockResolvedValue(undefined);

  const login = await request(server).get('/upstox/connect');
  const state = new URL(login.body.authorizeUrl).searchParams.get('state')!;
  const tab = http.get({
    port: (server.address() as AddressInfo).port, path: `/upstox/callback?code=code&state=${encodeURIComponent(state)}`,
    headers: { cookie: login.headers['set-cookie'][0].split(';')[0] },
  });
  const closed = new Promise((resolve) => { tab.on('error', resolve); });
  await vi.waitFor(() => expect(holdings).toHaveBeenCalled());
  tab.destroy();
  await closed;

  // Halfway, which is also all that remains if the server itself stops here.
  expect(written.length).toBeGreaterThan(0);
  expect(JSON.stringify(written)).not.toMatch(/new-key|tokenBlob/);
  expect(logout).not.toHaveBeenCalled();
  expect(await getUpstoxStatus('u1')).toMatchObject({ lastError: expect.stringContaining('could not sign out') });

  answer([]);
  await vi.waitFor(async () => expect(await getUpstoxStatus('u1')).toMatchObject({ status: 'connected', lastError: undefined }));
  expect(logout.mock.calls).toEqual([['new-key']]);
  expect(JSON.stringify(written)).not.toMatch(/new-key|tokenBlob/);
});
