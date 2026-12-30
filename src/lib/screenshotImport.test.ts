import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./firebase', () => ({ auth: { currentUser: { getIdToken: async () => 'token' } } }));
vi.mock('./workspaceGuard', () => ({ assertHostedMode: () => {} }));

import { extractAssetsFromScreenshots } from './screenshotImport';
import { MAX_UPLOAD_BYTES } from './uploadLimits';

const image = (name: string, size = 10) => new File([new Uint8Array(size)], name, { type: 'image/png' });

describe('extractAssetsFromScreenshots', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  it('sends one file per request and keeps the results when another file fails', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({ candidates: [{ name: 'VTI' }], errors: [] })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Too many requests' }), { status: 429 }));

    const result = await extractAssetsFromScreenshots([image('a.png'), image('b.png')]);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.candidates).toHaveLength(1);
    expect(result.errors).toEqual(['File "b.png": Too many requests']);
  });

  it('explains a file that is too large instead of uploading it', async () => {
    const pdf = new File([new Uint8Array(MAX_UPLOAD_BYTES + 1)], 'big.pdf', { type: 'application/pdf' });
    await expect(extractAssetsFromScreenshots([pdf])).rejects.toThrow('larger than 4 MB');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
