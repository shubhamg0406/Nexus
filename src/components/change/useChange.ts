import { useMemo } from 'react';
import { usePortfolio } from '../../store/PortfolioContext';
import { addUpPeriod, upToNow } from '../../lib/changePeriods';
import type { Period } from '../../lib/changePeriods';
import type { DisplayCurrency } from '../../lib/portfolioMetrics';
import { EVERYONE } from '../view/controls';
import type { Household } from '../view/useHousehold';

/** Why the total of the chosen person changed. Home and the page both count it here. */
export function useChange({ all, rates, person, personFor, isSample }: Household, currency: DisplayCurrency) {
  const { changeBase, changeMonths, holdingsUpdates, primaryCurrency } = usePortfolio();
  const months = useMemo(() => (isSample ? null : upToNow({ changeBase, changeMonths, holdingsUpdates }, all.map(({ asset }) => asset), rates, primaryCurrency ?? 'CAD')), [isSample, changeBase, changeMonths, holdingsUpdates, all, rates, primaryCurrency]);
  // On its first day there is nothing to tell yet.
  const isReady = Boolean(months && months[0].since < months[months.length - 1].until);
  return { isReady, addUp: (period: Period) => addUpPeriod(months!, period, currency, (owner) => person === EVERYONE || (personFor(owner).name || 'Nobody named') === person) };
}
