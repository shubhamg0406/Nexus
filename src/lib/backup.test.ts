// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Asset } from '../store/db';
import { applyBackup, readBackup } from './backup';
import { buildExportPayload } from './dataPortability';
import { buildHouseholdFinanceBaseline } from './householdFinance';

vi.mock('./priceSheetClient', () => ({ requestGoogleToken: async () => 'token' }));
import { loadFromDrive, saveToDrive } from './driveBackup';

const holding = (id: string, more: Partial<Asset> = {}): Asset => ({ id, name: `Example ${id}`, quantity: 1, costBasis: 10, currency: 'CAD', owner: 'Alex', country: 'Canada', assetClass: 'Stocks', autoUpdate: false, currentPrice: 12, ...more });
const type = { id: 'c1', country: 'Canada', name: 'Stocks' };
const copyOf = (assets: Asset[]) => buildExportPayload({ assets, assetClasses: [type], baseCurrency: 'INR', primaryCurrency: 'INR', secondaryCurrency: 'USD' });

describe('readBackup', () => {
  it('leaves out what a connection brings in, so it does not count twice', () => {
    expect(readBackup(copyOf([holding('a'), holding('b', { sourceManaged: true })])).portfolios[0].assets.map(({ id }) => id)).toEqual(['a']);
  });
  it('reads both older kinds from Google Drive', () => {
    expect(readBackup([holding('a')]).portfolios[0].assets).toHaveLength(1);
    expect(readBackup({ assets: [holding('a')], assetClasses: [type] }).portfolios[0].assetClasses).toEqual([type]);
  });
  it.each([[null], [{}], [[{ foo: 1 }]], [{ nexusExportVersion: 99 }]])('refuses %j', (raw) => expect(() => readBackup(raw)).toThrow('Nothing was changed'));
  it('refuses an empty copy, which would delete everything', () => {
    expect(() => readBackup([])).toThrow('no holdings');
    expect(() => readBackup({ assets: [], assetClasses: [] })).toThrow('no holdings');
  });
});

describe('applyBackup', () => {
  const finance = buildHouseholdFinanceBaseline({ assets: [holding('a')], members: [], now: 1 });
  it('adds what is missing and keeps the settings that are here', () => {
    const result = applyBackup(readBackup(copyOf([holding('a', { name: 'Older' }), holding('b')])), 'merge', { assets: [holding('a')], assetClasses: [type], householdFinance: finance });
    expect(result.assets.map(({ name }) => name)).toEqual(['Example a', 'Example b']);
    expect([result.primaryCurrency, result.householdFinance]).toEqual([undefined, undefined]);
  });
  it('replaces everything, but not the asset types when the copy has none', () => {
    const result = applyBackup(readBackup([holding('b')]), 'replace', { assets: [holding('a')], assetClasses: [type] });
    expect([result.assets.length, result.assets[0].id, result.assetClasses]).toEqual([1, 'b', [type]]);
  });
});

describe('Google Drive', () => {
  const answer = (body: unknown, ok = true) => ({ ok, json: async () => body });
  const google = vi.fn();
  beforeEach(() => { google.mockReset(); vi.stubGlobal('fetch', google); });
  afterEach(() => vi.unstubAllGlobals());

  it('saves the holdings themselves and replaces the copy from before', async () => {
    google.mockResolvedValueOnce(answer({ files: [{ id: 'old' }] })).mockResolvedValueOnce(answer({}));
    await saveToDrive(copyOf([holding('a')]));
    const [url, init] = google.mock.calls[1];
    expect([init.method, url.includes('/files/old?')]).toEqual(['PATCH', true]);
    expect(readBackup(JSON.parse(await init.body.get('file').text())).portfolios[0].assets).toHaveLength(1);
  });
  it('does not make a second copy when the search fails', async () => {
    google.mockResolvedValueOnce(answer({}, false));
    await expect(saveToDrive(copyOf([holding('a')]))).rejects.toThrow('did not answer');
    expect(google).toHaveBeenCalledTimes(1);
  });
  it('says so when there is no copy', async () => {
    google.mockResolvedValueOnce(answer({ files: [] }));
    await expect(loadFromDrive()).rejects.toThrow('no copy');
  });
});
