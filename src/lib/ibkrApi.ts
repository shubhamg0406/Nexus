import { fetchWithTimeout } from './fetchWithTimeout';
import { auth } from './firebase';
import { assertHostedMode } from './workspaceGuard';

export interface IbkrReport {
  report: string;
  accessEndsAt: number | null;
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  assertHostedMode('Interactive Brokers');
  if (!auth.currentUser) throw new Error('Sign in to use Interactive Brokers.');
  const token = await auth.currentUser.getIdToken();
  let response: Response;
  try {
    response = await fetchWithTimeout(`/api/connections/ibkr/${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    }, 65_000);
  } catch {
    throw new Error('Nexus could not reach its server. Check your connection and try again.');
  }
  const payload = await response.json().catch(() => null) as (T & { error?: string }) | null;
  if (!response.ok || !payload) throw new Error(payload?.error || 'Interactive Brokers could not be read. Please try again.');
  return payload;
}

export const connectIbkr = (access: { token: string; queryId: string; days: number }) => call<IbkrReport>('connect', access);
export const refreshIbkr = () => call<IbkrReport>('refresh');
export const disconnectIbkr = () => call<{ success: boolean }>('disconnect');
