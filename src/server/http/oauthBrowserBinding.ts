import type { Request, Response } from 'express';
import { UserFacingError } from './userFacingError.js';

const LOGIN_TTL_MS = 10 * 60 * 1000;

type OAuthProvider = 'splitwise' | 'upstox';

function cookieName(provider: OAuthProvider) {
  return `nexus_oauth_${provider}`;
}

/** Remembers in this browser that it started the login identified by `nonce`. */
export function rememberOAuthLogin(req: Request, res: Response, provider: OAuthProvider, nonce: string) {
  res.cookie(cookieName(provider), nonce, {
    httpOnly: true,
    sameSite: 'lax',
    secure: req.secure,
    path: '/api',
    maxAge: LOGIN_TTL_MS,
  });
}

/**
 * Without this check, someone could start a login and trick another person into finishing it, which
 * would attach that person's brokerage or Splitwise account to the attacker's Nexus account.
 */
export function assertSameBrowser(req: Request, provider: OAuthProvider, nonce: string) {
  const cookies = (req.headers.cookie || '').split(';').map((entry) => entry.trim());
  if (!cookies.includes(`${cookieName(provider)}=${nonce}`)) {
    throw new UserFacingError('This login was started in another browser or has expired. Please connect again.');
  }
}
