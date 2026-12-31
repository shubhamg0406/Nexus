import React from 'react';
import { ChevronRight } from 'lucide-react';
import { percent } from '../../lib/money';
import type { DisplayCurrency } from '../../lib/portfolioMetrics';
import { Amount, Change } from '../view/controls';
import type { Household } from '../view/useHousehold';
import { useDividends } from './useDividends';

/** One quiet line on Home. Nothing at all until there is a dividend. */
export function DividendLine({ household, currency, onOpen }: { household: Household; currency: DisplayCurrency; onOpen: () => void }) {
  const { mine, years, thisYear, addUp, compare } = useDividends(household, currency);
  if (mine.length === 0) return null;
  // Early in January there is nothing yet, so the last year with dividends is shown.
  const year = years.includes(thisYear) ? thisYear : years[0];
  const { total, leftOut, count } = addUp(year);
  const change = year === thisYear ? compare(year) : null;
  return (
    <button type="button" onClick={onOpen} className="mt-2 flex min-h-11 w-full items-center gap-1 px-1 text-left text-mute hover:text-ink">
      <span>
        {year === thisYear ? 'Dividends this year' : `Dividends in ${year}`}: <span className="font-semibold text-ink">{count === 0 ? 'not known yet' : <Amount value={total} currency={currency} />}</span>
        {count > 0 && leftOut.length > 0 && `, without ${leftOut.length} that ${leftOut.length === 1 ? 'has' : 'have'} no exchange rate`}
        {change && <>, <Change value={change.value} currency={currency} />{change.rate !== null && ` (${percent(change.rate)})`} on the same days of last year</>}
      </span>
      <ChevronRight aria-hidden className="h-4 w-4 shrink-0" />
    </button>
  );
}
