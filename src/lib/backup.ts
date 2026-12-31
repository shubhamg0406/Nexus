import type { Asset, AssetClassDef } from '../store/db';
import { NEXUS_APP_ID, NEXUS_EXPORT_VERSION, computeImportResult, validateImportPayload } from './dataPortability';
import type { ImportMode, ImportResult, NexusExportData } from './dataPortability';
import type { HouseholdFinanceState } from './householdFinance';

/** What Upstox and Splitwise bring in comes back by itself. Saved as well, it would count twice. */
const withoutConnected = (assets: Asset[]) => assets.filter((asset) => !asset.sourceManaged);
const isHolding = (asset: unknown): asset is Asset => Boolean(asset && typeof asset === 'object' && typeof (asset as Asset).id === 'string' && typeof (asset as Asset).name === 'string');

/** Reads a copy, also the two older kinds in Google Drive: a bare list of holdings, or holdings with asset types. */
export function readBackup(raw: unknown): NexusExportData {
  const older = Array.isArray(raw) ? { assets: raw }
    : raw && typeof raw === 'object' && Array.isArray((raw as { assets?: unknown }).assets) ? raw as { assets: unknown[]; assetClasses?: unknown } : null;
  const { data, valid } = validateImportPayload(older ? {
    nexusExportVersion: NEXUS_EXPORT_VERSION, app: NEXUS_APP_ID, exportedAt: '',
    portfolios: [{ assets: older.assets, assetClasses: 'assetClasses' in older && Array.isArray(older.assetClasses) ? older.assetClasses : [] }],
  } : raw);
  if (!valid || !data?.portfolios.length || !data.portfolios[0].assets.every(isHolding)) throw new Error('This is not a copy that Nexus made. Nothing was changed.');
  const portfolios = data.portfolios.map((portfolio) => ({ ...portfolio, assets: withoutConnected(portfolio.assets) }));
  // Bringing it back would delete everything that is here.
  if (portfolios[0].assets.length === 0) throw new Error('This copy has no holdings in it. Nothing was changed.');
  return { ...data, portfolios };
}

/** What to save when a copy is brought back. Adding to what is here keeps the settings that are here. */
export function applyBackup(data: NexusExportData, mode: ImportMode, current: { assets: Asset[]; assetClasses: AssetClassDef[]; householdFinance?: HouseholdFinanceState }): ImportResult {
  const result = computeImportResult(data, mode, current.assets, current.assetClasses);
  if (mode === 'merge') return { assets: result.assets, assetClasses: result.assetClasses, householdFinance: current.householdFinance ? undefined : result.householdFinance };
  // The oldest copies have no asset types.
  return { ...result, assetClasses: result.assetClasses.length ? result.assetClasses : current.assetClasses };
}
