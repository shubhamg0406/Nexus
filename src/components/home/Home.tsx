import React, { useMemo, useState } from 'react';
import type { Asset } from '../../store/db';
import { usePortfolio } from '../../store/PortfolioContext';
import { addUp, isFromToday, splitBy, toRows } from '../../lib/figures';
import type { Dimension } from '../../lib/figures';
import { describePlaces, describePrices, listPlaces } from '../../lib/freshness';
import { DAYS_FOR_CHART, listPoints } from '../../lib/history';
import { UNKNOWN_COST } from '../../lib/holdingsFilter';
import type { FilterKey } from '../../lib/holdingsFilter';
import { money, percent, share } from '../../lib/money';
import { listRoomReminders } from '../../lib/roomReminders';
import { useSampleMode } from '../../lib/samplePortfolio';
import { cn } from '../../lib/utils';
import { HoldingDetails } from '../holdings/HoldingPanel';
import { HouseholdPendingNote } from '../HouseholdPendingNote';
import { DividendLine } from '../dividends/DividendLine';
import { ChangeLine } from '../change/ChangeLine';
import { NumbersLine } from '../checks/NumbersLine';
import { MainButton } from '../sources/parts';
import { Amount, CARD, Change, Choice, EVERYONE, LINK } from '../view/controls';
import { HoldingLogo } from '../view/HoldingLogo';
import { PageTop } from '../view/PageTop';
import type { PageChoices } from '../view/PageTop';
import { useHousehold } from '../view/useHousehold';
import { HistoryChart } from './HistoryChart';

export interface HomeProps extends PageChoices {
  onEditAsset: (asset: Asset) => void;
  onOpenUpdate: () => void;
  onManageLimits: () => void;
  onOpenDividends: () => void;
  onOpenAverageCost?: () => void;
  onOpenNumbers?: () => void;
  onOpenChange?: () => void;
  onOpenHoldings: (only?: { key: FilterKey; label: string }) => void;
}

const SPLITS: Array<{ value: Dimension; label: string }> = [
  { value: 'class', label: 'Type' }, { value: 'country', label: 'Country' }, { value: 'platform', label: 'Place' }, { value: 'person', label: 'Person' }, { value: 'currency', label: 'Currency' },
];
const FEW = 6;
const HEADING = 'mb-2 text-[17px] font-title';

export function Home(props: HomeProps) {
  const { currency, onOpenUpdate } = props;
  const { dailyTotals, householdFinance, householdFinancePreview, membersWaitingToJoin, isRefreshing, priceNote, primaryCurrency } = usePortfolio();
  const { enableSampleMode } = useSampleMode();
  const household = useHousehold(currency, props.person);
  const { all, counted, person, rows, personFor, isWaiting, isSample } = household;
  const [split, setSplit] = useState<Dimension>('class');
  const [showAll, setShowAll] = useState(false);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const isEveryone = person === EVERYONE;

  const totals = useMemo(() => addUp(counted), [counted]);
  const parts = useMemo(() => splitBy(counted, split), [counted, split]);
  const prices = useMemo(() => describePrices(counted), [counted]);
  const movers = useMemo(() => toRows(counted.filter(({ day }) => day !== null && Math.abs(day) >= 0.5), true)
    .map((row) => ({ row, amount: row.items.reduce((sum, { day }) => sum + (day ?? 0), 0) }))
    .sort((left, right) => Math.abs(right.amount) - Math.abs(left.amount)).slice(0, 3), [counted]);

  if (all.length === 0) {
    return (
      <div className="mx-auto max-w-md py-16 text-center sm:py-24">
        <h1 className="text-2xl font-semibold tracking-tight">Bring in your holdings</h1>
        <p className="mt-2 text-mute">Upload your spreadsheet or add a place. Your net worth appears here.</p>
        <MainButton className="mt-6 h-12 px-8 text-base" onClick={onOpenUpdate}>Bring in holdings</MainButton>
        <p className="mt-4"><button type="button" className={LINK} onClick={enableSampleMode}>Look at a sample first</button></p>
      </div>
    );
  }

  const isMine = (owner: string) => isEveryone || personFor(owner).name === person;
  const places = isSample ? [] : listPlaces(rows.filter((row) => row.state === 'due' && !isWaiting(row) && isMine(row.owner)));
  const isOld = places.length > 0 || prices.old > 0;
  const points = isSample ? [] : listPoints(dailyTotals, { currency, main: primaryCurrency, isCounted: isMine, today: totals.net });
  const reminders = isSample ? [] : listRoomReminders(householdFinance ?? householdFinancePreview).filter(({ owner }) => isMine(owner));
  const day = isFromToday(counted) ? 'today' : 'on the last trading day';
  const shownParts = showAll || parts.length === FEW + 1 ? parts : parts.slice(0, FEW);

  const hasChart = points.length >= DAYS_FOR_CHART;

  const changes = (
    <div>
      <p className="mt-1.5 flex flex-wrap gap-x-5 gap-y-0.5">
        <span>{totals.day === null ? <span className="text-mute">Today’s change is not known yet</span> : <><Change value={totals.day} currency={currency} className="font-semibold" /> {day}</>}</span>
        <span>{totals.withCost === 0 ? <span className="text-mute">Gain since you bought: not known</span> : <><Change value={totals.gain} currency={currency} className="font-semibold" /> since you bought ({percent(totals.gain / totals.cost)})</>}</span>
      </p>
      {totals.owed > 0 && <p className="mt-1 text-[15px] text-mute">After <Amount value={totals.owed} currency={currency} /> owed{counted.every(({ value, className }) => value >= 0 || className === 'Credit card') && ' on credit cards'}</p>}
      {totals.withoutCost > 0 && (
        <button type="button" className="min-h-11 text-left text-[15px] text-mute underline decoration-line underline-offset-4 hover:decoration-current" onClick={() => props.onOpenHoldings({ key: 'result', label: UNKNOWN_COST })}>
          {totals.withoutCost === 1 ? '1 holding has no purchase price, so it is' : `${totals.withoutCost} holdings have no purchase price, so they are`} left out of the gain
        </button>
      )}
    </div>
  );
  const freshness = (
    <button type="button" onClick={onOpenUpdate} className={cn('mt-3 flex min-h-14 w-full items-center justify-between gap-3 rounded-control px-4 py-2.5 text-left', isOld ? 'bg-warn-soft' : 'bg-soft')}>
      <span className="min-w-0">
        <span className="block font-semibold">{isRefreshing ? 'Updating prices…' : prices.text || 'No prices to look up'}</span>
        <span className="block">{places.length ? describePlaces(places) : prices.old ? 'Quantities and balances are up to date' : 'Everything is up to date'}</span>
      </span>
      <span className={cn('shrink-0 font-semibold', isOld ? 'text-warn' : 'text-link')}>{isOld ? 'Update' : 'View'}</span>
    </button>
  );

  return (
    <div>
      <PageTop title="Home" household={household} choices={props} />

      <section aria-label="Net worth" className={cn('look-panel rounded-panel px-5 py-5 text-ink shadow-lifted sm:px-6 lg:grid lg:items-center lg:gap-x-10', hasChart ? 'lg:grid-cols-[minmax(0,25rem)_minmax(0,1fr)]' : 'lg:grid-cols-[repeat(2,minmax(0,1fr))]')}>
        <div>
          <p className="text-[15px] text-mute">{isEveryone ? 'Household net worth' : `${person}’s net worth`}</p>
          <p className="text-[42px] font-title leading-[1.1] tracking-[-0.025em] sm:text-[50px]" title={money(totals.net, currency, 2)}><Amount value={totals.net} currency={currency} /></p>
          {!isSample && changes}
          {hasChart && freshness}
        </div>
        {isSample ? changes : hasChart ? <HistoryChart points={points} currency={currency} /> : (
          <div>
            {freshness}
            {Number.isFinite(totals.net) && <p className="mt-3 text-[15px] text-mute">A chart starts here on the third day you open Nexus.</p>}
          </div>
        )}
      </section>
      <div className="mt-2 empty:hidden">
        {props.onOpenNumbers && <NumbersLine household={household} onOpen={props.onOpenNumbers} />}
        {props.onOpenChange && <ChangeLine household={household} currency={currency} onOpen={props.onOpenChange} />}
        {!isSample && <DividendLine household={household} currency={currency} onOpen={props.onOpenDividends} />}
      </div>
      {priceNote && <p role="status" className="mt-3 text-[15px] text-mute">{priceNote}</p>}
      {reminders.length > 0 && (
        <ul aria-label="Reminders" className="mt-3 grid gap-2.5 lg:grid-cols-[repeat(auto-fit,minmax(26rem,1fr))]">
          {reminders.map(({ id, name, program, remaining, currency: own, deadline }) => (
            <li key={id}>
              <button type="button" onClick={props.onManageLimits} className="flex h-full min-h-12 w-full items-center justify-between gap-3 rounded-control border border-line bg-card px-4 py-2.5 text-left">
                <span>{name} has <Amount value={remaining} currency={own} /> of {program} room left until {deadline.toLocaleDateString('en-CA', { month: 'long', day: 'numeric' })}</span>
                <span className="shrink-0 font-semibold text-link">View</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-5 lg:mt-7 grid grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-7 lg:grid-cols-[repeat(2,minmax(0,1fr))]">
        <section aria-labelledby="where-it-is">
          <h2 id="where-it-is" className={HEADING}>Where it is</h2>
          <Choice<Dimension> label="Split by" options={SPLITS} value={split} onChange={(next) => { setSplit(next); setShowAll(false); }} />
          <ul className={cn(CARD, 'mt-2.5 divide-y divide-line overflow-hidden')}>
            {shownParts.map((part) => (
              <li key={part.label}>
                <button type="button" onClick={() => { if (split === 'person') { props.onPerson(part.label); props.onOpenHoldings(); } else props.onOpenHoldings({ key: split, label: part.label }); }} className="block w-full px-4 py-3 text-left hover:bg-page">
                  <span className="flex justify-between gap-3"><span className="truncate">{part.label}</span><span className="shrink-0"><span className="font-semibold"><Amount value={part.value} currency={currency} /></span><span className="ml-2 inline-block min-w-11 text-right text-sm text-mute">{share(part.share)}</span></span></span>
                  <span aria-hidden className="mt-2 block h-[7px] overflow-hidden rounded-full bg-track"><span className="block h-full rounded-full bg-bar" style={{ width: `${Math.max(part.share * 100, 0.5)}%` }} /></span>
                </button>
              </li>
            ))}
          </ul>
          {household.noRate.length > 0 && <p className="mt-2 text-warn">Holdings in {household.noRate.join(' and ')} are left out here.</p>}
          {parts.length > FEW + 1 && <button type="button" className={LINK} onClick={() => setShowAll(!showAll)}>{showAll ? 'Show fewer' : `Show all ${parts.length}`}</button>}
        </section>
        <div>
          {movers.length > 0 && (
            <section aria-labelledby="changes">
              <h2 id="changes" className={HEADING}>Biggest changes {day}</h2>
              <ul className={cn(CARD, 'divide-y divide-line overflow-hidden')}>
                {movers.map(({ row, amount }) => (
                  <li key={row.key}>
                    <button type="button" onClick={() => setOpenKey(row.key)} className="flex min-h-[60px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-page">
                      <HoldingLogo asset={row.main.asset} />
                      <span className="min-w-0 flex-1"><span className="block truncate">{row.main.asset.name}</span><span className="block text-sm text-mute">{percent(row.dayShare, 2)}</span></span>
                      <Change value={amount} currency={currency} className="shrink-0 font-semibold" />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {!isSample && membersWaitingToJoin.length > 0 && <div className="mt-4"><HouseholdPendingNote emails={membersWaitingToJoin} /></div>}
        </div>
      </div>
      <HoldingDetails openKey={openKey} onKey={setOpenKey} household={household} holdings={counted} total={totals.assets} currency={currency} onEdit={props.onEditAsset} onOpenUpdate={onOpenUpdate} onOpenAverageCost={props.onOpenAverageCost} />
    </div>
  );
}
