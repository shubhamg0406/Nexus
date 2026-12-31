import type { Asset } from '../store/db';
import type { PortfolioDocument } from '../store/portfolioHelpers';
import { PRICE_FIELDS } from '../store/priceRefresh';
import { copiedChange } from './changeParts';
import { readDays } from './dailyTotals';
import { NEXUS_APP_ID, NEXUS_EXPORT_VERSION, computeImportResult, validateImportPayload } from './dataPortability';
import type { ImportMode, NexusExportData } from './dataPortability';
import { isSame } from './holdingsUpdate';
import type { UpdateUndo } from './holdingsUpdate';
import { missingMarks } from './numberChecks';
import { applyDividends, hasDividendChange, missingDividends, readPeriods } from './dividends';
import { applyTrades, hasTradeChange, keepYoungUndo, missingTrades } from './trades';
import { normalizeHouseholdFinance } from './householdFinance';
import { BACKUP_ID, fitRestorePoints, listRestorePoints, MAX_SAVED_BYTES, savedSize, UndoTooLargeError } from './sources';
import type { HoldingsUndo, RestoredSettings, RestorePoint } from './sources';

export interface FoundBackup {
  data: NexusExportData;
  /** One of the two kinds the old Google Drive button saved. It could be out of date or empty. */
  isOld: boolean;
  /** Holdings that a connection brings in. They are not in `data`. */
  leftOut: number;
}

const isHolding = (asset: unknown): asset is Asset => {
  const { id, name, quantity, currency } = (asset ?? {}) as Partial<Asset>;
  return typeof id === 'string' && id !== '' && typeof name === 'string' && typeof quantity === 'number' && ['CAD', 'INR', 'USD'].includes(currency as string);
};
/** What Upstox and Splitwise bring in comes back by itself. As a typed-in holding it would count twice. */
const isConnected = (asset: Asset) => Boolean(asset.sourceManaged || asset.connectedProvider);
export const withoutConnected = (assets: Asset[]) => assets.filter((asset) => !isConnected(asset));

/** Reads a copy, also the two older kinds: a bare list of holdings, or holdings with asset types. */
export function readBackup(raw: unknown): FoundBackup {
  const older = Array.isArray(raw) ? { assets: raw }
    : raw && typeof raw === 'object' && Array.isArray((raw as { assets?: unknown }).assets) ? raw as { assets: unknown[]; assetClasses?: unknown } : null;
  const { data, valid } = validateImportPayload(older ? {
    nexusExportVersion: NEXUS_EXPORT_VERSION, app: NEXUS_APP_ID, exportedAt: '',
    portfolios: [{ assets: older.assets, assetClasses: 'assetClasses' in older && Array.isArray(older.assetClasses) ? older.assetClasses : [] }],
  } : raw);
  if (!valid || !data?.portfolios.length || !data.portfolios[0].assets.every(isHolding)) throw new Error('This is not a copy that Nexus made, or it is damaged. Nothing was changed.');
  const all = data.portfolios[0].assets;
  const assets = [...new Map(withoutConnected(all).map((asset) => [asset.id, { ...asset, costBasis: Number(asset.costBasis) || 0 }])).values()];
  // Bringing it back would delete everything that is here.
  if (assets.length === 0) throw new Error('This copy has no holdings of your own in it. Nothing was changed.');
  return { data: { ...data, portfolios: [{ ...data.portfolios[0], assets }, ...data.portfolios.slice(1)] }, isOld: Boolean(older), leftOut: all.filter(isConnected).length };
}

export interface BackupCounts { added: number; changed: number; removed: number }

/** The row to save, or the one that is here when the copy says the same. A copy never brings back an old market price. */
function mergeRow(here: Asset, copy: Asset): Asset {
  const keepsPrice = here.autoUpdate && copy.autoUpdate && here.ticker === copy.ticker && here.currency === copy.currency;
  const own = PRICE_FIELDS.filter((field) => keepsPrice || field !== 'currentPrice');
  const withOwnPrice = { ...copy, ...Object.fromEntries(own.map((field) => [field, here[field]])) } as Asset;
  if (isSame(withOwnPrice, here)) return here;
  return keepsPrice ? withOwnPrice : copy;
}

function planRows(here: Asset[], data: NexusExportData, mode: ImportMode) {
  const copies = new Map(data.portfolios[0].assets.map((asset) => [asset.id, asset]));
  const ids = new Set(here.map(({ id }) => id));
  const added = [...copies.values()].filter(({ id }) => !ids.has(id));
  const steps: UpdateUndo['steps'] = [];
  const kept = mode === 'merge' ? here : here.flatMap((asset) => {
    const copy = copies.get(asset.id);
    const next = copy ? mergeRow(asset, copy) : null;
    if (next !== asset) steps.push({ before: asset, after: next });
    return next ? [next] : [];
  });
  const counts: BackupCounts = { added: added.length, changed: steps.filter(({ after }) => after).length, removed: steps.filter(({ after }) => !after).length };
  steps.push(...added.map((after) => ({ before: null, after })));
  return { assets: [...kept, ...added], steps, counts };
}

export const countChanges = (here: Asset[], data: NexusExportData, mode: ImportMode) => planRows(here, data, mode).counts;

/** Only what differs, so that Undo stays small. */
function trimSteps(steps: UpdateUndo['steps']): UpdateUndo['steps'] {
  const always: Array<keyof Asset> = ['id', 'name', 'assetClass', 'quantity', 'costBasis', 'currentPrice'];
  const pick = (asset: Asset, fields: Iterable<string>) => Object.fromEntries([...fields].flatMap((field) => (asset[field as keyof Asset] === undefined ? [] : [[field, asset[field as keyof Asset]]]))) as unknown as Asset;
  return steps.map(({ before, after }) => {
    if (!after) return { before, after };
    if (!before) return { before, after: pick(after, always) };
    const fields = new Set<string>([...always, ...Object.keys({ ...before, ...after }).filter((field) => !isSame(before[field as keyof Asset], after[field as keyof Asset]))]);
    return { before: pick(before, fields), after: pick(after, fields) };
  });
}

/** Adding to what is here keeps the settings that are here. */
function settingsFrom(portfolio: PortfolioDocument, data: NexusExportData, mode: ImportMode): RestoredSettings {
  const copy = data.portfolios[0];
  const finance = normalizeHouseholdFinance(copy.householdFinance);
  const { assetClasses } = computeImportResult(data, mode, portfolio.assets, portfolio.assetClasses);
  const primary = copy.primaryCurrency ?? (copy.baseCurrency !== 'ORIGINAL' ? copy.baseCurrency : undefined);
  const wanted: RestoredSettings = {
    // The oldest copies have no asset types.
    ...(assetClasses.length ? { assetClasses } : {}),
    ...(finance && (mode === 'replace' || !portfolio.householdFinance) ? { householdFinance: finance } : {}),
    ...(mode === 'replace' && primary ? { primaryCurrency: primary, baseCurrency: primary } : {}),
    ...(mode === 'replace' && copy.secondaryCurrency ? { secondaryCurrency: copy.secondaryCurrency } : {}),
  };
  return Object.fromEntries(Object.entries(wanted).filter(([name, value]) => !isSame(portfolio[name as keyof RestoredSettings], value)));
}

export interface RestoreInput {
  data: NexusExportData;
  mode: ImportMode;
  /** What the person agreed to. Nothing is changed when it is no longer true. */
  expected: BackupCounts;
  /** Goes ahead when the data for Undo is too large to keep. */
  withoutUndo?: boolean;
}

/** Brings a copy back as one change to the saved portfolio, with a way back like every other update. */
export function restoreBackup(portfolio: PortfolioDocument, { data, mode, expected, withoutUndo }: RestoreInput, now = Date.now()): { portfolio: PortfolioDocument; undo: HoldingsUndo } {
  if (!data.portfolios[0]?.assets.length) throw new Error('This copy has no holdings of your own in it. Nothing was changed.');
  const { assets, steps, counts } = planRows(portfolio.assets, data, mode);
  if (!isSame(counts, expected)) throw new Error('Your holdings changed while you were looking. Nothing was changed. Check the numbers and try again.');
  const after = settingsFrom(portfolio, data, mode);
  const before = Object.fromEntries(Object.keys(after).map((name) => [name, portfolio[name as keyof RestoredSettings]])) as RestoredSettings;
  // Days saved here always stay. The copy only adds the ones from before them.
  const days = portfolio.dailyTotals ?? [];
  const addedDays = mode === 'replace' ? readDays(data.portfolios[0].dailyTotals).filter(({ day }) => !days.length || day < days[0].day) : [];
  const change = mode === 'replace' ? copiedChange(portfolio, data.portfolios[0]) : { months: [], base: null };
  // The same goes for dividends, whichever way the copy is brought back.
  const copied = { add: missingDividends(portfolio.dividends, data.portfolios[0].dividends), periods: readPeriods(data.portfolios[0].dividendPeriods) };
  const paid = hasDividendChange(copied) ? applyDividends(portfolio, copied) : null;
  const copiedTrades = missingTrades(portfolio, data.portfolios[0]);
  const traded = hasTradeChange(copiedTrades) ? applyTrades(paid?.portfolio ?? portfolio, copiedTrades, now) : null;
  const summary = [[counts.added, 'added'], [counts.changed, 'changed'], [counts.removed, 'removed'], [paid?.added.length ?? 0, paid?.added.length === 1 ? 'dividend added' : 'dividends added'], [traded?.added.length ?? 0, traded?.added.length === 1 ? 'trade added' : 'trades added']].filter(([size]) => size).map(([size, word]) => `${size} ${word}`).join(', ') || 'Settings only';
  const undo: HoldingsUndo = {
    holdings: { appliedAt: now, steps: trimSteps(steps), isWhole: true }, updateId: crypto.randomUUID(), previousSource: null,
    source: { platformId: BACKUP_ID, platformName: 'Backup', owner: '', method: 'file' },
    settings: { before, after }, ...(addedDays.length ? { addedDays: addedDays.map(({ day }) => day) } : {}), ...(change.months.length ? { addedMonths: change.months.map(({ since }) => since) } : {}), ...(change.base ? { addedBase: change.base.at } : {}), ...paid?.undo, ...traded?.undo,
  };
  const point: RestorePoint = { at: now, summary, undo };
  const marks = missingMarks(portfolio.rightNumbers, data.portfolios[0].rightNumbers);
  const next: PortfolioDocument = { ...portfolio, ...(marks.length ? { rightNumbers: [...(portfolio.rightNumbers ?? []), ...marks] } : {}), ...(paid ? { dividends: paid.portfolio.dividends, dividendPeriods: paid.portfolio.dividendPeriods } : {}), ...(traded ? { trades: traded.portfolio.trades, tradePeriods: traded.portfolio.tradePeriods, taxPools: traded.portfolio.taxPools } : {}), ...after, assets, ...(addedDays.length ? { dailyTotals: [...addedDays, ...days] } : {}), ...(change.months.length ? { changeMonths: [...change.months, ...(portfolio.changeMonths ?? [])] } : {}), ...(change.base ? { changeBase: change.base } : {}) };
  const fitted = fitRestorePoints({ ...next, restorePoints: [...listRestorePoints(portfolio.restorePoints, now), point] });
  if (!fitted.restorePoints!.includes(point) && !withoutUndo) throw new UndoTooLargeError();
  if (traded?.added.length) keepYoungUndo(portfolio.restorePoints, fitted.restorePoints, now);
  if (savedSize(fitted) > MAX_SAVED_BYTES) throw new Error('This is more than one portfolio can hold. Nothing was changed.');
  return { portfolio: fitted, undo };
}
