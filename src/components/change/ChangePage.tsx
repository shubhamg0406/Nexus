import React, { useState } from 'react';
import { ChevronLeft } from 'lucide-react';
import type { Unknown } from '../../lib/changeParts';
import type { Period, PeriodParts } from '../../lib/changePeriods';
import { centsOf } from '../../lib/dividendTotals';
import { addUp as addUpHoldings } from '../../lib/figures';
import { useHiddenAmounts } from '../../lib/hideAmounts';
import type { DisplayCurrency } from '../../lib/portfolioMetrics';
import { useDividends } from '../dividends/useDividends';
import { Amount, CARD, Change, Choice } from '../view/controls';
import { PageTop } from '../view/PageTop';
import type { PageChoices } from '../view/PageTop';
import { useHousehold } from '../view/useHousehold';
import { SinceYouBought } from './SinceYouBought';
import { useChange } from './useChange';

const PERIODS: Array<{ value: Period; label: string; spoken?: string }> = [{ value: 'month', label: 'This month' }, { value: 'year', label: 'This year' }, { value: 'twelve', label: '12 months' }, { value: 'all', label: 'All', spoken: 'Since the start' }];
const REASONS: Record<Unknown, string> = {
  edited: 'Units, balances or holdings you changed yourself',
  unanswered: 'Updates without an answer to “Did new money go in?”',
  inside: 'Paid from money that is not in Nexus',
  linked: 'Changes that came in through a connection',
  noPrice: 'Holdings that had no price',
  left: 'Deleted holdings, and what else changed until the next day was saved',
};
const nameDay = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString('en-CA', { month: 'long', day: 'numeric', year: 'numeric' });

/** Why the total changed, in parts that add up, and what today's total is made of. */
export function ChangePage({ onBack, back = 'Home', isAtBought, ...choices }: PageChoices & { onBack: () => void; back?: string; /** Opens at the second part. */ isAtBought?: boolean }) {
  const { currency } = choices;
  const household = useHousehold(currency, choices.person);
  const { isReady, addUp } = useChange(household, currency);
  const [period, setPeriod] = useState<Period>('month');
  const hasRates = household.noRate.length === 0 && Boolean(household.rates);
  return (
    <div>
      <button type="button" onClick={onBack} className="-ml-1 flex min-h-11 items-center gap-1 text-sm font-medium text-link hover:underline"><ChevronLeft aria-hidden className="h-4 w-4" />{back}</button>
      <PageTop title="New money or growth" household={household} choices={choices} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-8 lg:grid-cols-[repeat(2,minmax(0,1fr))]">
        <section aria-label="Why your total changed">
          {isReady && hasRates ? (
            <>
              <Choice className="mb-4" label="Period" options={PERIODS} value={period} onChange={setPeriod} />
              <Parts parts={addUp(period)} net={addUpHoldings(household.counted).net} currency={currency} household={household} />
            </>
          ) : !household.isSample && hasRates && <p className="max-w-xl text-mute">This starts with the next day you open Nexus. From then on it shows how much of a change was new money and how much was growth. It cannot be worked out for earlier days.</p>}
        </section>
        <SinceYouBought household={household} currency={currency} isOpenedHere={isAtBought} />
      </div>
    </div>
  );
}

function Parts({ parts, net, currency, household }: { parts: PeriodParts; net: number; currency: DisplayCurrency; household: ReturnType<typeof useHousehold> }) {
  const { since, change, money, growth, exchange, paid, unknown, start } = parts;
  const { mine, today } = useDividends(household, currency);
  const payments = mine.filter(({ day, reinvested }) => !reinvested && day > since && day <= today).map((dividend) => centsOf(dividend, currency));
  const outside = payments.reduce((sum, each) => sum + (each?.net ?? 0), 0) / 100 - paid;
  const notKnown = unknown.reduce((sum, { value }) => sum + value, 0);
  const row = 'flex justify-between gap-4 px-4 py-3';
  return (
    <>
      <p className="text-[28px] font-title leading-tight tracking-tight"><Change value={change} currency={currency} digits={2} /></p>
      <p className="mb-3 mt-0.5 text-mute">
        {start === 'early' ? `Since you last opened Nexus before this period, on ${nameDay(since)}.` : start === 'late' ? `Only since ${nameDay(since)}. Nexus does not know this for earlier days.` : `Since ${nameDay(since)}.`}
      </p>
      <dl className={`${CARD} divide-y divide-line`}>
        <div className={row}><dt>Total then</dt><dd><Amount value={net - change} currency={currency} digits={2} /></dd></div>
        <div className={row}><dt><span className="font-semibold">{money < 0 ? 'Money taken out' : 'Money added'}</span><Detail>Where you answered that new money went in</Detail></dt><dd className="shrink-0 font-semibold"><Moved value={money} currency={currency} /></dd></div>
        <div className={row}><dt><span className="font-semibold">Growth</span><Detail>Prices, up or down</Detail></dt><dd className="shrink-0 font-semibold"><Change value={growth} currency={currency} digits={2} /></dd></div>
        {paid !== 0 && <div className={row}><dt><span className="font-semibold">Dividends</span><Detail>Kept as cash in Nexus</Detail></dt><dd className="shrink-0 font-semibold"><Change value={paid} currency={currency} digits={2} /></dd></div>}
        {exchange !== 0 && <div className={row}><dt className="font-semibold">Exchange rates</dt><dd className="shrink-0 font-semibold"><Change value={exchange} currency={currency} digits={2} /></dd></div>}
        {unknown.length > 0 && (
          <div className="px-4 py-3">
            <div className="flex justify-between gap-4"><dt><span className="font-semibold">Not known</span><Detail>New money or growth, Nexus cannot tell</Detail></dt><dd className="shrink-0 font-semibold"><Moved value={notKnown} currency={currency} /></dd></div>
            <ul className="mt-2 space-y-1.5 border-l-2 border-line pl-3 text-[15px] text-mute">
              {unknown.map(({ reason, value }) => <li key={reason} className="flex justify-between gap-4"><span>{REASONS[reason]}</span><span className="shrink-0"><Moved value={value} currency={currency} /></span></li>)}
            </ul>
          </div>
        )}
        <div className={`${row} font-semibold`}><dt>Total now</dt><dd><Amount value={net} currency={currency} digits={2} /></dd></div>
      </dl>
      {outside >= 0.005 && <p className="mt-3 text-mute">Also paid out to you: <Amount value={outside} currency={currency} digits={2} /> in dividends. It is not in the change, because Nexus did not see that cash arrive.</p>}
      {payments.some((each) => !each) && <p className="mt-1 text-mute">Some dividends are left out, because the exchange rate of their day is missing.</p>}
    </>
  );
}

const Detail = ({ children }: { children: React.ReactNode }) => <span className="block text-[15px] text-mute">{children}</span>;

/** With a sign, but neither good nor bad. */
function Moved({ value, currency }: { value: number; currency: DisplayCurrency }) {
  const isHidden = useHiddenAmounts();
  return <>{value > 0 && !isHidden && '+'}<Amount value={value} currency={currency} digits={2} /></>;
}
