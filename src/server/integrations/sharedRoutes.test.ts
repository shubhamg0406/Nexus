import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StorageAdapter } from '../storage/adapter.js';
import { createSqliteAdapter } from '../storage/sqliteAdapter.js';

let storage: StorageAdapter;
let currentUser: { uid: string; email?: string };
const mockGetPortfolioById = vi.fn();
const mockSoftRevoke = vi.fn(async () => undefined);

vi.mock('../storage/index.js', () => ({ getStorageAdapter: () => storage }));
vi.mock('../auth/requireFirebaseUser.js', () => ({
  requireFirebaseUser: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    req.user = currentUser;
    next();
  },
}));
vi.mock('../portfolioAccess.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../portfolioAccess.js')>(),
  getPortfolioById: () => mockGetPortfolioById(),
}));
vi.mock('../splitwise/splitwiseService.js', () => ({
  getStatusForUid: async () => ({ connected: false, status: 'disconnected' }),
  getSavedSummary: async () => null,
  softRevokeConnection: (...args: unknown[]) => mockSoftRevoke(...(args as [])),
}));

import { createSharedIntegrationsRouter } from './sharedRoutes.js';

const app = express();
app.use(express.json());
app.use('/api/integrations', createSharedIntegrationsRouter());

const OWNER = { uid: 'owner', email: 'owner@example.com' };
const VICTIM = { uid: 'victim', email: 'victim@example.com' };

async function openAs(user: typeof OWNER) {
  currentUser = user;
  const response = await request(app).get('/api/integrations/shared?portfolioId=household');
  return { status: response.status, uids: (response.body.members || []).map((entry: { member: { uid: string } }) => entry.member.uid) };
}

function setMembers(...users: Array<typeof OWNER>) {
  mockGetPortfolioById.mockResolvedValue({
    id: 'household',
    ownerUid: 'owner',
    members: users.map((user) => ({ ...user, role: user.uid === 'owner' ? 'owner' : 'partner' })),
    memberEmails: users.map((user) => user.email),
  });
}

describe('household integrations', () => {
  beforeEach(async () => {
    storage = await createSqliteAdapter(':memory:');
    setMembers(OWNER, VICTIM);
  });

  it('does not reveal a person who was merely added to the member list', async () => {
    expect(await openAs(OWNER)).toEqual({ status: 200, uids: ['owner'] });
  });

  it('shows a member once they opened the household themselves', async () => {
    await openAs(VICTIM);
    expect((await openAs(OWNER)).uids).toEqual(['owner', 'victim']);
  });

  it('forgets a member who left, even if they are listed again later', async () => {
    await openAs(VICTIM);
    setMembers(OWNER);
    await openAs(OWNER);
    setMembers(OWNER, VICTIM);
    expect((await openAs(OWNER)).uids).toEqual(['owner']);
  });

  it('refuses people outside the household', async () => {
    setMembers(OWNER);
    expect((await openAs(VICTIM)).status).toBe(403);
  });

  it('lets an owner disconnect only members who joined', async () => {
    currentUser = OWNER;
    const disconnect = () => request(app)
      .post('/api/integrations/shared/disconnect')
      .send({ portfolioId: 'household', provider: 'splitwise', targetUid: 'victim' });

    expect((await disconnect()).status).toBe(403);
    expect(mockSoftRevoke).not.toHaveBeenCalled();
    await openAs(VICTIM);
    currentUser = OWNER;
    expect((await disconnect()).status).toBe(200);
  });

  it('names the members who still have to open the portfolio', async () => {
    const waitingFor = async () => (await request(app).get('/api/integrations/shared?portfolioId=household')).body.waitingFor;
    currentUser = OWNER;
    expect(await waitingFor()).toEqual(['victim@example.com']);
    await openAs(VICTIM);
    expect(await waitingFor()).toEqual([]);
    currentUser = OWNER;
    expect(await waitingFor()).toEqual([]);
  });

  it('counts a member who has never signed in as waiting, but not the reader', async () => {
    mockGetPortfolioById.mockResolvedValue({
      id: 'household',
      members: [{ email: 'Owner@Example.com', role: 'owner' }, { email: 'new@example.com', role: 'partner' }],
      memberEmails: ['owner@example.com', 'new@example.com'],
    });
    currentUser = OWNER;
    const response = await request(app).get('/api/integrations/shared?portfolioId=household');
    expect(response.body.waitingFor).toEqual(['new@example.com']);
  });
});
