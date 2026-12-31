import React from 'react';
import { Eye, EyeOff } from 'lucide-react';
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

export function PageTop({ title, household, choices, isCanadian }: { title: string; household: Household; choices: PageChoices; /** Always in Canadian dollars. */ isCanadian?: boolean }) {
  const { portfolios, activePortfolioId, setActivePortfolioId } = usePortfolio();
  const { disableSampleMode } = useSampleMode();
  const isHidden = useHiddenAmounts();
  const hideLabel = isHidden ? 'Show amounts' : 'Hide amounts';
  return (
    <>
      <div className="flex min-h-12 items-center justify-between gap-3">
        <h1 className="text-2xl font-title tracking-tight">{title}</h1>
        <button type="button" aria-label={hideLabel} className={`${LINK} -mr-2 flex min-w-11 shrink-0 items-center justify-center gap-2 px-2 text-[15px]`} onClick={() => hideAmounts(!isHidden)}>
          {isHidden ? <Eye aria-hidden className="h-[22px] w-[22px]" /> : <EyeOff aria-hidden className="h-[22px] w-[22px]" />}<span className="hidden sm:inline">{hideLabel}</span>
        </button>
      </div>
      {portfolios.length > 1 && (
        <select aria-label="Portfolio" className="-ml-1 -mt-1 h-11 max-w-full rounded-part bg-transparent text-[15px] font-medium text-mute" value={activePortfolioId ?? ''} onChange={(event) => setActivePortfolioId(event.target.value)}>
          {/* Only two with the same name need the address to tell them apart. */}
          {portfolios.map(({ id, name, ownerEmail }) => <option key={id} value={id}>{name}{ownerEmail && portfolios.filter((other) => other.name === name).length > 1 ? `, ${ownerEmail}` : ''}</option>)}
        </select>
      )}
      <div className="mb-4 mt-1"><PersonAndCurrency people={household.names} person={household.person} onPerson={choices.onPerson} currency={choices.currency} onCurrency={isCanadian ? undefined : choices.onCurrency} /></div>
      {household.isSample && (
        <p role="status" className="mb-4 flex flex-wrap items-center gap-x-4 rounded-control border border-line bg-card px-4 py-1">
          <span>This is a sample with made-up holdings.</span>
          <button type="button" className={LINK} onClick={disableSampleMode}>Close the sample</button>
        </p>
      )}
      {!isCanadian && household.noRate.length > 0 && <p role="status" className="mb-3 text-warn">No exchange rate for {household.noRate.join(' or ')} right now, so totals that need it are not known.</p>}
    </>
  );
}
