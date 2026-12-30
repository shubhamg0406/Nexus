import { labelOf } from './figures';
import type { Dimension, Sort, Valued } from './figures';

export type Show = 'all' | 'gains' | 'losses' | 'top10' | 'down5';
export type PriceShow = 'all' | 'old' | 'manual' | 'latest';

export interface HoldingsFilter {
  text: string;
  only: Record<Dimension, string[]>;
  show: Show;
  prices: PriceShow;
  hasNotes: boolean;
  /** Amounts in the currency on screen; empty for no limit. */
  valueFrom: string;
  valueTo: string;
  gainFrom: string;
  gainTo: string;
}

export const NO_FILTER: HoldingsFilter = {
  text: '', only: { class: [], country: [], currency: [], platform: [], person: [] }, show: 'all', prices: 'all', hasNotes: false, valueFrom: '', valueTo: '', gainFrom: '', gainTo: '',
};

export const SHOW_LABELS: Record<Show, string> = { all: 'All holdings', gains: 'Gains', losses: 'Losses', top10: '10 largest', down5: 'Down more than 5%' };
export const PRICE_LABELS: Record<PriceShow, string> = { all: 'Any price', latest: 'Latest price', old: 'Price out of date', manual: 'Updated by hand' };

const number = (text: string) => { const value = Number(text.replace(/[\s,$₹]/g, '')); return text.trim() && Number.isFinite(value) ? value : null; };
const isWithin = (value: number | null, from: string, to: string) => {
  const [low, high] = [number(from), number(to)];
  if (low === null && high === null) return true;
  return value !== null && Number.isFinite(value) && (low === null || value >= low) && (high === null || value <= high);
};

export function filterHoldings(holdings: Valued[], filter: HoldingsFilter): Valued[] {
  const words = filter.text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matching = holdings.filter((holding) => {
    const { asset, price } = holding;
    if (words.length) {
      const text = [asset.name, asset.ticker, asset.accountType, asset.comments, holding.className, holding.person, holding.platform, holding.country].filter(Boolean).join(' ').toLowerCase();
      if (!words.every((word) => text.includes(word))) return false;
    }
    for (const by of Object.keys(filter.only) as Dimension[]) if (filter.only[by].length && !filter.only[by].includes(labelOf(holding, by))) return false;
    if (filter.show === 'gains' && !(holding.gain !== null && holding.gain > 0)) return false;
    if (filter.show === 'losses' && !(holding.gain !== null && holding.gain < 0)) return false;
    if (filter.show === 'down5' && !(holding.gain !== null && holding.cost !== null && holding.gain / holding.cost < -0.05)) return false;
    if (filter.prices === 'old' && price.state !== 'older' && price.state !== 'attention') return false;
    if (filter.prices === 'manual' && price.state !== 'manual') return false;
    if (filter.prices === 'latest' && price.state !== 'current' && price.state !== 'synced') return false;
    if (filter.hasNotes && !asset.comments?.trim()) return false;
    return isWithin(holding.value, filter.valueFrom, filter.valueTo) && isWithin(holding.gain, filter.gainFrom, filter.gainTo);
  });
  if (filter.show !== 'top10') return matching;
  return matching.filter(({ value }) => Number.isFinite(value)).sort((left, right) => right.value - left.value).slice(0, 10);
}

export interface Chip { label: string; without: HoldingsFilter }

/** Each filter that is on, and the filter without it. */
export function listChips(filter: HoldingsFilter): Chip[] {
  const chips: Chip[] = [];
  for (const by of Object.keys(filter.only) as Dimension[]) {
    for (const label of filter.only[by]) chips.push({ label, without: { ...filter, only: { ...filter.only, [by]: filter.only[by].filter((other) => other !== label) } } });
  }
  if (filter.show !== 'all') chips.push({ label: SHOW_LABELS[filter.show], without: { ...filter, show: 'all' } });
  if (filter.prices !== 'all') chips.push({ label: PRICE_LABELS[filter.prices], without: { ...filter, prices: 'all' } });
  if (filter.hasNotes) chips.push({ label: 'With notes', without: { ...filter, hasNotes: false } });
  const range = (name: string, from: string, to: string) => `${name} ${from ? `from ${from}` : ''}${from && to ? ' ' : ''}${to ? `to ${to}` : ''}`;
  if (filter.valueFrom || filter.valueTo) chips.push({ label: range('Value', filter.valueFrom, filter.valueTo), without: { ...filter, valueFrom: '', valueTo: '' } });
  if (filter.gainFrom || filter.gainTo) chips.push({ label: range('Gain', filter.gainFrom, filter.gainTo), without: { ...filter, gainFrom: '', gainTo: '' } });
  return chips;
}

export type Column = 'quantity' | 'price' | 'gain' | 'share';
export interface HoldingsView { sort: Sort; groupBy: Dimension | 'none'; isCombined: boolean; hidden: Column[] }

const VIEW_KEY = 'nexus.holdingsView.v1';
const DEFAULT_VIEW: HoldingsView = { sort: { by: 'value', isDown: true }, groupBy: 'none', isCombined: true, hidden: [] };

/** How the list was last arranged on this device. */
export function readView(): HoldingsView {
  try {
    const saved = JSON.parse(window.localStorage.getItem(VIEW_KEY) || 'null');
    return saved?.sort?.by && Array.isArray(saved.hidden) ? { ...DEFAULT_VIEW, ...saved } : DEFAULT_VIEW;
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
