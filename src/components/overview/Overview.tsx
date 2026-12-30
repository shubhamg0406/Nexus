import React, { useMemo, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { Asset } from '../../store/db';
import { usePortfolio } from '../../store/PortfolioContext';
import { useSampleMode } from '../../lib/samplePortfolio';
import { addUp, describeFreshness, isFromToday, missingRates, splitBy, toRows, valueHoldings } from '../../lib/figures';
import type { Dimension } from '../../lib/figures';
import { calculateRoomSummary, FINANCIAL_ACCOUNT_TYPE_BY_CODE } from '../../lib/householdFinance';
import { change, money, percent, share } from '../../lib/money';
import { listNeeds } from '../../lib/needs';
import type { Need } from '../../lib/needs';
import type { DisplayCurrency } from '../../lib/portfolioMetrics';
import { getPriceStatus } from '../../lib/priceStatus';
import { findPerson } from '../../lib/sources';
import { cn } from '../../lib/utils';
import { HouseholdPendingNote } from '../HouseholdPendingNote';
import { PriceDialog } from '../PriceFreshness';
import { MainButton } from '../sources/parts';
import { useSources } from '../sources/useSources';
import { CARD, Checks, Choice, CurrencyChoice, LINK, Menu, namePeople, toneOf, useIsPhone, useMedia } from '../view/controls';

export interface OverviewProps {
  currency: DisplayCurrency;
  onCurrency: (currency: DisplayCurrency) => void;
  onEditAsset: (asset: Asset) => void;
  onOpenSources: () => void;
  onOpenCharts: () => void;
  onManageLimits: () => void;
  onOpenHoldings: (only: { by: Dimension; label: string; people: string[] }) => void;
}

const SPLITS: Array<{ value: Dimension; label: string }> = [
  { value: 'class', label: 'Class' }, { value: 'country', label: 'Country' }, { value: 'currency', label: 'Currency' }, { value: 'platform', label: 'Platform' }, { value: 'person', label: 'Person' },
];
const FEW = 6;

export function Overview(props: OverviewProps) {
  const { assets: ownAssets, rates: ownRates, sources, householdFinance, householdFinancePreview, membersWaitingToJoin, priceNote, isRefreshing } = usePortfolio();
  const { isSampleMode, sampleData, enableSampleMode, disableSampleMode } = useSampleMode();
  const { people, rows: sourceRows, personFor, isWaiting } = useSources();
  const isPhone = useIsPhone();
  const isStacked = useMedia('(max-width: 1023px)');
  const [chosen, setChosen] = useState<string[]>([]);
  const [split, setSplit] = useState<Dimension>('class');
  const [showAll, setShowAll] = useState(false);
  const [showPrices, setShowPrices] = useState(false);
  const needsRef = useRef<HTMLElement>(null);
  const { currency } = props;

  const assets = isSampleMode ? sampleData.assets : ownAssets;
  const rates = isSampleMode ? sampleData.rates : ownRates;
  const everything = useMemo(() => valueHoldings(assets.filter((asset) => !asset.hiddenFromDashboard), { currency, rates, people }), [assets, currency, rates, people]);
  const everyone = useMemo(() => [...new Set(everything.map(({ person }) => person))].sort(), [everything]);
  const holdings = useMemo(() => (chosen.length ? everything.filter(({ person }) => chosen.includes(person)) : everything), [everything, chosen]);
  const totals = useMemo(() => addUp(holdings), [holdings]);
  const parts = useMemo(() => splitBy(holdings, split), [holdings, split]);
  const fresh = describeFreshness(holdings, isSampleMode ? [] : sources, people);
  const movers = useMemo(() => toRows(holdings.filter(({ day }) => day !== null && Math.abs(day) >= 0.5), true)
    .map((row) => ({ row, amount: row.items.reduce((sum, { day }) => sum + (day ?? 0), 0) }))
    .sort((left, right) => Math.abs(right.amount) - Math.abs(left.amount)).slice(0, 5), [holdings]);

  if (!isSampleMode && ownAssets.length === 0) {
    return (
      <div className="mx-auto max-w-md py-16 text-center sm:py-24">
        <h2 className="text-2xl font-semibold tracking-tight">Bring in your holdings</h2>
        <p className="mt-2 text-mute">Upload your spreadsheet or add a platform. Your net worth appears here.</p>
        <MainButton className="mt-6 h-12 px-8 text-base" onClick={props.onOpenSources}>Bring in holdings</MainButton>
        <p className="mt-4"><button type="button" className={LINK} onClick={enableSampleMode}>Look at a sample first</button></p>
      </div>
    );
  }

  const dayWord = isFromToday(holdings) ? 'Today' : 'Last trading day';
  const noRate = missingRates(holdings);
  const isEveryone = namePeople(chosen, everyone) === 'Everyone';
  const isShown = (owner: string) => isEveryone || chosen.includes(personFor(owner).name);
  const needs = isSampleMode ? [] : listNeeds({
    due: sourceRows.filter((row) => row.state === 'due' && !isWaiting(row) && isShown(row.owner)),
    nameOf: (owner) => personFor(owner).name,
    attention: holdings.map(({ asset }) => asset).filter((asset) => getPriceStatus(asset).state === 'attention'),
    oldBalances: fresh.oldBalances,
  });
  const finance = householdFinance ?? householdFinancePreview;
  const room = isSampleMode ? [] : finance.roomRecords.flatMap((record) => {
    const profile = finance.people.find(({ id }) => id === record.personId);
    const summary = calculateRoomSummary(record, finance.contributionEvents);
    if (!profile || !summary) return [];
    const name = findPerson(people, profile.sourceOwnerLabel)?.name ?? profile.displayName;
    return isEveryone || chosen.includes(name) ? [{ record, name, summary, program: FINANCIAL_ACCOUNT_TYPE_BY_CODE.get(record.programCode)?.label ?? record.programCode }] : [];
  });

  const netWorth = (
    <section aria-label="Net worth" className={cn(CARD, 'p-5 sm:p-6')}>
      <p className="text-mute">{isEveryone ? 'Household net worth' : `Net worth of ${namePeople(chosen, everyone)}`}</p>
      <p className="mt-0.5 text-[40px] font-[680] leading-tight tracking-[-0.025em] sm:text-[50px]" title={money(totals.net, currency, 2)}>{money(totals.net, currency)}</p>
      {totals.owed > 0 && <p className="text-mute">{money(totals.assets, currency)} in assets, {money(totals.owed, currency)} owed</p>}
      {fresh.text && !isSampleMode && (
        <button type="button" onClick={props.onOpenSources} className={cn('mt-1 block min-h-11 py-1.5 text-left underline decoration-line underline-offset-4 hover:decoration-current', fresh.isOld ? 'text-warn' : 'text-mute')}>
          {isRefreshing ? 'Updating prices…' : fresh.text}
        </button>
      )}
      {priceNote && <p role="status" className="text-mute">{priceNote}</p>}
      {noRate.length > 0 && <p role="status" className="mt-1 text-warn">No exchange rate for {noRate.join(' or ')} right now, so the total is not shown.</p>}
      {isPhone && needs.length > 0 && (
        <button type="button" className={LINK} onClick={() => needsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })}>{needs.length} {needs.length === 1 ? 'thing needs' : 'things need'} you</button>
      )}
      <dl className="mt-4 grid grid-cols-2 border-t border-line pt-4">
        <div>
          <dt className="text-mute">{dayWord}</dt>
          {totals.day === null ? <dd className="text-mute">Not enough new prices</dd> : (
            <>
              <dd className={cn('text-xl font-semibold', toneOf(totals.day))}>{change(totals.day, currency)}</dd>
              <dd className="text-[15px] text-mute">{percent(totals.day / (totals.net - totals.day), 2)}</dd>
            </>
          )}
        </div>
        <div>
          <dt className="text-mute">Since purchase</dt>
          {totals.withCost === 0 ? <dd className="text-mute">No costs entered</dd> : (
            <>
              <dd className={cn('text-xl font-semibold', toneOf(totals.gain))}>{change(totals.gain, currency)}</dd>
              <dd className="text-[15px] text-mute">{percent(totals.gain / totals.cost)} on cost{totals.withoutCost > 0 ? `. ${totals.withoutCost} without a cost left out` : ''}</dd>
            </>
          )}
        </div>
      </dl>
      <p className="mt-4 border-t border-line pt-3 text-[15px] text-mute">No chart, month or year yet. Nexus has no daily history to draw them from.</p>
    </section>
  );
  const needsYou = (
    <section ref={needsRef} aria-labelledby="needs-you" className={cn(CARD, 'p-5 sm:px-6')}>
      <h2 id="needs-you" className="text-[17px] font-semibold">Needs you</h2>
      {needs.length === 0 ? <p className="mt-1 text-mute">Nothing right now.</p> : <NeedList needs={needs} onOpen={(need) => (need.opens === 'prices' ? setShowPrices(true) : props.onOpenSources())} />}
      {!isSampleMode && membersWaitingToJoin.length > 0 && <div className="mt-3"><HouseholdPendingNote emails={membersWaitingToJoin} /></div>}
    </section>
  );
  const whereItIs = (
    <section aria-labelledby="where-it-is" className={cn(CARD, 'p-5 sm:p-6')}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="where-it-is" className="text-[17px] font-semibold">Where it is</h2>
        {isPhone ? (
          <select aria-label="Split by" value={split} onChange={(event) => { setSplit(event.target.value as Dimension); setShowAll(false); }} className="h-11 rounded-xl border border-line bg-card px-3 font-medium">
            {SPLITS.map(({ value, label }) => <option key={value} value={value}>By {label.toLowerCase()}</option>)}
          </select>
        ) : <Choice<Dimension> label="Split by" options={SPLITS} value={split} onChange={(next) => { setSplit(next); setShowAll(false); }} />}
      </div>
      <ul>
        {(showAll ? parts : parts.slice(0, parts.length === FEW + 1 ? FEW + 1 : FEW)).map((part) => (
          <li key={part.label}>
            <button type="button" onClick={() => props.onOpenHoldings({ by: split, label: part.label, people: isEveryone ? [] : chosen })} className="grid min-h-12 w-full grid-cols-[minmax(0,1fr)_auto_3.75rem] items-center gap-x-3 rounded-lg py-2 text-left hover:bg-page md:grid-cols-[11rem_minmax(0,1fr)_8rem_3.75rem]">
              <span className="truncate">{part.label}</span>
              <span aria-hidden className="order-last col-span-3 mt-1.5 h-1.5 overflow-hidden rounded-full bg-track md:order-none md:col-span-1 md:mt-0 md:h-2.5"><span className="block h-full rounded-full bg-bar" style={{ width: `${Math.max(part.share * 100, 0.5)}%` }} /></span>
              <span className="text-right font-semibold">{money(part.value, currency)}</span>
              <span className="text-right text-mute">{share(part.share)}</span>
            </button>
          </li>
        ))}
      </ul>
      {noRate.length > 0 && <p className="py-2 text-warn">Holdings in {noRate.join(' and ')} are left out here.</p>}
      {parts.length > FEW + 1 && <button type="button" className={LINK} onClick={() => setShowAll(!showAll)}>{showAll ? 'Show fewer' : `Show all ${parts.length}`}</button>}
      {totals.owed > 0 && <p className="mt-2 flex justify-between border-t border-line pt-3"><span>Owed</span><span className="font-semibold">{money(-totals.owed, currency)}</span></p>}
    </section>
  );
  const theRest = (
    <div className="space-y-4">
      {movers.length > 0 && (
        <Fold isFolded={isPhone} title={`Biggest movers${dayWord === 'Today' ? ' today' : ', last trading day'}`} summary={`${movers[0].row.main.asset.name} ${change(movers[0].amount, currency)}`}>
          <ul className="divide-y divide-line">
            {movers.map(({ row, amount }) => (
              <li key={row.key} className="flex items-center justify-between gap-4 py-2.5">
                <span className="min-w-0"><span className="block truncate">{row.main.asset.name}</span><span className="block text-[15px] text-mute">{row.main.asset.ticker}</span></span>
                <span className="shrink-0 text-right"><span className={cn('block font-semibold', toneOf(amount))}>{change(amount, currency)}</span><span className="block text-[15px] text-mute">{percent(row.dayShare, 2)}</span></span>
              </li>
            ))}
          </ul>
        </Fold>
      )}
      {room.length > 0 && (
        <Fold isFolded={isPhone} title="Account room" summary={`${room.length} ${room.length === 1 ? 'limit' : 'limits'} entered`}>
          <ul className="divide-y divide-line">
            {room.map(({ record, name, summary, program }) => {
              const limit = record.openingRoom + record.adjustments;
              return (
                <li key={record.id} className="py-3">
                  <span className="flex justify-between gap-3"><span>{program}, {name}</span><span className="text-right"><strong className="font-semibold">{money(summary.remaining, record.currency)}</strong> left</span></span>
                  <span aria-hidden className="my-1.5 block h-1.5 overflow-hidden rounded-full bg-track"><span className="block h-full rounded-full bg-bar" style={{ width: `${limit > 0 ? Math.min(100, Math.max(0, (summary.roomUsed / limit) * 100)) : 0}%` }} /></span>
                  <span className="block text-[15px] text-mute">Of {money(limit, record.currency)} entered for {record.periodKey}</span>
                </li>
              );
            })}
          </ul>
          <button type="button" className={LINK} onClick={props.onManageLimits}>Change limits</button>
        </Fold>
      )}
      <p className="px-1"><button type="button" className={LINK} onClick={props.onOpenCharts}>More charts</button></p>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="sr-only">Overview</h1>
        {everyone.length > 1 ? (
          <Menu label={namePeople(chosen, everyone)} name={`People: ${namePeople(chosen, everyone)}`} isActive={!isEveryone}>
            <Checks options={everyone} chosen={chosen.length ? chosen : everyone} onChange={(next) => setChosen(next.length === everyone.length ? [] : next)} />
          </Menu>
        ) : <span />}
        <CurrencyChoice value={currency} onChange={props.onCurrency} />
      </div>
      {isSampleMode && (
        <p role="status" className="flex flex-wrap items-center gap-x-4 rounded-xl border border-line bg-card px-4 py-1">
          <span>This is a sample with made-up holdings.</span>
          <button type="button" className={LINK} onClick={disableSampleMode}>Close the sample</button>
        </p>
      )}

      {isStacked ? <div className="space-y-4">{netWorth}{needsYou}{whereItIs}{theRest}</div> : (
        <div className="grid grid-cols-[minmax(0,1fr)_400px] items-start gap-4">
          <div className="space-y-4">{netWorth}{whereItIs}</div>
          <div className="space-y-4">{needsYou}{theRest}</div>
        </div>
      )}
      <PriceDialog open={showPrices} onOpenChange={setShowPrices} onEditAsset={props.onEditAsset} />
    </div>
  );
}

function NeedList({ needs, onOpen }: { needs: Need[]; onOpen: (need: Need) => void }) {
  const [isAll, setIsAll] = useState(false);
  const shown = isAll || needs.length <= 5 ? needs : needs.slice(0, 4);
  return (
    <>
      <ul className="divide-y divide-line">
        {shown.map((need) => (
          <li key={need.id} className="flex items-center justify-between gap-4 py-2">
            <span className="min-w-0"><span className="block break-words font-medium">{need.title}</span><span className="block break-words text-[15px] text-mute">{need.detail}</span></span>
            <button type="button" className={cn(LINK, 'shrink-0 px-1')} aria-label={`${need.action}: ${need.title}`} onClick={() => onOpen(need)}>{need.action}</button>
          </li>
        ))}
      </ul>
      {shown.length < needs.length && <button type="button" className={LINK} onClick={() => setIsAll(true)}>Show all {needs.length}</button>}
    </>
  );
}

/** Open on a computer; on a phone, one line that opens on tap. */
function Fold({ isFolded, title, summary, children }: { isFolded: boolean; title: string; summary: string; children: React.ReactNode }) {
  if (!isFolded) return <section aria-label={title} className={cn(CARD, 'p-5 sm:px-6')}><h2 className="mb-1 text-[17px] font-semibold">{title}</h2>{children}</section>;
  return (
    <details className={cn(CARD, 'group')}>
      <summary className="flex min-h-16 cursor-pointer list-none items-center justify-between gap-3 px-5 py-3 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0"><span className="block text-[17px] font-semibold">{title}</span><span className="block truncate text-[15px] text-mute">{summary}</span></span>
        <ChevronDown aria-hidden className="h-5 w-5 shrink-0 text-mute group-open:rotate-180" />
      </summary>
      <div className="px-5 pb-4">{children}</div>
    </details>
  );
}
