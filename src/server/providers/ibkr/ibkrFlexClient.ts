import { fetchWithTimeout } from '../../../lib/fetchWithTimeout.js';
import { UserFacingError } from '../../http/userFacingError.js';

/**
 * Interactive Brokers' Flex Web Service. It only hands out reports; there is no call here, or in the
 * service, that can trade. The key travels in the address, so no address or raw error may ever be logged.
 */
const BASE_URL = 'https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService';
/** What a serverless response can carry. */
const MAX_REPORT_BYTES = 4 * 1024 * 1024;
/** A report is usually ready within seconds. Together these stay inside the 60 seconds a request may take. */
const WAITS_MS = [1500, 3000, 5000, 8000, 10_000];

export type FlexAccess = { token: string; queryId: string };

const read = (xml: string, tag: string) => xml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`))?.[1]?.trim() ?? '';

const NOT_READY = new Set(['1001', '1004', '1005', '1006', '1007', '1008', '1009', '1019', '1021']);

function toError(code: string) {
  if (code === '1012') return new UserFacingError('The Interactive Brokers key has expired. Create a new one and connect again.', 409);
  if (code === '1015' || code === '1011') return new UserFacingError('Interactive Brokers did not accept this key. Check it, or create a new one.', 409);
  if (code === '1013') return new UserFacingError('This key only works from chosen internet addresses. Create one without that limit.', 409);
  if (code === '1014' || code === '1010') return new UserFacingError('Interactive Brokers does not know this query number. Check it and try again.', 409);
  if (code === '1018') return new UserFacingError('Interactive Brokers is limiting requests. Try again in a few minutes.', 429);
  return new UserFacingError('Interactive Brokers could not prepare the report. Try again in a few minutes.', 503);
}

async function call(path: 'SendRequest' | 'GetStatement', token: string, q: string) {
  const url = new URL(`${BASE_URL}/${path}`);
  url.search = new URLSearchParams({ t: token, q, v: '3' }).toString();
  try {
    const response = await fetchWithTimeout(url, { headers: { 'User-Agent': 'portfolio-tracker', Accept: 'application/xml' }, redirect: 'error' }, 12_000);
    if (!response.ok) throw new Error();
    return await response.text();
  } catch {
    // The original error can hold the address, and with it the key.
    throw new UserFacingError('Interactive Brokers could not be reached. Try again in a few minutes.', 503);
  }
}

export async function fetchFlexReport({ token, queryId }: FlexAccess, wait = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); })): Promise<string> {
  const startedAt = Date.now();
  const request = await call('SendRequest', token, queryId);
  const reference = read(request, 'ReferenceCode');
  if (read(request, 'Status') !== 'Success' || !/^\d+$/.test(reference)) throw toError(read(request, 'ErrorCode'));

  for (const ms of WAITS_MS) {
    // One more try has to finish before the server is stopped at 60 seconds.
    if (Date.now() - startedAt + ms > 40_000) break;
    await wait(ms);
    const report = await call('GetStatement', token, reference);
    if (/<FlexQueryResponse[\s>]/.test(report)) {
      if (Buffer.byteLength(report) > MAX_REPORT_BYTES) throw new UserFacingError('This report is too large. In the query, choose the last business day as the period.', 413);
      return report;
    }
    const code = read(report, 'ErrorCode');
    if (!NOT_READY.has(code)) throw toError(code);
  }
  throw new UserFacingError('Interactive Brokers is still preparing the report. Try again in a minute.', 503);
}
