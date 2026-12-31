import { useMemo } from 'react';
import { usePortfolio } from '../../store/PortfolioContext';
import { findNumbers, sortNumbers } from '../../lib/numberChecks';
import type { Household } from '../view/useHousehold';

/** The numbers of the chosen person that are probably wrong. The sample has none. */
export function useNumberChecks({ counted, rates, isSample }: Household) {
  const { restorePoints, rightNumbers } = usePortfolio();
  const found = useMemo(() => (isSample ? [] : findNumbers(counted, { rates, points: restorePoints })), [counted, rates, restorePoints, isSample]);
  return useMemo(() => sortNumbers(found, rightNumbers), [found, rightNumbers]);
}
