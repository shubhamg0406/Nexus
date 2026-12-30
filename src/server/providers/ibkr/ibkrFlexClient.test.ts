import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchFlexReport } from './ibkrFlexClient';

const ACCESS = { token: '1234567890123', queryId: '42' };
const noWait = async () => {};
const reply = (text: string) => new Response(text, { status: 200 });
const accepted = '<FlexStatementResponse><Status>Success</Status><ReferenceCode>987</ReferenceCode></FlexStatementResponse>';
const failed = (code: string) => `<FlexStatementResponse><Status>Warn</Status><ErrorCode>${code}</ErrorCode><ErrorMessage>raw text</ErrorMessage></FlexStatementResponse>`;
const report = '<FlexQueryResponse queryName="Nexus"></FlexQueryResponse>';

afterEach(() => vi.unstubAllGlobals());

describe('fetchFlexReport', () => {
  it('asks for the report, waits until it is ready and returns it', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(reply(accepted)).mockResolvedValueOnce(reply(failed('1019'))).mockResolvedValueOnce(reply(report));
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchFlexReport(ACCESS, noWait)).resolves.toBe(report);
    const urls = fetchMock.mock.calls.map(([url]) => new URL(String(url)));
    expect(urls.map((url) => url.pathname.split('/').pop())).toEqual(['SendRequest', 'GetStatement', 'GetStatement']);
    expect(urls.map((url) => url.searchParams.get('q'))).toEqual(['42', '987', '987']);
  });
  it.each([['1012', /expired/], ['1015', /did not accept/], ['1013', /internet addresses/], ['1014', /query number/], ['1018', /limiting/]])('explains error %s', async (code, message) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(failed(code))));
    await expect(fetchFlexReport(ACCESS, noWait)).rejects.toThrow(message);
  });
  it('gives up when the report never comes', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(reply(accepted)).mockImplementation(async () => reply(failed('1019'))));
    await expect(fetchFlexReport(ACCESS, noWait)).rejects.toThrow(/still preparing/);
  });
  it('never repeats the key in an error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error(`failed https://example.com/?t=${ACCESS.token}`)));
    const error = await fetchFlexReport(ACCESS, noWait).catch((failure: Error) => failure);
    expect(String(error)).not.toContain(ACCESS.token);
  });
});
