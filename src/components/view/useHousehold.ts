import { useMemo } from 'react';
import { usePortfolio } from '../../store/PortfolioContext';
import { useHiddenAmounts } from '../../lib/hideAmounts';
import { missingRates, valueHoldings } from '../../lib/figures';
import type { DisplayCurrency } from '../../lib/portfolioMetrics';
import { useSampleMode } from '../../lib/samplePortfolio';
import { useSources } from '../sources/useSources';
import { EVERYONE } from './controls';

/** The holdings of the chosen person, valued once in one way. Home and Holdings both start from here. */
export function useHousehold(currency: DisplayCurrency, chosen: string) {
  // The page is drawn again, with its titles and tooltips, when amounts are hidden.
  useHiddenAmounts();
  const { assets: ownAssets, rates: ownRates, sources } = usePortfolio();
  const { isSampleMode: isSample, sampleData } = useSampleMode();
  const from = useSources();
  const { people } = from;
  const assets = isSample ? sampleData.assets : ownAssets;
  const rates = isSample ? sampleData.rates : ownRates;

  const all = useMemo(() => valueHoldings(assets, { currency, rates, people, records: isSample ? [] : sources }), [assets, currency, rates, people, sources, isSample]);
  const names = useMemo(() => [...new Set(all.map(({ person }) => person))].sort(), [all]);
  // Somebody chosen in another portfolio may not be in this one.
  const person = names.includes(chosen) ? chosen : EVERYONE;
  const mine = useMemo(() => (person === EVERYONE ? all : all.filter((holding) => holding.person === person)), [all, person]);
  const counted = useMemo(() => mine.filter(({ asset }) => !asset.hiddenFromDashboard), [mine]);
  const uncounted = useMemo(() => mine.filter(({ asset }) => asset.hiddenFromDashboard), [mine]);
  const noRate = useMemo(() => missingRates(counted), [counted]);
  return { ...from, all, mine, counted, uncounted, names, person, rates, noRate, isSample };
}
export type Household = ReturnType<typeof useHousehold>;
