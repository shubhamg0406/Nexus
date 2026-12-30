import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SplitwiseApiError } from './splitwiseClient.js';

const mockVerifySignedState = vi.fn();
const mockConsumeOAuthState = vi.fn();
const mockFinalizeConnectionFromOAuth = vi.fn();
const mockMarkConnectionError = vi.fn();
const mockMarkConnectionReconnectNeeded = vi.fn();
const mockSoftRevokeConnection = vi.fn();
const mockGetStatusForUid = vi.fn();
const mockFetchAndBuildSummary = vi.fn();
const mockCreateSignedState = vi.fn();
const mockSaveOAuthState = vi.fn();
const mockSynchronizeSplitwiseReceivable = vi.fn();

vi.mock('../auth/requireFirebaseUser', () => ({
  requireFirebaseUser: (req: any, _res: any, next: any) => {
    req.user = { uid: 'firebase-user-1', email: 'user@example.com', name: 'Test' };
    next();
  },
}));

vi.mock('./splitwiseService', () => ({
  verifySignedState: (...args: unknown[]) => mockVerifySignedState(...args),
  consumeOAuthState: (...args: unknown[]) => mockConsumeOAuthState(...args),
  finalizeConnectionFromOAuth: (...args: unknown[]) => mockFinalizeConnectionFromOAuth(...args),
  markConnectionError: (...args: unknown[]) => mockMarkConnectionError(...args),
  markConnectionReconnectNeeded: (...args: unknown[]) => mockMarkConnectionReconnectNeeded(...args),
  softRevokeConnection: (...args: unknown[]) => mockSoftRevokeConnection(...args),
  getStatusForUid: (...args: unknown[]) => mockGetStatusForUid(...args),
  fetchAndBuildSummary: (...args: unknown[]) => mockFetchAndBuildSummary(...args),
  createSignedState: (...args: unknown[]) => mockCreateSignedState(...args),
  saveOAuthState: (...args: unknown[]) => mockSaveOAuthState(...args),
  synchronizeSplitwiseReceivable: (...args: unknown[]) => mockSynchronizeSplitwiseReceivable(...args),
}));

import { createSplitwiseRouter } from './splitwiseRoutes.js';

function createAppWithRouter(client?: unknown) {
  const app = express();
  app.use('/api/splitwise', createSplitwiseRouter(client as any));
  return app;
}

describe('splitwise routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockMarkConnectionError.mockResolvedValue(undefined);
  });

  it('connect returns authorize url in json mode', async () => {
    mockCreateSignedState.mockReturnValue('signed-state');
    const client = {
      getAuthorizeUrl: vi.fn().mockReturnValue('https://secure.splitwise.com/oauth/authorize?x=1'),
      exchangeCodeForAccessToken: vi.fn(),
    };

    const response = await request(createAppWithRouter(client)).get('/api/splitwise/connect?format=json');

    expect(response.status).toBe(200);
    expect(response.body.authorizeUrl).toContain('secure.splitwise.com');
    expect(mockSaveOAuthState).toHaveBeenCalled();
    expect(response.headers['set-cookie'][0]).toMatch(/^nexus_oauth_splitwise=.*HttpOnly.*SameSite=Lax/);
  });

  it('handles callback success path', async () => {
    mockVerifySignedState.mockReturnValue({ uid: 'firebase-user-1', nonce: 'nonce-1', exp: Date.now() + 1000 });
    mockConsumeOAuthState.mockResolvedValue({
      uid: 'firebase-user-1',
      nonce: 'nonce-1',
      state: 'signed-state',
      expiresAt: Date.now() + 1000,
      createdAt: Date.now(),
    });
    mockFinalizeConnectionFromOAuth.mockResolvedValue(undefined);
    mockSynchronizeSplitwiseReceivable.mockResolvedValue(undefined);

    const client = {
      exchangeCodeForAccessToken: vi.fn().mockResolvedValue({
        accessToken: 'a',
      }),
      getAuthorizeUrl: vi.fn(),
    };

    const response = await request(createAppWithRouter(client)).get('/api/splitwise/callback').set('Cookie', 'nexus_oauth_splitwise=nonce-1').query({
      state: 'signed-state',
      code: 'oauth-code',
    });

    expect(response.status).toBe(302);
    expect(response.headers.location).toBe('./done?result=success');
    expect(client.exchangeCodeForAccessToken).toHaveBeenCalled();
    expect(mockFinalizeConnectionFromOAuth).toHaveBeenCalled();
  });

  it('soft revokes on disconnect endpoint', async () => {
    mockSoftRevokeConnection.mockResolvedValue(undefined);

    const response = await request(createAppWithRouter({})).post('/api/splitwise/disconnect');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ success: true });
    expect(mockSoftRevokeConnection).toHaveBeenCalledWith('firebase-user-1');
  });

  it('sync maps splitwise 401 to reconnect-needed', async () => {
    mockSynchronizeSplitwiseReceivable.mockRejectedValue(new SplitwiseApiError('Unauthorized', 401));
    const response = await request(createAppWithRouter({})).post('/api/splitwise/sync');

    expect(response.status).toBe(401);
    expect(mockMarkConnectionReconnectNeeded).toHaveBeenCalledWith(
      'firebase-user-1',
      expect.stringContaining('reconnect'),
    );
  });

  it('refuses a callback in a browser that did not start the login', async () => {
    mockVerifySignedState.mockReturnValue({ uid: 'firebase-user-1', nonce: 'nonce-1', exp: Date.now() + 1000 });
    const response = await request(createAppWithRouter({})).get('/api/splitwise/callback').query({
      state: 'signed-state',
      code: 'oauth-code',
    });

    expect(response.headers.location).toContain('result=error');
    expect(mockConsumeOAuthState).not.toHaveBeenCalled();
    expect(mockMarkConnectionError).not.toHaveBeenCalled();
  });

  it('keeps the login when only the first sync fails', async () => {
    mockVerifySignedState.mockReturnValue({ uid: 'firebase-user-1', nonce: 'nonce-1', exp: Date.now() + 1000 });
    mockConsumeOAuthState.mockResolvedValue({ uid: 'firebase-user-1', state: 'signed-state' });
    mockSynchronizeSplitwiseReceivable.mockRejectedValue(new SplitwiseApiError('Down', 503));
    const client = { exchangeCodeForAccessToken: vi.fn().mockResolvedValue({ accessToken: 'a' }) };

    const response = await request(createAppWithRouter(client))
      .get('/api/splitwise/callback')
      .set('Cookie', 'nexus_oauth_splitwise=nonce-1')
      .query({ state: 'signed-state', code: 'oauth-code' });

    expect(response.headers.location).toBe('./done?result=success');
    expect(mockMarkConnectionError).toHaveBeenCalledWith('firebase-user-1', 'Down');
  });

  it('does not let the reason in the result page run as script', async () => {
    const response = await request(createAppWithRouter({}))
      .get('/api/splitwise/done')
      .query({ result: 'error', reason: '</script><script>alert(1)</script>' });

    expect(response.text.match(/<script>/g)).toHaveLength(1);
    expect(response.text.match(/<\/script>/g)).toHaveLength(1);
  });

  it.each([
    [429, 429],
    [503, 503],
  ])('treats a %i from Splitwise as temporary', async (fromSplitwise, expected) => {
    mockFetchAndBuildSummary.mockRejectedValue(new SplitwiseApiError('Busy', fromSplitwise));
    const response = await request(createAppWithRouter({})).get('/api/splitwise/summary');

    expect(response.status).toBe(expected);
    expect(mockMarkConnectionReconnectNeeded).not.toHaveBeenCalled();
  });
});
