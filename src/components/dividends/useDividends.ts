import { useMemo } from 'react';
import { usePortfolio } from '../../store/PortfolioContext';
import { dayOf } from '../../lib/dailyTotals';
import type { Dividend, DividendPeriod } from '../../lib/dividends';
import { addUpYear, compareYears, listYears } from '../../lib/dividendTotals';
import type { DisplayCurrency } from '../../lib/portfolioMetrics';
import { EVERYONE } from '../view/controls';
import type { Household } from '../view/useHousehold';

const NONE: Dividend[] = [];
const NO_PERIODS: DividendPeriod[] = [];

/** The dividends of the chosen person. Home and the page both count them here. */
export function useDividends({ person, personFor, all }: Household, currency: DisplayCurrency) {
  const { dividends = NONE, dividendPeriods = NO_PERIODS, primaryCurrency } = usePortfolio();
  const today = dayOf(Date.now(), primaryCurrency ?? 'CAD');
  const assets = useMemo(() => new Map(all.map(({ asset }) => [asset.id, asset])), [all]);
  const theirs = useMemo(() => dividends.filter(({ owner }) => person === EVERYONE || personFor(owner).name === person), [dividends, person, personFor]);
  // A holding that is left out of the net worth is left out here too.
  const mine = theirs.filter(({ holdingId }) => !assets.get(holdingId ?? '')?.hiddenFromDashboard);
  const nameOf = ({ holdingId, name }: Dividend) => assets.get(holdingId ?? '')?.name ?? name;
  return {
    mine, today, thisYear: today.slice(0, 4), years: listYears(mine), hidden: theirs.length - mine.length, assets, nameOf,
    addUp: (year: string) => addUpYear(mine, year, currency, nameOf, (owner) => personFor(owner).name),
    compare: (year: string) => compareYears(mine, dividendPeriods, year, currency),
  };
}
