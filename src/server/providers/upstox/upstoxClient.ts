import { fetchWithTimeout } from '../../../lib/fetchWithTimeout.js';

const UPSTOX_BASE_URL = 'https://api.upstox.com/v2';

function readRequiredEnv(name: string) {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required config: ${name}`);
  }
  return value;
}

export class UpstoxApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
    this.name = 'UpstoxApiError';
  }

  /** The access token is no longer accepted: only a new login helps. */
  get isSessionExpired() {
    return this.status === 401 || this.code === 'UDAPI100050';
  }
}

export type UpstoxTokenResponse = {
  access_token: string;
  refresh_token?: string;
  token_type?: string;
  scope?: string;
  expires_in?: number;
};

export type UpstoxProfileResponse = {
  user_id?: string;
  email?: string;
  user_name?: string;
  broker?: string;
  exchanges?: string[];
  products?: string[];
};

export type UpstoxHolding = {
  isin?: string;
  company_name?: string;
  trading_symbol?: string;
  tradingsymbol?: string;
  quantity?: number;
  average_price?: number;
  last_price?: number;
  close_price?: number;
  pnl?: number;
  instrument_token?: string;
  product?: string;
};

export type UpstoxPosition = {
  isin?: string;
  trading_symbol?: string;
  tradingsymbol?: string;
  quantity?: number;
  buy_price?: number;
  average_price?: number;
  last_price?: number;
  close_price?: number;
  pnl?: number;
  instrument_token?: string;
  product?: string;
  multiplier?: number;
};

type UpstoxErrorDetail = { message?: string; error_code?: string; errorCode?: string };

async function request<T>(path: string, init: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetchWithTimeout(`${UPSTOX_BASE_URL}${path}`, init);
  } catch {
    throw new UpstoxApiError('Upstox could not be reached. Please try again later.', 503);
  }

  const payload = await response.json().catch(() => null) as
    | { status?: string; data?: unknown; message?: string; errors?: UpstoxErrorDetail[] }
    | null;
  if (!response.ok || payload?.status?.toLowerCase() === 'error') {
    const detail = Array.isArray(payload?.errors) ? payload.errors[0] : undefined;
    const message = response.status === 429
      ? 'Upstox is limiting requests. Please try again in a few minutes.'
      : detail?.message || payload?.message || `Upstox request failed (${response.status})`;
    throw new UpstoxApiError(message, response.status, detail?.error_code || detail?.errorCode);
  }
  if (!payload || typeof payload !== 'object') {
    throw new UpstoxApiError('Upstox returned an unreadable response.', 502);
  }
  return (payload.data ?? payload) as T;
}

function withToken(accessToken: string): RequestInit {
  return { headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' } };
}

export class UpstoxClient {
  getAuthorizeUrl(state: string) {
    const url = new URL(`${UPSTOX_BASE_URL}/login/authorization/dialog`);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', readRequiredEnv('UPSTOX_CLIENT_ID'));
    url.searchParams.set('redirect_uri', readRequiredEnv('UPSTOX_REDIRECT_URI'));
    url.searchParams.set('state', state);
    return url.toString();
  }

  async exchangeCodeForToken(code: string) {
    const body = new URLSearchParams({
      code,
      client_id: readRequiredEnv('UPSTOX_CLIENT_ID'),
      client_secret: readRequiredEnv('UPSTOX_CLIENT_SECRET'),
      redirect_uri: readRequiredEnv('UPSTOX_REDIRECT_URI'),
      grant_type: 'authorization_code',
    });

    return request<UpstoxTokenResponse>('/login/authorization/token', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
  }

  async getProfile(accessToken: string) {
    return request<UpstoxProfileResponse>('/user/profile', withToken(accessToken));
  }

  async getHoldings(accessToken: string) {
    const data = await request<UpstoxHolding[] | { holdings?: UpstoxHolding[] }>(
      '/portfolio/long-term-holdings',
      withToken(accessToken),
    );
    if (Array.isArray(data)) return data;
    return Array.isArray(data.holdings) ? data.holdings : [];
  }

  async getPositions(accessToken: string) {
    const data = await request<UpstoxPosition[] | { positions?: UpstoxPosition[] }>(
      '/portfolio/short-term-positions',
      withToken(accessToken),
    );
    if (Array.isArray(data)) return data;
    return Array.isArray(data.positions) ? data.positions : [];
  }

  async logout(accessToken: string) {
    await request<unknown>('/logout', { ...withToken(accessToken), method: 'DELETE' });
  }
}
