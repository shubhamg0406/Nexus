// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Asset } from '../store/db';
import { normalizePortfolio } from '../store/portfolioHelpers';
import type { PortfolioDocument } from '../store/portfolioHelpers';
import { countChanges, readBackup, restoreBackup } from './backup';
import type { DailyTotal } from './dailyTotals';
import { buildExportPayload } from './dataPortability';
import type { ImportMode } from './dataPortability';
import { buildHouseholdFinanceBaseline } from './householdFinance';
import { RESTORE_DAYS, undoHoldingsUpdate } from './sources';

vi.mock('./priceSheetClient', () => ({ requestGoogleToken: async () => 'token' }));
import { loadFromDrive, saveToDrive } from './driveBackup';

const holding = (id: string, more: Partial<Asset> = {}): Asset => ({ id, name: `Example ${id}`, quantity: 1, costBasis: 10, currency: 'CAD', owner: 'Alex', country: 'Canada', assetClass: 'Stocks', autoUpdate: false, currentPrice: 12, ...more });
const type = { id: 'c1', country: 'Canada', name: 'Stocks' };
const copyOf = (assets: Asset[], more = {}) => buildExportPayload({ assets, assetClasses: [type], baseCurrency: 'INR', primaryCurrency: 'INR', secondaryCurrency: 'USD', ...more });
const day = (name: string, net = 1): DailyTotal => ({ day: name, currency: 'CAD', net, owed: 0, owners: [], rates: { CAD: 1.4, INR: 84 }, oldShare: 0 });
const NOW = Date.UTC(2026, 11, 30);

describe('readBackup', () => {
  it('leaves out what a connection brings in and says how many', () => {
    const { data, isOld, leftOut } = readBackup(copyOf([holding('a'), holding('b', { sourceManaged: true, connectedProvider: 'upstox' }), holding('c', { sourceManaged: true, connectedProvider: 'splitwise' })]));
    expect(data.portfolios[0].assets.map(({ id }) => id)).toEqual(['a']);
    expect([isOld, leftOut]).toEqual([false, 2]);
  });
  it('recognises both kinds the old Drive button saved', () => {
    expect(readBackup([holding('a')])).toMatchObject({ isOld: true, leftOut: 0 });
    const { data, isOld } = readBackup({ assets: [holding('a')], assetClasses: [type] });
    expect([isOld, data.portfolios[0].assetClasses]).toEqual([true, [type]]);
  });
  it.each([[null], [{}], [[{ foo: 1 }]], [[{ id: 'a', name: 'No amount' }]], [{ nexusExportVersion: 99 }]])('refuses %j', (raw) => expect(() => readBackup(raw)).toThrow('Nothing was changed'));
  it('refuses a copy without holdings of your own', () => {
    for (const raw of [[], { assets: [], assetClasses: [] }, copyOf([]), copyOf([holding('b', { sourceManaged: true })])]) expect(() => readBackup(raw)).toThrow('no holdings');
  });
  it('keeps the name of the portfolio', () => {
    expect(readBackup(copyOf([holding('a')], { portfolioName: 'Example family' })).data.portfolios[0].name).toBe('Example family');
  });
});

describe('restoreBackup', () => {
  const finance = buildHouseholdFinanceBaseline({ assets: [holding('a')], members: [], now: 1 });
  const here = (more: Partial<PortfolioDocument> = {}) => normalizePortfolio({ assets: [holding('same'), holding('other', { comments: 'New note' }), holding('gone')], assetClasses: [], primaryCurrency: 'CAD', secondaryCurrency: 'USD', baseCurrency: 'CAD', currencySettingsVersion: 1, ...more });
  const bring = (portfolio: PortfolioDocument, raw: unknown, mode: ImportMode, now = NOW) => {
    const { data } = readBackup(raw);
    return restoreBackup(portfolio, { data, mode, expected: countChanges(portfolio.assets, data, mode) }, now);
  };
  const copy = () => copyOf([holding('same', { lastUpdated: 5 }), holding('other', { owner: 'Sam', quantity: 3 }), holding('new')], { householdFinance: finance, dailyTotals: [day('2026-01-05'), day('2026-02-02', 9)] });
  const sorted = (assets: Asset[]) => [...assets].sort((left, right) => left.id.localeCompare(right.id));

  it('counts what is added, changed and removed', () => {
    const { data } = readBackup(copy());
    expect(countChanges(here().assets, data, 'replace')).toEqual({ added: 1, changed: 1, removed: 1 });
    expect(countChanges(here().assets, data, 'merge')).toEqual({ added: 1, changed: 0, removed: 0 });
  });

  it('adds what is missing, keeps the settings that are here, and can be undone', () => {
    const start = here({ householdFinance: { ...finance, updatedAt: 99 } });
    const { portfolio, undo } = bring(start, copy(), 'merge');
    expect(portfolio.assets).toEqual([...start.assets, holding('new')]);
    expect([portfolio.primaryCurrency, portfolio.householdFinance]).toEqual(['CAD', start.householdFinance]);
    expect(undoHoldingsUpdate(portfolio, undo).portfolio.assets).toEqual(start.assets);
  });

  it('replaces everything and undoes every part of it, from the saved undo data', () => {
    const start = here({ dailyTotals: [day('2026-02-01', 7)] });
    const { portfolio } = bring(start, copy(), 'replace');
    expect(sorted(portfolio.assets).map(({ id, owner, quantity, comments }) => [id, owner, quantity, comments])).toEqual([['new', 'Alex', 1, undefined], ['other', 'Sam', 3, undefined], ['same', 'Alex', 1, undefined]]);
    expect([portfolio.primaryCurrency, portfolio.assetClasses, portfolio.householdFinance]).toEqual(['INR', [type], finance]);
    // Days saved here stay; only older ones are added.
    expect(portfolio.dailyTotals).toEqual([day('2026-01-05'), day('2026-02-01', 7)]);
    const [point] = portfolio.restorePoints!;
    expect(point.summary).toBe('1 added, 1 changed, 1 removed');
    const { portfolio: back, kept } = undoHoldingsUpdate(portfolio, JSON.parse(JSON.stringify(point.undo)));
    expect(sorted(back.assets)).toEqual(sorted(start.assets));
    expect([back.primaryCurrency, back.assetClasses, back.householdFinance, back.dailyTotals, back.restorePoints, kept]).toEqual(['CAD', [], undefined, start.dailyTotals, [], 0]);
  });

  it('keeps what was edited after it when it is undone', () => {
    const { portfolio, undo } = bring(here(), copy(), 'replace');
    const edited = { ...portfolio, primaryCurrency: 'USD' as const, assets: portfolio.assets.map((asset) => (asset.id === 'new' ? { ...asset, quantity: 8 } : asset.id === 'other' ? { ...asset, currentPrice: 20, autoUpdate: true } : asset)) };
    const { portfolio: back, kept } = undoHoldingsUpdate(edited, undo);
    expect([back.assets.find(({ id }) => id === 'new')?.quantity, back.primaryCurrency, kept]).toEqual([8, 'USD', 2]);
    expect(back.assets.find(({ id }) => id === 'other')).toMatchObject({ owner: 'Alex', quantity: 1, currentPrice: 20 });
  });

  it('never brings back an old market price', () => {
    const live = { autoUpdate: true, ticker: 'TSE:EXM' };
    const start = here({ assets: [holding('same', { ...live, currentPrice: 50, priceAsOf: 9 })] });
    const { data } = readBackup(copyOf([holding('same', { ...live, currentPrice: 12, priceAsOf: 2 })]));
    expect(countChanges(start.assets, data, 'replace')).toEqual({ added: 0, changed: 0, removed: 0 });
    expect(bring(start, copyOf([holding('same', { ...live, currentPrice: 12, quantity: 4 })]), 'replace').portfolio.assets[0]).toMatchObject({ quantity: 4, currentPrice: 50, priceAsOf: 9 });
  });

  it('keeps the asset types when the copy has none', () => {
    expect(bring(here({ assetClasses: [type] }), [holding('b')], 'replace').portfolio.assetClasses).toEqual([type]);
  });

  it('changes nothing when the holdings changed meanwhile, or when the copy is empty', () => {
    const { data } = readBackup(copy());
    const expected = countChanges(here().assets, data, 'replace');
    expect(() => restoreBackup(here({ assets: [] }), { data, mode: 'replace', expected })).toThrow('changed while you were looking');
    expect(() => restoreBackup(here(), { data: copyOf([]), mode: 'replace', expected: { added: 0, changed: 0, removed: 3 } })).toThrow('no holdings');
  });

  it('says so when Undo does not fit, and goes ahead only when asked', () => {
    const start = here({ assets: Array.from({ length: 300 }, (_, index) => holding(`big-${index}`, { comments: 'x'.repeat(1000) })) });
    const { data } = readBackup([holding('a')]);
    const input = { data, mode: 'replace' as const, expected: countChanges(start.assets, data, 'replace') };
    expect(() => restoreBackup(start, input)).toThrow('too large to keep an Undo');
    expect(restoreBackup(start, { ...input, withoutUndo: true }).portfolio.assets).toHaveLength(1);
  });

  it('is offered for undo for 30 days', () => {
    const { portfolio } = bring(here(), copy(), 'merge');
    const later = bring(portfolio, copyOf([holding('later')]), 'merge', NOW + (RESTORE_DAYS + 1) * 86_400_000);
    expect(later.portfolio.restorePoints).toHaveLength(1);
  });
});

describe('Google Drive', () => {
  const answer = (body: unknown, ok = true) => ({ ok, json: async () => body });
  const google = vi.fn();
  /** What is in Drive, by name. */
  let drive: Record<string, unknown>;
  beforeEach(() => {
    drive = {};
    google.mockReset().mockImplementation(async (url: string) => {
      const name = Object.keys(drive).find((one) => new URL(url).searchParams.get('q')?.includes(`'${one}'`) || url.includes(`/files/id-${one}?`));
      return url.includes('alt=media') ? answer(drive[name!]) : url.includes('/upload/') ? answer({}) : answer({ files: name ? [{ id: `id-${name}`, modifiedTime: '2025-03-01T00:00:00Z' }] : [] });
    });
    vi.stubGlobal('fetch', google);
  });
  afterEach(() => vi.unstubAllGlobals());
  const upload = () => google.mock.calls.find(([url]) => url.includes('/upload/'))!;

  it('never writes over the file of an earlier version', async () => {
    drive['portfolio_data.json'] = [holding('old')];
    await saveToDrive(copyOf([holding('a')]));
    const [url, init] = upload();
    expect([init.method, url.includes('id-portfolio_data.json')]).toEqual(['POST', false]);
    expect(JSON.parse(await init.body.get('metadata').text()).name).toBe('nexus-backup.json');
    expect(readBackup(JSON.parse(await init.body.get('file').text())).data.portfolios[0].assets).toHaveLength(1);
  });
  it('replaces its own copy', async () => {
    drive['nexus-backup.json'] = {};
    await saveToDrive(copyOf([holding('a')]));
    expect([upload()[1].method, upload()[0].includes('/files/id-nexus-backup.json?')]).toEqual(['PATCH', true]);
  });
  it('opens the new copy first and the older one when asked', async () => {
    drive = { 'portfolio_data.json': [holding('old')], 'nexus-backup.json': copyOf([holding('a')]) };
    expect(await loadFromDrive()).toEqual({ raw: drive['nexus-backup.json'], savedAt: '2025-03-01T00:00:00Z', hasOlder: true });
    expect(await loadFromDrive(true)).toMatchObject({ raw: drive['portfolio_data.json'], hasOlder: false });
    delete drive['nexus-backup.json'];
    expect(readBackup((await loadFromDrive()).raw).isOld).toBe(true);
  });
  it('does not make a second copy when the search fails', async () => {
    google.mockResolvedValueOnce(answer({}, false));
    await expect(saveToDrive(copyOf([holding('a')]))).rejects.toThrow('did not answer');
    expect(google).toHaveBeenCalledTimes(1);
  });
  it('says so when there is no copy', async () => {
    await expect(loadFromDrive()).rejects.toThrow('no copy');
  });
});
