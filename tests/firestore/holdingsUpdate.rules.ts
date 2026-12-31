import { readFileSync } from 'node:fs';
import { assertFails, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, type Firestore } from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { countChanges, readBackup, restoreBackup } from '../../src/lib/backup';
import { buildExportPayload } from '../../src/lib/dataPortability';
import { buildHouseholdFinanceBaseline } from '../../src/lib/householdFinance';
import { planByHand } from '../../src/lib/holdingsUpdate';
import { applyHoldingsUpdate, MAX_RESTORE_BYTES, savedSize, undoHoldingsUpdate, type HoldingsUpdateInput, type RestorePoint } from '../../src/lib/sources';
import type { Asset } from '../../src/store/db';
import { normalizePortfolio, type PortfolioDocument } from '../../src/store/portfolioHelpers';
import { changeSavedPortfolio, saveDailyTotal, savePortfolio, saveRefreshedPrices } from '../../src/store/portfolioSaves';

/** The app's own saving code against the real rules and the real size limit. */
const OWNER = { uid: 'owner-uid', email: 'owner@example.com' };
const PARTNER = { uid: 'partner-uid', email: 'partner@example.com' };
const STRANGER = { uid: 'stranger-uid', email: 'stranger@example.com' };
const ID = 'household';
const LIMIT = 1_048_576;

let env: RulesTestEnvironment;
const as = (person: typeof OWNER) => env.authenticatedContext(person.uid, { email: person.email, email_verified: true }).firestore() as unknown as Firestore;

const asset = (index: number, over: Partial<Asset> = {}): Asset => ({
  id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, name: `Sample Global Holding Number ${index}`, ticker: `TSE:SMPL${index}`, quantity: 10 + index, costBasis: 1000.55 + index,
  currency: 'CAD', owner: 'Asha', country: 'Canada', assetClass: 'TFSA', accountType: 'TFSA', autoUpdate: true, currentPrice: 101.25, previousClose: 100.5, priceAsOf: 1_790_000_000_000,
  priceCheckedAt: 1_790_000_000_000, lastUpdated: 1_790_000_000_000, priceFetchStatus: 'success', priceProvider: 'yahoo', purchaseDate: '2023-02-14', holdingPlatform: 'Wealthsimple', comments: 'An invented note about this purchase', ...over,
});
const household = (assets: Asset[], over: Record<string, unknown> = {}) => ({
  assets, assetClasses: [], ownerEmail: OWNER.email, ownerUid: OWNER.uid,
  members: [{ email: OWNER.email, role: 'owner', uid: OWNER.uid }, { email: PARTNER.email, role: 'partner', uid: PARTNER.uid }], memberEmails: [OWNER.email, PARTNER.email], ...over,
});
const seed = (assets: Asset[], over = {}) => env.withSecurityRulesDisabled((context) => setDoc(doc(context.firestore() as unknown as Firestore, 'portfolios', ID), household(assets, over)));
const load = async (db: Firestore) => normalizePortfolio((await getDoc(doc(db, 'portfolios', ID))).data() as Partial<PortfolioDocument>);

const source = { platformId: 'wealthsimple', platformName: 'Wealthsimple', owner: 'Asha', method: 'file' as const };
const update = (assets: Asset[], edits: Parameters<typeof planByHand>[1]): HoldingsUpdateInput => ({ changes: planByHand(assets, edits), source });
/** As in PortfolioContext. */
const apply = (db: Firestore, input: HoldingsUpdateInput) => changeSavedPortfolio(db, ID, (current) => {
  const { portfolio, undo } = applyHoldingsUpdate(current, input);
  return { portfolio, result: undo };
});
const undo = (db: Firestore, point: RestorePoint) => changeSavedPortfolio(db, ID, (current) => {
  const { portfolio, kept } = undoHoldingsUpdate(current, point.undo);
  return { portfolio, result: kept };
});
const clean = ({ lastUpdated: _at, ...rest }: Asset) => JSON.parse(JSON.stringify(rest));

beforeAll(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-nexus', firestore: { rules: readFileSync('firestore.rules', 'utf8') } });
});
beforeEach(() => env.clearFirestore());
afterAll(() => env?.cleanup());

it('applies an update and takes it back after a reload, also for the other member', async () => {
  const before = [asset(1), asset(2, { comments: undefined }), asset(3)];
  await seed(JSON.parse(JSON.stringify(before)));
  const shown = await load(as(OWNER));
  await apply(as(OWNER), update(shown.assets, { [before[0].id]: { quantity: 50 }, [before[1].id]: { remove: true } }));

  const saved = await load(as(PARTNER));
  expect(saved.assets.map((item) => item.quantity)).toEqual([50, 13]);
  expect(saved.restorePoints).toHaveLength(1);
  expect(await undo(as(PARTNER), saved.restorePoints![0])).toBe(0);
  const back = await load(as(OWNER));
  expect(back.assets.map(clean).sort((left, right) => left.id.localeCompare(right.id))).toEqual(before.map(clean));
  expect([back.restorePoints, back.sources, back.holdingsUpdates]).toEqual([[], [], []]);
});

it('keeps what the other member edited in between, and refuses a preview that is out of date', async () => {
  const before = [asset(1), asset(2)];
  await seed(before);
  const preview = update((await load(as(OWNER))).assets, { [before[0].id]: { quantity: 50 } });
  const edit = async (index: number, quantity: number) => {
    const shown = await load(as(PARTNER));
    await savePortfolio(as(PARTNER), ID, { ...shown, assets: shown.assets.map((item, at) => (at === index ? { ...item, quantity } : item)) }, shown);
  };
  await edit(1, 99);
  await apply(as(OWNER), preview);
  expect((await load(as(OWNER))).assets.map((item) => item.quantity)).toEqual([50, 99]);

  // The same preview again no longer fits what is saved.
  await expect(apply(as(OWNER), preview)).rejects.toThrow('changed while you were looking');
  await edit(0, 60);
  const saved = await load(as(OWNER));
  expect(saved.restorePoints).toHaveLength(1);
  expect(await undo(as(OWNER), saved.restorePoints![0])).toBe(1);
  expect((await load(as(OWNER))).assets.map((item) => item.quantity)).toEqual([60, 99]);
});

it('keeps an update that lands while someone edits an older copy on their screen', async () => {
  await seed([asset(1), asset(2)]);
  const old = await load(as(PARTNER));
  await apply(as(OWNER), update(old.assets, { [asset(1).id]: { quantity: 50 } }));
  await savePortfolio(as(PARTNER), ID, { ...old, name: 'Renamed' }, old);
  const saved = await load(as(OWNER));
  expect([saved.name, saved.restorePoints?.length, saved.sources?.length, saved.holdingsUpdates?.length]).toEqual(['Renamed', 1, 1, 1]);
});

it('two updates at the same moment are both saved', async () => {
  const before = [asset(1), asset(2)];
  await seed(before);
  await Promise.all([apply(as(OWNER), update(before, { [before[0].id]: { quantity: 50 } })), apply(as(PARTNER), update(before, { [before[1].id]: { quantity: 60 } }))]);
  const saved = await load(as(OWNER));
  expect(saved.assets.map((item) => item.quantity)).toEqual([50, 60]);
  expect(saved.restorePoints).toHaveLength(2);
});

it('is closed to people outside the portfolio', async () => {
  await seed([asset(1)]);
  await assertFails(apply(as(STRANGER), update([asset(1)], { [asset(1).id]: { quantity: 50 } })));
});

it('300 holdings: imports over and over stay within the limits, and the latest can always be undone', async () => {
  const db = as(OWNER);
  await seed([]);
  const all = Array.from({ length: 300 }, (_, index) => asset(index));
  await apply(db, { changes: all.map((after) => ({ id: after.id, kind: 'added', accountLabel: '', name: after.name, before: null, after, costEstimated: false, selected: true })), source, summary: '300 new' });
  let saved = await load(db);
  for (let round = 1; round <= 6; round += 1) {
    await apply(db, update(saved.assets, Object.fromEntries(saved.assets.map((item) => [item.id, { quantity: item.quantity + round }]))));
    saved = await load(db);
  }
  expect(savedSize(saved.restorePoints)).toBeLessThanOrEqual(MAX_RESTORE_BYTES);
  const last = saved.assets[0].quantity;
  await undo(db, saved.restorePoints!.at(-1)!);
  expect((await load(db)).assets[0].quantity).toBe(last - 6);

  await apply(db, update((await load(db)).assets, Object.fromEntries(all.map((item) => [item.id, { remove: true }]))));
  saved = await load(db);
  expect(saved.assets).toHaveLength(0);
  await undo(db, saved.restorePoints!.at(-1)!);
  expect((await load(db)).assets).toHaveLength(300);
});

it('ordinary edits and prices still save when undo data has filled the portfolio', async () => {
  const db = as(OWNER);
  // Close to the limit with undo data, and past it with one more long note.
  const point = (id: string): RestorePoint => ({ at: Date.now(), summary: 'x'.repeat(80_000), undo: { updateId: id, holdings: { appliedAt: 1, steps: [] }, previousSource: null, source } });
  const assets = Array.from({ length: 8 }, (_, index) => asset(index, { comments: 'n'.repeat(98_000) }));
  await seed(assets, { restorePoints: [point('1'), point('2'), point('3')] });
  const shown = await load(db);
  const next = { ...shown, assets: [...shown.assets, asset(9, { comments: 'n'.repeat(60_000) })] };
  expect(savedSize(next)).toBeGreaterThan(LIMIT);
  // Without making room, Firestore would refuse it.
  await expect(setDoc(doc(db, 'portfolios', ID), JSON.parse(JSON.stringify(next)))).rejects.toThrow(/size|bytes|large/i);
  await savePortfolio(db, ID, next, shown);
  let saved = await load(db);
  expect(saved.assets).toHaveLength(9);
  expect(saved.restorePoints!.map((item) => item.undo.updateId)).toEqual(['3']);

  await saveRefreshedPrices(db, ID, saved.assets.map((item) => ({ ...item, currentPrice: 7, priceFetchMessage: 'm'.repeat(10_000) })));
  saved = await load(db);
  expect([saved.assets[0].currentPrice, saved.restorePoints!.length]).toEqual([7, 0]);
});

it('any member can save the day, and edits from an older screen keep it', async () => {
  const rates = { CAD: 1.4, INR: 90 };
  const noon = Date.UTC(2026, 11, 16, 17);
  const day = (person: typeof OWNER, now: number, change = (assets: Asset[]) => assets) => saveDailyTotal(as(person), ID, 'CAD', rates, change, now);
  const growth = ({ changeMonths = [] }: PortfolioDocument) => changeMonths.flatMap(({ owners }) => owners).reduce((sum, one) => sum + one.growth[0], 0);
  await seed([asset(1, { autoUpdate: false })]);
  const old = await load(as(OWNER));
  await Promise.all([day(OWNER, noon), day(PARTNER, noon)]);
  // Both see a price that rose by 1 since, and both save. It counts once.
  const risen = (assets: Asset[]) => assets.map((item) => ({ ...item, currentPrice: item.currentPrice! + 1 }));
  await Promise.all([day(OWNER, noon + 86_400_000, risen), day(PARTNER, noon + 86_400_000, risen)]);
  expect(growth(await load(as(OWNER)))).toBe(asset(1).quantity);
  await savePortfolio(as(OWNER), ID, { ...old, name: 'Renamed' }, old);
  await apply(as(OWNER), update(old.assets, { [asset(1).id]: { quantity: 50 } }));
  const saved = await load(as(OWNER));
  expect([saved.name, saved.assets[0].quantity, saved.dailyTotals?.map(({ day }) => day)]).toEqual(['Renamed', 50, ['2026-12-16', '2026-12-17']]);
  // A screen from before the first day was saved knows neither field, and keeps both.
  expect([growth(saved), saved.changeBase?.day, saved.holdingsUpdates?.[0].moved?.length]).toEqual([asset(1).quantity, '2026-12-17', 1]);
  await assertFails(day(STRANGER, noon));

  // Taking an update back, and erasing the holdings, leave the days. Only a restored backup or a clear request changes them.
  await undo(as(PARTNER), saved.restorePoints![0]);
  const undone = await load(as(OWNER));
  expect([undone.assets[0].quantity, undone.dailyTotals]).toEqual([asset(1).quantity, saved.dailyTotals]);
  await savePortfolio(as(OWNER), ID, { ...undone, assets: [] }, undone);
  const erased = await load(as(OWNER));
  expect([erased.assets, erased.dailyTotals]).toEqual([[], saved.dailyTotals]);
  await savePortfolio(as(OWNER), ID, { ...erased, dailyTotals: saved.dailyTotals!.slice(0, 1) }, erased);
  expect((await load(as(PARTNER))).dailyTotals).toHaveLength(1);
});

it('brings a backup back and takes it back after a reload, with the settings', async () => {
  const before = [asset(1), asset(2), asset(3)];
  await seed(before, { primaryCurrency: 'CAD', secondaryCurrency: 'USD', baseCurrency: 'CAD', currencySettingsVersion: 1 });
  const household2 = buildHouseholdFinanceBaseline({ assets: before, members: [], now: 1 });
  const { data } = readBackup(buildExportPayload({
    assets: [asset(1), asset(2, { quantity: 99, comments: undefined }), asset(4), asset(5, { sourceManaged: true, connectedProvider: 'upstox' })],
    assetClasses: [{ id: 'c1', country: 'Canada', name: 'TFSA' }], baseCurrency: 'INR', primaryCurrency: 'INR', secondaryCurrency: 'CAD', householdFinance: household2,
  }));
  const shown = await load(as(OWNER));
  await changeSavedPortfolio(as(OWNER), ID, (current) => {
    const { portfolio, undo: result } = restoreBackup(current, { data, mode: 'replace', expected: countChanges(shown.assets, data, 'replace') });
    return { portfolio, result };
  });
  const saved = await load(as(PARTNER));
  expect(saved.assets.map((item) => item.quantity)).toEqual([11, 99, 14]);
  expect([saved.primaryCurrency, saved.assetClasses.length, saved.householdFinance?.people.length, saved.members.length]).toEqual(['INR', 1, household2.people.length, 2]);

  expect(await undo(as(PARTNER), saved.restorePoints![0])).toBe(0);
  const back = await load(as(OWNER));
  expect(back.assets.map(clean).sort((left, right) => left.id.localeCompare(right.id))).toEqual(before.map(clean));
  expect([back.primaryCurrency, back.secondaryCurrency, back.assetClasses, back.householdFinance]).toEqual(['CAD', 'USD', [], undefined]);
});
