import React from 'react';
import { ChevronRight } from 'lucide-react';
import type { DisplayCurrency } from '../../lib/portfolioMetrics';
import { Change } from '../view/controls';
import type { Household } from '../view/useHousehold';
import { useChange } from './useChange';

/** One quiet line on Home. Nothing until there is a day to compare with. */
export function ChangeLine({ household, currency, onOpen }: { household: Household; currency: DisplayCurrency; onOpen: () => void }) {
  const { isReady, addUp } = useChange(household, currency);
  if (!isReady || household.noRate.length > 0) return null;
  return (
    <button type="button" onClick={onOpen} className="flex min-h-11 w-full items-center gap-1 px-1 text-left text-mute hover:text-ink">
      <span><Change value={addUp('month').change} currency={currency} className="font-semibold" /> this month: money or growth?</span>
      <ChevronRight aria-hidden className="h-4 w-4 shrink-0" />
    </button>
  );
}
