import { hasUnknownCost, labelOf } from './figures';
import type { Dimension, Sort, Valued } from './figures';
import { hasOldPrice } from './freshness';

export type FilterKey = Exclude<Dimension, 'person'> | 'result' | 'more';
export interface HoldingsFilter { text: string; only: Partial<Record<FilterKey, string[]>> }

export const NO_FILTER: HoldingsFilter = { text: '', only: {} };
export const FILTERS: Array<{ key: FilterKey; label: string }> = [
  { key: 'account', label: 'Account type' }, { key: 'class', label: 'Type' }, { key: 'country', label: 'Country' }, { key: 'platform', label: 'Place' },
  { key: 'result', label: 'Result' }, { key: 'currency', label: 'Currency' }, { key: 'more', label: 'More' },
];

export const UNKNOWN_COST = 'No purchase price';
export const TAX_LOSS = 'Tax loss';
const RESULTS = ['In profit', 'At a loss', TAX_LOSS, 'No gain or loss', UNKNOWN_COST];
const MORE = ['Needs an update', 'Price out of date', 'Typed in by hand', 'With notes'];

/** Everything this holding counts as, so that one can be both at a loss and a tax loss. */
function labelsOf(holding: Valued, key: FilterKey): string[] {
  const { gain, cost, asset, price } = holding;
  if (key === 'result') {
    if (hasUnknownCost(holding)) return [UNKNOWN_COST];
    if (gain === null || Math.abs(gain) < 0.005) return ['No gain or loss'];
    if (gain > 0) return ['In profit'];
    // Down by more than 5% of what was paid. It only lists them.
    return cost !== null && gain / cost < -0.05 ? ['At a loss', TAX_LOSS] : ['At a loss'];
  }
  if (key === 'more') {
    return [holding.isOld && MORE[0], hasOldPrice(holding) && MORE[1], price.state === 'manual' && MORE[2], asset.comments?.trim() && MORE[3]].filter((label): label is string => Boolean(label));
  }
  return [labelOf(holding, key)];
}

/** What there is to choose from, in a fixed or alphabetical order. */
export function listOptions(holdings: Valued[], key: FilterKey): string[] {
  const found = new Set(holdings.flatMap((holding) => labelsOf(holding, key)));
  if (key === 'result') return RESULTS.filter((label) => found.has(label));
  if (key === 'more') return MORE.filter((label) => found.has(label));
  return [...found].sort((left, right) => left.localeCompare(right));
}

export function filterHoldings(holdings: Valued[], filter: HoldingsFilter): Valued[] {
  const words = filter.text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const chosen = (Object.entries(filter.only) as Array<[FilterKey, string[]]>).filter(([, labels]) => labels.length);
  return holdings.filter((holding) => {
    const { asset } = holding;
    if (words.length) {
      const text = [asset.name, asset.ticker, asset.accountType, asset.comments, asset.assetClass, holding.className, holding.person, holding.platform, holding.country].filter(Boolean).join(' ').toLowerCase();
      if (!words.every((word) => text.includes(word))) return false;
    }
    return chosen.every(([key, labels]) => labelsOf(holding, key).some((label) => labels.includes(label)));
  });
}

export function toggleFilter(filter: HoldingsFilter, key: FilterKey, label: string): HoldingsFilter {
  const labels = filter.only[key] ?? [];
  return { ...filter, only: { ...filter.only, [key]: labels.includes(label) ? labels.filter((other) => other !== label) : [...labels, label] } };
}

export const listChips = (filter: HoldingsFilter) => FILTERS.flatMap(({ key }) => (filter.only[key] ?? []).map((label) => ({ key, label })));

export type GroupBy = 'platform' | 'account' | 'class' | 'none';
export interface HoldingsView { sort: Sort; groupBy: GroupBy; layout: 'list' | 'table' }

export const SORTS: Array<{ label: string; sort: Sort }> = [
  { label: 'Largest first', sort: { by: 'value', isDown: true } }, { label: 'Biggest gain first', sort: { by: 'gain', isDown: true } }, { label: 'Biggest loss first', sort: { by: 'gain', isDown: false } },
  { label: 'Name, A to Z', sort: { by: 'name', isDown: false } }, { label: 'Oldest update first', sort: { by: 'updated', isDown: false } },
];

const VIEW_KEY = 'nexus.holdingsView.v2';
const DEFAULT_VIEW: HoldingsView = { sort: SORTS[0].sort, groupBy: 'platform', layout: 'list' };

/** How the list was last arranged on this device. */
export function readView(): HoldingsView {
  try {
    const saved = JSON.parse(window.localStorage.getItem(VIEW_KEY) || 'null');
    return saved?.sort?.by && saved.groupBy && saved.layout ? saved : DEFAULT_VIEW;
  } catch {
    return DEFAULT_VIEW;
  }
}

export function saveView(view: HoldingsView) {
  try {
    window.localStorage.setItem(VIEW_KEY, JSON.stringify(view));
  } catch {
    // Storage can be full or blocked; the arrangement still holds for this visit.
  }
}
