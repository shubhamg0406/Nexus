/** `fetch` that gives up instead of holding a request (or a serverless function) open forever. */
export function fetchWithTimeout(input: string | URL, init: RequestInit = {}, timeoutMs = 10_000): Promise<Response> {
  return fetch(input, { ...init, signal: init.signal ?? AbortSignal.timeout(timeoutMs) });
}
