import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UserFacingError } from '../../http/userFacingError';

vi.mock('../../auth/requireFirebaseUser', () => ({
  requireFirebaseUser: (req: express.Request, _res: express.Response, next: express.NextFunction) => { req.user = { uid: 'uid-1' }; next(); },
}));
const store = vi.hoisted(() => ({
  getExternalConnection: vi.fn(), upsertExternalConnection: vi.fn(async () => undefined),
  updateExternalConnectionStatus: vi.fn(async () => undefined), clearExternalConnectionToken: vi.fn(async () => undefined),
}));
vi.mock('../../connections/connectionStore', () => store);
vi.mock('../../security/encryption', () => ({ encryptJson: () => 'sealed', decryptJson: () => ({ token: '1234567890123', queryId: '42' }) }));
const fetchFlexReport = vi.hoisted(() => vi.fn());
vi.mock('./ibkrFlexClient', () => ({ fetchFlexReport }));

async function app() {
  const { createIbkrRouter } = await import('./ibkrRoutes');
  const server = express();
  server.use(express.json());
  server.use('/', createIbkrRouter());
  return request(server);
}
const KEY = '1234567890123';

describe('ibkrRoutes', () => {
  beforeEach(() => { vi.clearAllMocks(); fetchFlexReport.mockResolvedValue('<FlexQueryResponse/>'); });

  it('saves the key sealed, for the signed-in person, and never sends it back', async () => {
    const response = await (await app()).post('/connect').send({ token: KEY, queryId: '42', days: 365, uid: 'someone-else' });
    expect(response.status).toBe(200);
    expect(response.body.report).toBe('<FlexQueryResponse/>');
    expect(store.upsertExternalConnection).toHaveBeenCalledWith(expect.objectContaining({ uid: 'uid-1', provider: 'ibkr', tokenBlob: 'sealed' }));
    expect(JSON.stringify([response.body, store.upsertExternalConnection.mock.calls])).not.toContain(KEY);
  });
  it('saves nothing when the key does not work', async () => {
    fetchFlexReport.mockRejectedValue(new UserFacingError('Not accepted.', 409));
    const response = await (await app()).post('/connect').send({ token: KEY, queryId: '42' });
    expect(response.status).toBe(409);
    expect(store.upsertExternalConnection).not.toHaveBeenCalled();
  });
  it('turns away anything that is not a number', async () => {
    const response = await (await app()).post('/connect').send({ token: 'abc&q=1', queryId: '42' });
    expect(response.status).toBe(400);
    expect(fetchFlexReport).not.toHaveBeenCalled();
  });
  it('hides unexpected errors', async () => {
    store.getExternalConnection.mockRejectedValue(new Error(`secret ${KEY}`));
    const response = await (await app()).post('/refresh');
    expect(response.status).toBe(500);
    expect(response.text).not.toContain(KEY);
  });
  it('deletes the key on disconnect', async () => {
    expect((await (await app()).post('/disconnect')).status).toBe(200);
    expect(store.clearExternalConnectionToken).toHaveBeenCalledWith('uid-1', 'ibkr');
  });
});
