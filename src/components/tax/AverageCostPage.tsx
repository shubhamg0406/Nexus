import React, { useState } from 'react';
import { ChevronDown, ChevronLeft } from 'lucide-react';
import { usePortfolio } from '../../store/PortfolioContext';
import { fetchBankRates } from '../../lib/api';
import { addUpYear, nameDate } from '../../lib/averageCost';
import type { Fix, Gain, Pool, Reason, State } from '../../lib/averageCost';
import { salesCsv, workingCsv } from '../../lib/averageCostCsv';
import { downloadCsv } from '../../lib/holdingsCsv';
import { AVERAGE_COST_ID } from '../../lib/sources';
import type { HoldingsUndo } from '../../lib/sources';
import { describeTradeRoom, findBankRates, needsRate } from '../../lib/trades';
import type { Trade } from '../../lib/trades';
import { cn } from '../../lib/utils';
import { DividendGuide } from '../dividends/DividendGuide';
import { Units } from '../holdings/HoldingPanel';
import { MainButton, messageOf, Notice, PlainButton } from '../sources/parts';
import { Amount, CARD, Choice, EVERYONE, LINK } from '../view/controls';
import { PageTop } from '../view/PageTop';
import type { PageChoices } from '../view/PageTop';
import { useHousehold } from '../view/useHousehold';
import { FixForm } from './FixForm';
import type { Task } from './FixForm';
import { RULES } from './rules';
import { Cents, Words } from './TaxChanges';
import { TradeForm } from './TradeForm';
import { useAverageCost } from './useAverageCost';

const HEADING = 'mb-2 text-[17px] font-title';
const FEW = 12;
const salesOf = (size: number) => `${size} ${size === 1 ? 'sale' : 'sales'}`;

/** Average cost in Canadian dollars of what is in non-registered accounts, and what each sale came to. Nothing here changes the cost elsewhere in Nexus. */
export function AverageCostPage({ onBack, onOpenUpdate, ...choices }: PageChoices & { onBack: () => void; onOpenUpdate: () => void }) {
  const { trades = [], tradeRoom = Infinity, applyHoldingsUpdate, undoHoldingsUpdate } = usePortfolio();
  const household = useHousehold('CAD', choices.person);
  const { input, result } = useAverageCost();
  const [picked, setPicked] = useState('');
  const [task, setTask] = useState<Task | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  const [open, setOpen] = useState('');
  const [isAll, setIsAll] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; undo?: HoldingsUndo } | null>(null);

  const isTheirs = ({ person }: { person: string }) => household.person === EVERYONE || person === household.person;
  const pools: Pool[] = household.isSample ? [] : result.pools.filter(isTheirs);
  const gains: Gain[] = household.isSample ? [] : result.gains.filter(isTheirs);
  const suggestions = household.isSample ? [] : result.suggestions.filter(isTheirs);
  const unnamed = household.isSample ? [] : result.unnamed.filter((asset) => isTheirs({ person: input.personOf(asset.owner) }));
  const thisYear = input.today.slice(0, 4);
  const years = [...new Set([thisYear, ...gains.map(({ year }) => year)])].sort().reverse();
  // Early in January there is nothing yet, so the last year with sales is shown.
  const year = years.includes(picked) ? picked : gains.some((gain) => gain.year === thisYear) ? thisYear : years[1] ?? thisYear;
  const sold = gains.filter((gain) => gain.year === year);
  const sellers = [...new Set<string>(sold.map(({ person }) => person))].sort();
  const room = describeTradeRoom(tradeRoom, trades);
  const people = [...new Map<string, { name: string; label: string }>(household.all.map(({ asset, person }) => [person, { name: person, label: household.personFor(asset.owner).label }] as const)).values()].sort((left, right) => left.name.localeCompare(right.name));
  const suffix = household.person === EVERYONE ? '' : `-${household.person.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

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
  const findRates = () => void run(async () => {
    const missing = trades.filter(needsRate);
    const found = (await findBankRates(missing, fetchBankRates)).filter(({ rate }) => rate);
    if (found.length === 0) return { text: 'The Bank of Canada has no rate for these days yet. Try again later.' };
    const undo = await applyHoldingsUpdate({ changes: [], trades: { replace: found }, source: { platformId: AVERAGE_COST_ID, platformName: '', owner: found[0].owner, method: 'hand' }, isSorting: true, summary: 'exchange rates for the average cost added' });
    return { text: `${found.length} exchange ${found.length === 1 ? 'rate is' : 'rates are'} added.`, undo };
  });
  const start = (next: Task) => { setTask(next); setNote(null); window.scrollTo(0, 0); };
  const settle = (fix: Fix, pool: Pool, gain?: Gain) => {
    if (fix.do === 'file') onOpenUpdate();
    else if (fix.do === 'holding') onBack();
    else if (fix.do === 'rates') findRates();
    else if (fix.do === 'opening' || fix.do === 'capital') start({ do: fix.do, pool });
    else if (fix.do === 'answer') start({ do: 'answer', trade: fix.trade, gain: gain ?? pool.gains.find(({ trade }) => trade.id === fix.trade.id) });
    else if (fix.do !== 'wait') start(fix);
  };
  const saved = (undo: HoldingsUndo, text: string) => { setTask(null); setIsAdding(false); setNote({ text, undo }); window.scrollTo(0, 0); };

  if (task) return <FixForm task={task} input={input} onBack={() => setTask(null)} onSaved={saved} />;
  if (isAdding) return <TradeForm input={input} pools={pools} people={people} onBack={() => setIsAdding(false)} onSaved={saved} />;

  const poolOf = (gain: Gain) => pools.find((pool) => pool.gains.includes(gain))!;
  const isShared = household.names.length > 1 && household.person === EVERYONE;
  const shownPools = isAll ? pools : pools.slice(0, FEW);

  return (
    <div>
      <button type="button" onClick={onBack} className="-ml-1 flex min-h-11 items-center gap-1 text-sm font-medium text-link hover:underline"><ChevronLeft aria-hidden className="h-4 w-4" />Holdings</button>
      <PageTop title="Average cost for tax" household={household} choices={choices} isCanadian />
      {note && (
        <div role="status" className="mb-4 flex flex-wrap items-center gap-x-4 rounded-control border border-line bg-card px-4 py-1">
          <span className="py-2">{note.text}</span>
          {note.undo && <button type="button" className={LINK} disabled={isBusy} onClick={() => void run(async () => { await undoHoldingsUpdate(note.undo!); return { text: 'Undone.' }; })}>Undo</button>}
        </div>
      )}
      <p className="mb-4 max-w-3xl text-mute">Non-registered accounts in Canada, in Canadian dollars. A calculation aid, not tax advice. Check it against your slips.</p>

      {pools.length === 0 ? <p className="mb-6">{household.isSample ? 'The sample has no purchases or sales.' : 'No stock or fund in a non-registered account yet.'}</p> : (
        <>
          <section aria-label={`Gain or loss in ${year}`} className="look-panel rounded-panel px-5 py-5 text-ink shadow-lifted sm:px-6">
            {years.length > 1 && <Choice className="mb-3" label="Year" options={years.slice(0, 4).map((value) => ({ value, label: value }))} value={year} onChange={setPicked} />}
            {years.length > 4 && <select aria-label="An older year" className="mb-3 ml-2 h-11 rounded-control border border-field bg-card px-2 text-[15px]" value={years.slice(4).includes(year) ? year : ''} onChange={(event) => setPicked(event.target.value)}><option value="">Older</option>{years.slice(4).map((value) => <option key={value}>{value}</option>)}</select>}
            {sellers.length === 0 ? <p className="text-[22px] font-title">Nothing sold in {year}</p> : (
              <div className="grid gap-x-10 gap-y-5 sm:grid-cols-[repeat(auto-fit,minmax(16rem,1fr))]">
                {sellers.map((person) => <YearSum key={person} person={isShared || sellers.length > 1 ? person : ''} year={year} isThisYear={year === thisYear} gains={sold.filter((gain) => gain.person === person)} />)}
              </div>
            )}
          </section>

          <div className="mt-7 grid grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-7 lg:grid-cols-[repeat(2,minmax(0,1fr))]">
            <div className="space-y-7">
              {sold.length > 0 && (
                <section aria-labelledby="sales">
                  <h2 id="sales" className={HEADING}>Sales in {year}</h2>
                  <ul className={cn(CARD, 'divide-y divide-line overflow-hidden')}>
                    {sold.map((gain) => <Sale key={gain.key} gain={gain} showsPerson={isShared} isOpen={open === gain.key} onOpen={() => setOpen(open === gain.key ? '' : gain.key)} isBusy={isBusy} onFix={(fix) => settle(fix, poolOf(gain), gain)} onAnswer={() => start({ do: 'answer', trade: gain.trade, gain })} />)}
                  </ul>
                </section>
              )}
              <section aria-labelledby="averages">
                <h2 id="averages" className={HEADING}>Average cost</h2>
                <ul className={cn(CARD, 'divide-y divide-line overflow-hidden')}>
                  {shownPools.map((pool) => (
                    <Security key={pool.key} pool={pool} showsPerson={isShared} isOpen={open === pool.key} onOpen={() => setOpen(open === pool.key ? '' : pool.key)} isBusy={isBusy} onFix={(fix) => settle(fix, pool)} onOpening={() => start({ do: 'opening', pool })} onRemove={(trade) => start({ do: 'remove', trade })} />
                  ))}
                </ul>
                {pools.length > FEW && <button type="button" className={LINK} onClick={() => setIsAll(!isAll)}>{isAll ? 'Show fewer' : `Show all ${pools.length}`}</button>}
              </section>
            </div>
            <div className="space-y-7">
              {(suggestions.length > 0 || unnamed.length > 0) && (
                <section aria-labelledby="questions">
                  <h2 id="questions" className={HEADING}>Questions</h2>
                  <ul className={cn(CARD, 'divide-y divide-line')}>
                    {suggestions.map((suggestion) => (
                      <li key={`${suggestion.person}${suggestion.from}`} className="px-4 py-3">
                        <p>Are {suggestion.from} and {suggestion.to} the same security{isShared && `, ${suggestion.person}`}? Until you say so, each has its own average.</p>
                        <button type="button" className={LINK} onClick={() => start({ do: 'join', suggestion })}>Yes, count them as one</button>
                      </li>
                    ))}
                    {unnamed.length > 0 && <li className="px-4 py-3"><p>{unnamed.length === 1 ? `${unnamed[0].name} does` : `${unnamed.length} holdings do`} not say which kind of account {unnamed.length === 1 ? 'it is' : 'they are'} in, so {unnamed.length === 1 ? 'it is' : 'they are'} not here{unnamed.length > 1 && `: ${unnamed.slice(0, 5).map(({ name }) => name).join(', ')}${unnamed.length > 5 ? ' and more' : ''}`}.</p><button type="button" className={LINK} onClick={onBack}>Open Holdings to add it</button></li>}
                  </ul>
                </section>
              )}
              {!household.isSample && (
                <section aria-labelledby="add-trades">
                  <h2 id="add-trades" className={HEADING}>Add purchases and sales</h2>
                  <p className="mb-3 text-mute">Nexus reads them from the same files as dividends. Loading a file twice adds nothing, and a file of an older year leaves your holdings as they are.</p>
                  <div className="space-y-2.5">
                    <DividendGuide platformId="ibkr" method="direct" title="Interactive Brokers" />
                    <DividendGuide platformId="wealthsimple" method="file" title="Wealthsimple" />
                  </div>
                  <div className="mt-3 flex flex-wrap gap-3">
                    <MainButton onClick={onOpenUpdate}>Load a file in Update</MainButton>
                    <PlainButton onClick={() => { setIsAdding(true); window.scrollTo(0, 0); }}>Add one by hand</PlainButton>
                  </div>
                  {room && <div className="mt-3"><Notice tone="warn">{room}</Notice></div>}
                </section>
              )}
              <section aria-labelledby="save-csv">
                <h2 id="save-csv" className={HEADING}>Save as a file</h2>
                <div className="flex flex-wrap gap-3">
                  <PlainButton disabled={sold.length === 0} onClick={() => downloadCsv(salesCsv(sold), `average-cost-sales-${year}${suffix}.csv`)}>Sales of {year} (CSV)</PlainButton>
                  <PlainButton disabled={trades.length === 0 && !pools.some(({ steps }) => steps.length)} onClick={() => downloadCsv(workingCsv(pools), `average-cost-working${suffix}.csv`)}>The working (CSV)</PlainButton>
                </div>
              </section>
              <Limits />
            </div>
          </div>
        </>
      )}
      {pools.length === 0 && !household.isSample && <div className="max-w-2xl space-y-6"><p className="text-mute">Set the account of a holding to “Non-registered”, or load a file with purchases.</p><div className="flex flex-wrap gap-3"><MainButton onClick={onOpenUpdate}>Load a file in Update</MainButton><PlainButton onClick={() => setIsAdding(true)}>Add one by hand</PlainButton></div><Limits /></div>}
    </div>
  );
}

/** Called a total only when every sale is worked out. */
function YearSum({ person, year, isThisYear, gains }: { key?: React.Key; person: string; year: string; isThisYear: boolean; gains: Gain[] }) {
  const total = addUpYear(gains);
  const missing = gains.filter(({ state }) => state === 'open');
  const waiting = gains.filter(({ state }) => state === 'check').length;
  return (
    <div>
      <p className="text-[15px] text-mute">{person && `${person}, `}{total.state === 'open' ? `${total.workedOut} of ${salesOf(total.count)} worked out` : `gain or loss in ${year}${isThisYear ? ' so far' : ''}`}</p>
      {total.workedOut > 0 ? <p className={cn('font-title leading-[1.15] tracking-[-0.025em]', total.state === 'open' ? 'text-[24px]' : 'text-[34px]')}><Cents value={total.gain} />{total.state === 'open' && <span className="text-[15px] font-normal tracking-normal text-mute"> from {total.workedOut === 1 ? 'that one' : 'those'}, not a total</span>}</p> : <p className="text-[24px] font-title">Not known yet</p>}
      {total.workedOut > 0 && <p className="mt-1 text-[15px] text-mute">Sold for <Cents value={total.proceeds} />, cost <Cents value={total.cost} />{total.fees !== 0 && <>, fees <Cents value={total.fees} /></>}{total.denied !== 0 && <>, loss not allowed <Cents value={total.denied} /></>}</p>}
      {missing.length > 0 && <p className="mt-1 text-[15px] text-warn">Not complete: {[...new Set(missing.map(({ name }) => name))].join(', ')}</p>}
      {waiting > 0 && <p className="mt-1 text-[15px] text-warn">{salesOf(waiting)} to check</p>}
    </div>
  );
}

const Mark = ({ state }: { state: State }) => (state === 'done' ? null : <span className="block text-sm font-semibold text-warn">{state === 'open' ? 'Not complete' : 'To check'}</span>);

const ACTIONS: Partial<Record<Fix['do'], string>> = {
  file: 'Load a file', opening: 'Enter an opening balance', rates: 'Look up the rate again', rate: 'Enter the rate', account: 'Say which kind of account', answer: 'Answer', day: 'Enter the settlement date', check: 'I checked it',
  capital: 'Enter it, or say there was none', 'nothing-then': 'Nothing was traded then', holding: 'Open Holdings',
};

/** Each reason with the one thing that settles it. The years of a slip are one reason. */
function Reasons({ reasons, isBusy, onFix }: { reasons: Reason[]; isBusy: boolean; onFix: (fix: Fix) => void }) {
  const capital = reasons.flatMap(({ fix }) => (fix.do === 'capital' ? [fix.year] : []));
  const rates = reasons.filter(({ fix }) => fix.do === 'rates');
  const shown: Reason[] = [];
  for (const reason of reasons) {
    if (reason.fix.do === 'capital' && capital.length > 1) {
      if (reason.fix.year === capital[0]) shown.push({ text: `Return of capital (box 42 of the T3 slip) is not entered for ${capital.slice(0, -1).join(', ')} and ${capital[capital.length - 1]}.`, fix: reason.fix });
    } else if (reason.fix.do === 'rates' && rates.length > 1) {
      if (reason === rates[0]) shown.push({ text: `${rates.length} days have no exchange rate yet.`, fix: reason.fix });
    } else shown.push(reason);
  }
  if (shown.length === 0) return null;
  return (
    <ul className="space-y-2">
      {shown.map((reason) => (
        <li key={reason.text} className="rounded-control bg-warn-soft px-4 py-2 text-warn">
          <p className="py-1"><Words>{reason.text}</Words></p>
          {ACTIONS[reason.fix.do] && <button type="button" className="min-h-11 font-semibold underline" disabled={isBusy} onClick={() => onFix(reason.fix)}>{reason.fix.do === 'rates' && isBusy ? 'Looking…' : ACTIONS[reason.fix.do]}</button>}
        </li>
      ))}
    </ul>
  );
}

const Line = ({ label, children }: { label: string; children: React.ReactNode }) => <div className="flex justify-between gap-4 py-1.5"><dt className="text-mute">{label}</dt><dd className="text-right">{children}</dd></div>;

function Sale({ gain, showsPerson, isOpen, isBusy, onOpen, onFix, onAnswer }: { key?: React.Key; gain: Gain; showsPerson: boolean; isOpen: boolean; isBusy: boolean; onOpen: () => void; onFix: (fix: Fix) => void; onAnswer: () => void }) {
  const { money, state } = gain;
  const isAnswered = gain.trade.answer && !gain.reasons.some(({ fix }) => fix.do === 'answer');
  return (
    <li>
      <button type="button" aria-expanded={isOpen} onClick={onOpen} className="flex min-h-11 w-full items-start justify-between gap-3 px-4 py-3 text-left hover:bg-page">
        <span className="min-w-0"><span className="block break-words">{gain.name}</span><span className="block text-sm text-mute">{nameDate(gain.day)}{gain.kind === 'capital' ? ', return of capital above the cost' : <>, <Units quantity={gain.units} /> units</>}{showsPerson && `, ${gain.person}`}</span></span>
        <span className="flex shrink-0 items-start gap-1.5 text-right"><span><span className="block font-semibold">{!money ? 'Not known' : <Cents value={state === 'open' ? money.before : money.gain} />}</span>{money && state === 'open' && <span className="block text-sm text-mute">before this rule</span>}<Mark state={state} /></span><ChevronDown aria-hidden className={cn('mt-1 h-4 w-4 text-mute', isOpen && 'rotate-180')} /></span>
      </button>
      {isOpen && (
        <div className="space-y-3 border-t border-line bg-page px-4 py-3 text-[15px]">
          {money && (
            <dl>
              <Line label={gain.kind === 'capital' ? 'Above the cost' : 'Sold for'}><Cents value={money.proceeds} /></Line>
              {money.fees !== 0 && <Line label="Selling fees"><Cents value={money.fees === 0 ? 0 : -money.fees} /></Line>}
              {gain.kind === 'sale' && <Line label="Cost"><Cents value={money.cost === 0 ? 0 : -money.cost} /></Line>}
              {(money.denied !== 0 || state === 'open') && <Line label="Before losses that are not allowed"><Cents value={money.before} /></Line>}
              {money.denied !== 0 && <Line label="Loss that is not allowed"><Cents value={money.denied} /></Line>}
              {state !== 'open' && <Line label={money.gain < 0 ? 'Loss' : 'Gain'}><strong><Cents value={money.gain} /></strong></Line>}
            </dl>
          )}
          {money && money.denied !== 0 && gain.trade.answer?.is !== 'denied' && gain.trade.answer?.is !== 'part' && gain.trade.kind === 'sell' && <p className="text-mute">Units bought again within 30 days before or after, and still held at the end of them: loss per unit × those units. <Out href={RULES.superficial}>The formula, in an archived page of the tax agency</Out>. The same amount is added to the cost of those units.</p>}
          {gain.trade.answer?.is === 'part' && <p className="text-mute">Your note: {gain.trade.answer.note}</p>}
          <Reasons reasons={gain.reasons} isBusy={isBusy} onFix={onFix} />
          {isAnswered && <button type="button" className={LINK} onClick={onAnswer}>Change your answer</button>}
        </div>
      )}
    </li>
  );
}

function Security({ pool, showsPerson, isOpen, isBusy, onOpen, onFix, onOpening, onRemove }: { key?: React.Key; pool: Pool; showsPerson: boolean; isOpen: boolean; isBusy: boolean; onOpen: () => void; onFix: (fix: Fix) => void; onOpening: () => void; onRemove: (trade: Trade) => void }) {
  return (
    <li>
      <button type="button" aria-expanded={isOpen} onClick={onOpen} className="flex min-h-11 w-full items-start justify-between gap-3 px-4 py-3 text-left hover:bg-page">
        <span className="min-w-0"><span className="block break-words">{pool.name}</span><span className="block text-sm text-mute">{pool.security}{pool.state !== 'open' && (pool.units > 0 ? <>, <Units quantity={pool.units} /> units</> : ', all sold')}{showsPerson && `, ${pool.person}`}</span></span>
        <span className="flex shrink-0 items-start gap-1.5 text-right"><span>{pool.average !== null ? <><span className="block font-semibold"><Amount value={pool.average} currency="CAD" digits={2} /></span><span className="block text-sm text-mute">a unit</span></> : pool.state !== 'open' && <span className="block text-mute">None held</span>}<Mark state={pool.state} /></span><ChevronDown aria-hidden className={cn('mt-1 h-4 w-4 text-mute', isOpen && 'rotate-180')} /></span>
      </button>
      {isOpen && (
        <div className="space-y-3 border-t border-line bg-page px-4 py-3 text-[15px]">
          <Reasons reasons={pool.reasons} isBusy={isBusy} onFix={onFix} />
          {pool.cost !== null && pool.units > 0 && <p>Total cost <strong><Cents value={pool.cost} /></strong>.{pool.joined.length > 0 && ` With ${pool.joined.join(', ')}.`}</p>}
          {pool.steps.length > 0 && (
            <ol aria-label={`The working of ${pool.name}`} className="divide-y divide-line">
              {pool.steps.map((step) => (
                <li key={step.key} className="py-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <p className="min-w-0"><span className="font-medium">{step.what}{step.units !== undefined && <> <Units quantity={Math.abs(step.units)} /></>}</span><span className="block text-sm text-mute">{nameDate(step.day)}</span></p>
                    <p className="shrink-0 text-right">{step.change === null ? <span className="text-mute">Not counted yet</span> : <>{step.change > 0 && '+'}<Cents value={step.change} /></>}</p>
                  </div>
                  {step.detail && <p className="mt-0.5 break-words text-sm text-mute"><Words>{step.detail}</Words></p>}
                  <div className="flex items-center justify-between gap-3 text-sm text-mute">
                    <p>{step.costAfter !== null && step.unitsAfter !== null && <>Then <Units quantity={step.unitsAfter} /> units, <Cents value={step.costAfter} />{step.average !== null && <>, <Amount value={step.average} currency="CAD" digits={2} /> each</>}</>}</p>
                    {step.trade && !step.key.includes('-denied-') && <button type="button" className="-my-1 min-h-11 min-w-11 shrink-0 px-2 font-medium text-link hover:underline" aria-label={`Remove ${step.what}, ${nameDate(step.day)}`} onClick={() => onRemove(step.trade!)}>Remove</button>}
                  </div>
                </li>
              ))}
            </ol>
          )}
          <button type="button" className={LINK} onClick={onOpening}>{pool.opening ? 'Change the opening balance' : 'Enter an opening balance'}</button>
        </div>
      )}
    </li>
  );
}

const Out = ({ href, children }: { href: string; children: React.ReactNode }) => <a className="font-medium text-link underline" href={href} target="_blank" rel="noreferrer">{children}</a>;

function Limits() {
  return (
    <section aria-labelledby="how">
      <h2 id="how" className={HEADING}>How it works</h2>
      <div className="space-y-2.5">
        <details className="rounded-control border border-line bg-card px-4">
          <summary className="min-h-11 cursor-pointer py-2.5 font-medium text-link">The rules it follows</summary>
          <ul className="list-disc space-y-2 pb-4 pl-5 pt-1">
            <li>All units of one security have one average cost, fees included. A sale does not change it. <Out href={RULES.guide}>Capital gains guide</Out>, <Out href={RULES.funds}>mutual funds</Out>.</li>
            <li>A loss does not count as far as you bought the same again within 30 days before or after, and still hold it at the end. <Out href={RULES.losses}>Superficial losses</Out>.</li>
            <li>Year, exchange rate and the 30 days go by the settlement date, as the <Out href={RULES.slips}>T5008 slips</Out> do. Nexus did not find this stated on a current page for your own return.</li>
            <li>Exchange rates are the <Out href={RULES.rates}>Bank of Canada</Out>’s daily rates, or the closest day before. The working names each rate and its day.</li>
            <li>Nothing is rounded on the way. Only what you see is in whole cents.</li>
          </ul>
        </details>
        <details className="rounded-control border border-line bg-card px-4">
          <summary className="min-h-11 cursor-pointer py-2.5 font-medium text-link">What this can’t know</summary>
          <ul className="list-disc space-y-2 pb-4 pl-5 pt-1">
            <li>Purchases by a spouse, company or trust that is not in Nexus. They can deny a loss.</li>
            <li>Joint accounts: the whole account counts for the one person it is under.</li>
            <li>Mergers, spin-offs, stock dividends and fund distributions paid in units. Enter them as “Other change of the cost”.</li>
            <li>Shares from an employer’s plan, options, short sales and crypto. They are left out.</li>
            <li>Whether you trade as a business. Other rules apply then.</li>
            <li>What units cost that came out of a registered account.</li>
          </ul>
        </details>
      </div>
    </section>
  );
}
