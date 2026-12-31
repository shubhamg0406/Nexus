import React, { useMemo, useState } from 'react';
import { usePortfolio } from '../../store/PortfolioContext';
import { compareResults, nameDate, workOut } from '../../lib/averageCost';
import type { Input, YearTotal } from '../../lib/averageCost';
import { HIDDEN_DIGITS, useHiddenAmounts } from '../../lib/hideAmounts';
import { AVERAGE_COST_ID } from '../../lib/sources';
import type { HoldingsUndo } from '../../lib/sources';
import { hasTradeChange } from '../../lib/trades';
import type { TradeChange } from '../../lib/trades';
import { MainButton, messageOf, Notice, Panel, PlainButton, Step } from '../sources/parts';
import { Amount } from '../view/controls';
import { inputAfter, useBankRates, useTaxInput } from './useAverageCost';
import type { RateState } from './useAverageCost';

const FEW = 5;

/** A sentence with amounts and units in it. They are hidden with every other amount. */
export function Words({ children }: { children: string }) {
  const isHidden = useHiddenAmounts();
  return <>{isHidden ? children.replace(/((?:US)?\$|₹)\s?[\d,.]*\d/g, `$1${HIDDEN_DIGITS}`).replace(/[\d,.]*\d( (?:units|new unit))/g, `${HIDDEN_DIGITS}$1`).replace(/(shows|for each) [\d,.]*\d/g, `$1 ${HIDDEN_DIGITS}`) : children}</>;
}

export const Cents = ({ value }: { value: number }) => <Amount value={value / 100} currency="CAD" digits={2} />;
const describeTotal = (total: YearTotal) => (total.count === 0 ? 'nothing sold' : total.workedOut === 0 ? 'not known' : <><Cents value={total.gain} />{total.state === 'open' ? ` (${total.workedOut} of ${total.count} worked out)` : total.state === 'check' && ' (to check)'}</>);
const Arrow = () => <> <span aria-hidden>→</span><span className="sr-only">to</span> </>;

/** Which years and averages a change touches, and by how much. */
export function TaxChanges({ before, after }: { before: Input; after: Input }) {
  const [isAll, setIsAll] = useState(false);
  const { years, averages } = useMemo(() => compareResults(workOut(before), workOut(after)), [before, after]);
  if (years.length === 0 && averages.length === 0) return <p className="text-mute">No gain, loss or average cost changes.</p>;
  const limit = isAll ? Infinity : FEW;
  const hasMore = averages.length > FEW || years.some(({ sales }) => sales.length > FEW);
  return (
    <div className="space-y-4">
      {years.length > 0 && (
        <Panel title="Gain or loss, by year">
          {years.map(({ person, year, before: old, after: now, sales }) => (
            <div key={`${person}${year}`} className="px-4 py-3">
              <p className="flex flex-wrap justify-between gap-x-4 font-semibold"><span>{year}, {person}</span><span className="text-right">{old.count > 0 && <>{describeTotal(old)}<Arrow /></>}{describeTotal(now)}</span></p>
              {sales.slice(0, limit).map((sale) => (
                <p key={`${sale.name}${sale.day}`} className="flex flex-wrap justify-between gap-x-4 text-sm text-mute"><span>{sale.name}, {nameDate(sale.day)}</span><span className="text-right">{sale.before !== undefined && <>{sale.before === null ? 'not known' : <Cents value={sale.before} />}<Arrow /></>}{sale.after === undefined ? 'removed' : sale.after === null ? 'not known' : <Cents value={sale.after} />}</span></p>
              ))}
            </div>
          ))}
        </Panel>
      )}
      {averages.length > 0 && (
        <Panel title="Average cost of one unit">
          {averages.slice(0, limit).map(({ person, name, before: old, after: now }) => (
            <p key={`${person}${name}`} className="flex flex-wrap justify-between gap-x-4 px-4 py-2.5"><span>{name}, {person}</span><span className="text-right font-semibold">{old === null ? 'not known' : <Amount value={old} currency="CAD" digits={2} />}<Arrow />{now === null ? 'not known' : <Amount value={now} currency="CAD" digits={2} />}</span></p>
          ))}
        </Panel>
      )}
      {years.some(({ after: now }) => now.state === 'open') && <p className="text-sm text-mute">Holdings, “Average cost for tax” says what is missing.</p>}
      {hasMore && !isAll && <PlainButton onClick={() => setIsAll(true)}>Show every change</PlainButton>}
    </div>
  );
}

export function RateNote({ state }: { state: RateState }) {
  if (state === 'looking') return <Notice role="status">Looking up the Bank of Canada’s exchange rates…</Notice>;
  if (state === 'missing') return <Notice tone="warn">Some days have no exchange rate yet. You can save anyway; the average stays “Not complete” until they are there.</Notice>;
  return null;
}

/** One change of the average cost: what it does to every year, and then Save. An opening balance, an answer and a trade by hand all end here. */
export function ReviewTax({ title, detail, change: asked, owner, onBack, onSaved, children }: { title: string; detail?: string; change: TradeChange; owner: string; onBack: () => void; onSaved: (undo: HoldingsUndo) => void; children?: React.ReactNode }) {
  const { applyHoldingsUpdate } = usePortfolio();
  const input = useTaxInput();
  const { change, state } = useBankRates(asked);
  const after = useMemo(() => inputAfter(input, change!), [input, change]);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setIsSaving(true);
    setError('');
    try {
      onSaved(await applyHoldingsUpdate({ changes: [], trades: change, source: { platformId: AVERAGE_COST_ID, platformName: '', owner, method: 'hand' }, isSorting: true }));
    } catch (failure) {
      setError(messageOf(failure));
      setIsSaving(false);
    }
  };
  return (
    <Step back="Back" onBack={onBack} title={title} detail={detail && <Words>{detail}</Words>}>
      {children}
      <RateNote state={state} />
      {state !== 'looking' && <TaxChanges before={input} after={after} />}
      {error && <Notice tone="warn" role="alert">{error}</Notice>}
      <div className="flex flex-wrap items-center gap-3">
        <MainButton disabled={isSaving || state === 'looking' || !hasTradeChange(change)} onClick={() => void save()}>{isSaving ? 'Saving…' : 'Save'}</MainButton>
        <PlainButton disabled={isSaving} onClick={onBack}>Cancel</PlainButton>
        <span className="text-sm text-mute">You can undo this for up to 30 days.</span>
      </div>
    </Step>
  );
}

