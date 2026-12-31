import React, { useState } from 'react';
import { ChevronDown, ChevronLeft } from 'lucide-react';
import { usePortfolio } from '../../store/PortfolioContext';
import { fetchDayRates } from '../../lib/api';
import { describeRoom, findDayRates, isTyped, withRates } from '../../lib/dividends';
import type { Dividend } from '../../lib/dividends';
import { centsOf } from '../../lib/dividendTotals';
import type { DividendLine } from '../../lib/dividendTotals';
import { percent } from '../../lib/money';
import { getPlatform } from '../../lib/platforms';
import type { DisplayCurrency } from '../../lib/portfolioMetrics';
import type { HoldingsUndo } from '../../lib/sources';
import { cn } from '../../lib/utils';
import { MainButton, messageOf, Notice, PlainButton } from '../sources/parts';
import { Amount, CARD, Change, Choice, LINK } from '../view/controls';
import { PageTop } from '../view/PageTop';
import type { PageChoices } from '../view/PageTop';
import { useHousehold } from '../view/useHousehold';
import { DividendForm } from './DividendForm';
import { DividendGuide } from './DividendGuide';
import { MonthBars, MONTHS } from './MonthBars';
import { useDividends } from './useDividends';
import { nameDay } from './useDividendReview';

const FEW = 6;
const HEADING = 'mb-2 text-[17px] font-title';
const paymentsOf = (size: number) => `${size} ${size === 1 ? 'payment' : 'payments'}`;

/** What the holdings paid: by month, by holding and by person, at the rate of the day it was paid. */
export function DividendsPage({ onBack, onOpenUpdate, ...choices }: PageChoices & { onBack: () => void; onOpenUpdate: () => void }) {
  const { currency } = choices;
  const { dividends = [], dividendRoom = Infinity, applyHoldingsUpdate, undoHoldingsUpdate } = usePortfolio();
  const household = useHousehold(currency, choices.person);
  const { mine, years, thisYear, hidden, assets, addUp, compare } = useDividends(household, currency);
  const [picked, setPicked] = useState('');
  const [isTable, setIsTable] = useState(false);
  const [isAdding, setIsAdding] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; undo?: HoldingsUndo } | null>(null);

  const year = years.includes(picked) ? picked : years.includes(thisYear) || years.length === 0 ? thisYear : years[0];
  const { total, tax, reinvested, months, holdings, people, count, leftOut } = addUp(year);
  const change = year === thisYear ? compare(year) : null;
  const room = describeRoom(dividendRoom, dividends);

  const run = async (work: () => Promise<{ text: string; undo?: HoldingsUndo }>) => {
    setIsBusy(true);
    try {
      setNote(await work());
    } catch (failure) {
      setNote({ text: messageOf(failure) });
    } finally {
      setIsBusy(false);
    }
  };
  const placeOfDividend = (dividend: Dividend) => {
    const platform = getPlatform(assets.get(dividend.holdingId ?? '')?.holdingPlatform ?? (isTyped(dividend) ? '' : dividend.id.split(':')[0]));
    return { platformId: platform.id, platformName: platform.id ? platform.name : '', owner: dividend.owner, method: 'hand' as const };
  };
  const remove = (dividend: Dividend) => void run(async () => ({
    text: `${dividend.name}, ${nameDay(dividend.day)}, is removed.${isTyped(dividend) ? '' : ' It comes back if you load its file again.'}`,
    undo: await applyHoldingsUpdate({ changes: [], dividends: { remove: [dividend.id] }, source: placeOfDividend(dividend), isSorting: true }),
  }));
  const findRates = () => void run(async () => {
    const rates = await findDayRates(leftOut, dividends, fetchDayRates);
    const found = withRates(leftOut, rates).filter((dividend) => dividend.rates);
    if (found.length === 0) return { text: 'There is no rate for these days yet. Try again later.' };
    await applyHoldingsUpdate({ changes: [], dividends: { replace: found }, source: placeOfDividend(found[0]), isSorting: true, summary: 'exchange rates of dividends added' });
    return { text: `${paymentsOf(found.length)} ${found.length === 1 ? 'is' : 'are'} counted now.` };
  });

  if (isAdding) return <DividendForm household={household} onBack={() => setIsAdding(false)} onSaved={(undo, text) => { setIsAdding(false); setNote({ text, undo }); }} />;

  const guides = (
    <section aria-labelledby="more-dividends">
      <h2 id="more-dividends" className={HEADING}>{mine.length === 0 ? 'Where they come from' : 'Add more'}</h2>
      <p className="mb-3 text-mute">Nexus reads dividends from two places. For the rest, add them by hand. Loading the same file twice adds nothing.</p>
      <div className="space-y-2.5">
        <DividendGuide platformId="ibkr" method="direct" title="Interactive Brokers" />
        <DividendGuide platformId="wealthsimple" method="file" title="Wealthsimple" />
      </div>
      <div className="mt-3 flex flex-wrap gap-3">
        <MainButton onClick={() => setIsAdding(true)}>Add one by hand</MainButton>
        <PlainButton onClick={onOpenUpdate}>Load a file in Update</PlainButton>
      </div>
      {room && <div className="mt-3"><Notice tone="warn">{room}</Notice></div>}
    </section>
  );

  return (
    <div>
      <button type="button" onClick={onBack} className="-ml-1 flex min-h-11 items-center gap-1 text-sm font-medium text-link hover:underline"><ChevronLeft aria-hidden className="h-4 w-4" />Home</button>
      <PageTop title="Dividends" household={household} choices={choices} />
      {note && (
        <div role="status" className="mb-4 flex flex-wrap items-center gap-x-4 rounded-control border border-line bg-card px-4 py-1">
          <span className="py-2">{note.text}</span>
          {note.undo && <button type="button" className={LINK} disabled={isBusy} onClick={() => void run(async () => { await undoHoldingsUpdate(note.undo!); return { text: 'Undone.' }; })}>Undo</button>}
        </div>
      )}
      {mine.length === 0 ? (
        <div className="max-w-2xl space-y-6">
          <p className="text-mute">{household.isSample ? 'The sample has no dividends.' : 'No dividends here yet.'}</p>
          {!household.isSample && guides}
        </div>
      ) : (
        <>
          <section aria-label={`Dividends in ${year}`} className="look-panel rounded-panel px-5 py-5 text-ink shadow-lifted sm:px-6 lg:grid lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:gap-x-10">
            <div>
              {years.length > 1 && <Choice className="mb-3" label="Year" options={years.slice(0, 4).map((value) => ({ value, label: value }))} value={year} onChange={setPicked} />}
              {years.length > 4 && <select aria-label="An older year" className="mb-3 ml-2 h-11 rounded-control border border-field bg-card px-2 text-[15px]" value={years.slice(4).includes(year) ? year : ''} onChange={(event) => setPicked(event.target.value)}><option value="">Older</option>{years.slice(4).map((value) => <option key={value}>{value}</option>)}</select>}
              <p className="text-[15px] text-mute">{year === thisYear ? 'This year so far' : `In ${year}`}</p>
              <p className="text-[38px] font-title leading-[1.15] tracking-[-0.025em] sm:text-[44px]">{count === 0 && leftOut.length > 0 ? 'Not known yet' : <Amount value={total} currency={currency} digits={2} />}</p>
              {change && <p className="mt-1"><Change value={change.value} currency={currency} className="font-semibold" />{change.rate !== null && ` (${percent(change.rate)})`} on last year, both up to {new Date(`${change.until}T12:00:00`).toLocaleDateString('en-CA', { month: 'long', day: 'numeric' })}</p>}
              {tax !== 0 && <p className="mt-1 text-[15px] text-mute">After <Amount value={tax} currency={currency} digits={2} /> tax withheld</p>}
              {reinvested !== 0 && <p className="mt-1 text-[15px] text-mute"><Amount value={reinvested} currency={currency} digits={2} /> of it was reinvested</p>}
              {leftOut.length > 0 && (
                <div className="mt-3 rounded-control bg-warn-soft px-4 py-2.5 text-warn">
                  <p>{paymentsOf(leftOut.length)} {leftOut.length === 1 ? 'is' : 'are'} not counted: the exchange rate of {leftOut.length === 1 ? 'that day' : 'those days'} is missing.</p>
                  <button type="button" className="min-h-11 font-semibold underline" disabled={isBusy} onClick={findRates}>{isBusy ? 'Looking…' : 'Look it up again'}</button>
                </div>
              )}
            </div>
            <div className="mt-5 lg:mt-0">
              {isTable ? (
                <table className="w-full text-[15px]">
                  <caption className="sr-only">Dividends by month in {year}</caption>
                  <thead className="text-left text-mute"><tr><th scope="col" className="py-1 font-medium">Month</th><th scope="col" className="py-1 text-right font-medium">After tax</th></tr></thead>
                  <tbody className="divide-y divide-line">{months.map((value, month) => <tr key={MONTHS[month]}><th scope="row" className="py-1.5 text-left font-normal">{MONTHS[month]}</th><td className="py-1.5 text-right"><Amount value={value} currency={currency} digits={2} /></td></tr>)}</tbody>
                  <tfoot><tr className="border-t border-line font-semibold"><th scope="row" className="py-1.5 text-left">Total</th><td className="py-1.5 text-right"><Amount value={total} currency={currency} digits={2} /></td></tr></tfoot>
                </table>
              ) : <MonthBars months={months} year={year} currency={currency} />}
              <button type="button" className={cn(LINK, 'mt-1 text-[15px]')} onClick={() => setIsTable(!isTable)}>{isTable ? 'Show as bars' : 'Show as a table'}</button>
            </div>
          </section>
          <div className="mt-7 grid grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-7 lg:grid-cols-[repeat(2,minmax(0,1fr))]">
            <div className="space-y-7">
              <Lines key={year} title="By holding" lines={holdings} total={total} currency={currency} onRemove={remove} isBusy={isBusy} assets={assets} personOf={(owner) => household.personFor(owner).name} />
              {leftOut.length > 0 && <Lines title="Not counted" lines={[{ label: 'Without an exchange rate', value: NaN, items: leftOut }]} total={0} currency={currency} onRemove={remove} isBusy={isBusy} assets={assets} personOf={(owner) => household.personFor(owner).name} />}
            </div>
            <div className="space-y-7">
              {people.length > 0 && <Lines title="By person" lines={people} total={total} currency={currency} />}
              {hidden > 0 && <p className="text-mute">{paymentsOf(hidden)} of holdings you left out of your net worth {hidden === 1 ? 'is' : 'are'} not counted here.</p>}
              {guides}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function Lines({ title, lines, total, currency, onRemove, isBusy, assets, personOf }: { key?: React.Key; title: string; lines: DividendLine[]; total: number; currency: DisplayCurrency; onRemove?: (dividend: Dividend) => void; isBusy?: boolean; assets?: Map<string, unknown>; personOf?: (owner: string) => string }) {
  const [isAll, setIsAll] = useState(false);
  const [open, setOpen] = useState('');
  const id = title.toLowerCase().replace(/ /g, '-');
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className={HEADING}>{title}</h2>
      <ul className={cn(CARD, 'divide-y divide-line overflow-hidden')}>
        {(isAll || lines.length <= FEW + 1 ? lines : lines.slice(0, FEW)).map((line) => {
          const isOpen = open === line.label;
          const isSold = assets && line.items.every(({ holdingId }) => !assets.has(holdingId ?? ''));
          const isShared = personOf && new Set(line.items.map(({ owner }) => personOf(owner))).size > 1;
          const body = (
            <>
              <span className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate">{line.label}{isSold && Number.isFinite(line.value) && <span className="text-sm text-mute"> not held now</span>}</span>
                <span className="flex shrink-0 items-center gap-1.5 font-semibold">{Number.isFinite(line.value) ? <Amount value={line.value} currency={currency} digits={2} /> : paymentsOf(line.items.length)}{onRemove && <ChevronDown aria-hidden className={cn('h-4 w-4 text-mute', isOpen && 'rotate-180')} />}</span>
              </span>
              {line.value > 0 && total > 0 && <span aria-hidden className="mt-2 block h-[7px] overflow-hidden rounded-full bg-track"><span className="block h-full rounded-full bg-bar" style={{ width: `${Math.max(Math.min(line.value / total, 1) * 100, 0.5)}%` }} /></span>}
            </>
          );
          return (
            <li key={line.label}>
              {onRemove ? <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? '' : line.label)} className="block min-h-11 w-full px-4 py-3 text-left hover:bg-page">{body}</button> : <div className="px-4 py-3">{body}</div>}
              {isOpen && onRemove && <ul className="divide-y divide-line border-t border-line bg-page">{line.items.map((dividend) => <Payment key={dividend.id} dividend={dividend} currency={currency} showsName={!Number.isFinite(line.value)} person={isShared ? personOf(dividend.owner) : ''} onRemove={() => onRemove(dividend)} isBusy={isBusy} />)}</ul>}
            </li>
          );
        })}
      </ul>
      {lines.length > FEW + 1 && <button type="button" className={LINK} onClick={() => setIsAll(!isAll)}>{isAll ? 'Show fewer' : `Show all ${lines.length}`}</button>}
    </section>
  );
}

function Payment({ dividend, currency, showsName, person, onRemove, isBusy }: { key?: React.Key; dividend: Dividend; currency: DisplayCurrency; showsName: boolean; person: string; onRemove: () => void; isBusy?: boolean }) {
  const cents = centsOf(dividend, currency);
  const isOther = dividend.currency !== currency;
  const facts = [person, dividend.amount === 0 ? 'Tax only' : dividend.amount < 0 && 'Taken back', dividend.reinvested && 'Reinvested', isTyped(dividend) && 'Entered by hand'].filter(Boolean).join(', ');
  return (
    <li className="flex items-center justify-between gap-3 px-4 py-2.5 text-[15px]">
      <div className="min-w-0">
        <p>{showsName && `${dividend.name}, `}{nameDay(dividend.day)}</p>
        {facts && <p className="text-sm text-mute">{facts}</p>}
        {dividend.tax ? <p className="text-sm text-mute">Tax withheld <Amount value={dividend.tax} currency={dividend.currency} digits={2} /></p> : null}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <div className="text-right">
          <p>{cents && <Amount value={cents.net / 100} currency={currency} digits={2} />}</p>
          {(isOther || !cents) && <p className={cn(cents && 'text-sm text-mute')}><Amount value={Math.round((dividend.amount - (dividend.tax ?? 0)) * 100) / 100} currency={dividend.currency} digits={2} /></p>}
        </div>
        <button type="button" className="min-h-11 min-w-11 px-2 text-sm font-medium text-link hover:underline" disabled={isBusy} onClick={onRemove} aria-label={`Remove ${dividend.name}, ${nameDay(dividend.day)}${person && `, ${person}`}`}>Remove</button>
      </div>
    </li>
  );
}
