import React from 'react';
import { hideAmounts, useHiddenAmounts } from '../../lib/hideAmounts';
import type { DisplayCurrency } from '../../lib/portfolioMetrics';
import { useSampleMode } from '../../lib/samplePortfolio';
import { usePortfolio } from '../../store/PortfolioContext';
import { LINK, PersonAndCurrency } from './controls';
import type { Household } from './useHousehold';

/** What Home and Holdings share. App keeps it, so both show the same. */
export interface PageChoices {
  person: string;
  onPerson: (person: string) => void;
  currency: DisplayCurrency;
  onCurrency: (currency: DisplayCurrency) => void;
}

export function PageTop({ title, household, choices }: { title: string; household: Household; choices: PageChoices }) {
  const { portfolios, activePortfolioId, setActivePortfolioId } = usePortfolio();
  const { disableSampleMode } = useSampleMode();
  const isHidden = useHiddenAmounts();
  return (
    <>
      <div className="flex min-h-12 items-center justify-between gap-3">
        <h1 className="text-2xl font-[660] tracking-tight">{title}</h1>
        <div className="flex min-w-0 items-center gap-4">
          {portfolios.length > 1 && (
            <select aria-label="Portfolio" className="h-11 min-w-0 shrink rounded-xl border border-line bg-card px-3 text-[15px] font-medium" value={activePortfolioId ?? ''} onChange={(event) => setActivePortfolioId(event.target.value)}>
              {portfolios.map(({ id, name, isPersonal, ownerEmail }) => <option key={id} value={id}>{name}{isPersonal || !ownerEmail ? '' : `, ${ownerEmail}`}</option>)}
            </select>
          )}
          <button type="button" className={`${LINK} shrink-0 text-[15px]`} onClick={() => hideAmounts(!isHidden)}>{isHidden ? 'Show amounts' : 'Hide amounts'}</button>
        </div>
      </div>
      <div className="mb-5 mt-1"><PersonAndCurrency people={household.names} person={household.person} onPerson={choices.onPerson} currency={choices.currency} onCurrency={choices.onCurrency} /></div>
      {household.isSample && (
        <p role="status" className="mb-4 flex flex-wrap items-center gap-x-4 rounded-xl border border-line bg-card px-4 py-1">
          <span>This is a sample with made-up holdings.</span>
          <button type="button" className={LINK} onClick={disableSampleMode}>Close the sample</button>
        </p>
      )}
      {household.noRate.length > 0 && <p role="status" className="mb-3 text-warn">No exchange rate for {household.noRate.join(' or ')} right now, so totals that need it are not known.</p>}
    </>
  );
}
