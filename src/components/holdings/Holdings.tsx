import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, SlidersHorizontal, X } from 'lucide-react';
import type { Asset } from '../../store/db';
import { canHaveCost } from '../../lib/averageCost';
import { addUp, isUnnamed, labelOf, sortRows, toRows, yearlyReturn } from '../../lib/figures';
import type { Row, Sort, SortKey, Totals, Valued } from '../../lib/figures';
import { describePrices } from '../../lib/freshness';
import { filterHoldings, FILTERS, listChips, listOptions, NO_FILTER, readView, saveView, SORTS, toggleFilter } from '../../lib/holdingsFilter';
import type { FilterKey, GroupBy, HoldingsFilter, HoldingsView } from '../../lib/holdingsFilter';
import { FINANCIAL_ACCOUNT_TYPE_BY_CODE } from '../../lib/householdFinance';
import { money, percent, share } from '../../lib/money';
import type { DisplayCurrency } from '../../lib/portfolioMetrics';
import { cn } from '../../lib/utils';
import { usePortfolio } from '../../store/PortfolioContext';
import { MainButton, PlainButton } from '../sources/parts';
import { Amount, CARD, Change, Choice, EVERYONE, LINK, useIsWide } from '../view/controls';
import { HoldingLogo } from '../view/HoldingLogo';
import { PageTop } from '../view/PageTop';
import type { PageChoices } from '../view/PageTop';
import { Sheet } from '../view/Sheet';
import { useHousehold } from '../view/useHousehold';
import type { Household } from '../view/useHousehold';
import { HoldingDetails, Units } from './HoldingPanel';
import { useWindowed } from './useWindowed';

export interface HoldingsStart { key: FilterKey; label: string }

export interface HoldingsProps extends PageChoices {
  key?: React.Key;
  /** Shown first, when opened from a part of Home. */
  start?: HoldingsStart;
  onEditAsset: (asset: Asset) => void;
  onOpenUpdate: () => void;
  onOpenAverageCost?: () => void;
}

const GROUPS: Array<{ value: GroupBy; label: string }> = [{ value: 'platform', label: 'Place' }, { value: 'account', label: 'Account' }, { value: 'class', label: 'Type' }, { value: 'none', label: 'One list' }];
const LAYOUTS: Array<{ value: HoldingsView['layout']; label: string }> = [{ value: 'list', label: 'List' }, { value: 'table', label: 'Table' }];

type Line = { kind: 'group'; key: string; label: string; totals: Totals; yearly: number | null; isFolded: boolean } | { kind: 'row'; key: string; row: Row; isFirst: boolean; isLast: boolean };

export function Holdings(props: HoldingsProps) {
  const { currency, start, onOpenUpdate } = props;
  const household = useHousehold(currency, props.person);
  const { all, counted, uncounted, isSample } = household;
  const isWide = useIsWide();
  const [filter, setFilter] = useState<HoldingsFilter>(() => (start ? toggleFilter(NO_FILTER, start.key, start.label) : NO_FILTER));
  const [view, setView] = useState(readView);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [isFiltering, setIsFiltering] = useState(false);
  const [showUncounted, setShowUncounted] = useState(false);
  const [showEmpty, setShowEmpty] = useState(false);
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const emptyAccounts = useEmptyAccounts(household);

  const usedFilter = useDeferredValue(filter);
  const shown = useMemo(() => filterHoldings(counted, usedFilter), [counted, usedFilter]);
  const totals = useMemo(() => addUp(shown), [shown]);
  const prices = useMemo(() => describePrices(counted), [counted]);
  useEffect(() => saveView(view), [view]);

  const lines = useMemo(() => {
    const { groupBy, sort } = view;
    const toLines = (holdings: Valued[], prefix: string) => sortRows(toRows(holdings, groupBy === 'none'), sort)
      .map((row, index, rows): Line => ({ kind: 'row', key: `${prefix}${row.key}`, row, isFirst: index === 0, isLast: index === rows.length - 1 }));
    if (groupBy === 'none') return toLines(shown, '');
    const groups = new Map<string, Valued[]>();
    for (const holding of shown) {
      const label = labelOf(holding, groupBy);
      const group = groups.get(label);
      if (group) group.push(holding);
      else groups.set(label, [holding]);
    }
    return [...groups].map(([label, holdings]) => ({ label, holdings, totals: addUp(holdings) })).sort((left, right) => Number(isUnnamed(left.label)) - Number(isUnnamed(right.label)) || right.totals.net - left.totals.net)
      .flatMap((group): Line[] => {
        const isFolded = folded.has(group.label);
        return [{ kind: 'group', key: `group:${group.label}`, label: group.label, totals: group.totals, yearly: yearlyReturn(group.holdings), isFolded }, ...(isFolded ? [] : toLines(group.holdings, `${group.label}/`))];
      });
  }, [shown, view, folded]);

  if (all.length === 0) {
    return (
      <div className="mx-auto max-w-md py-16 text-center sm:py-24">
        <h1 className="text-2xl font-semibold tracking-tight">No holdings yet</h1>
        <p className="mt-2 text-mute">Upload your spreadsheet or add a place, and they are listed here.</p>
        <MainButton className="mt-6 h-12 px-8 text-base" onClick={onOpenUpdate}>Bring in holdings</MainButton>
      </div>
    );
  }

  const chips = listChips(filter);
  const arrange = (next: Partial<HoldingsView>) => setView({ ...view, ...next });
  const filterLabel = `Filter and sort${chips.length ? ` (${chips.length})` : ''}`;
  const isTable = isWide && view.layout === 'table';
  const isSorted = !isSame(view.sort, SORTS[0].sort);
  const openRow = (row: Row) => setOpenKey(row.items.length === 1 ? row.main.asset.id : row.key);
  const clear = () => setFilter(NO_FILTER);
  const fold = (label: string) => setFolded((current) => {
    const next = new Set(current);
    if (!next.delete(label)) next.add(label);
    return next;
  });

  return (
    <div>
      <PageTop title="Holdings" household={household} choices={props} />
      <div className="mb-2.5 flex gap-2.5">
        <input type="search" aria-label="Search holdings" placeholder={isWide ? 'Search name, ticker, account or note' : 'Search holdings'} value={filter.text} onChange={(event) => setFilter({ ...filter, text: event.target.value })} className="h-12 min-w-0 flex-1 rounded-control border border-field bg-card px-3.5 text-base placeholder:text-mute" />
        <PlainButton aria-label={filterLabel} className={cn('h-12 shrink-0 gap-2 rounded-control border-line bg-card px-3.5 text-[15px] font-semibold', (chips.length > 0 || isSorted) && 'border-transparent bg-soft text-link')} onClick={() => setIsFiltering(true)}><SlidersHorizontal aria-hidden className="h-5 w-5" /><span className="sm:hidden">Filter{chips.length ? ` (${chips.length})` : ''}</span><span className="hidden sm:inline">{filterLabel}</span></PlainButton>
      </div>
      <div className="flex flex-wrap items-center gap-2.5">
        <Choice<GroupBy> label="Arrange by" options={GROUPS} value={view.groupBy} onChange={(groupBy) => arrange({ groupBy })} />
        {isWide && <Choice<HoldingsView['layout']> className="ml-auto" label="Show as" options={LAYOUTS} value={view.layout} onChange={(layout) => arrange({ layout })} />}
      </div>
      {chips.length > 0 && (
        <ul aria-label="Filters that are on" className="mt-2.5 flex flex-wrap gap-2">
          {chips.map(({ key, label }) => (
            <li key={`${key}:${label}`}><button type="button" onClick={() => setFilter(toggleFilter(filter, key, label))} aria-label={`Remove filter ${label}`} className="inline-flex min-h-11 items-center gap-2 rounded-part bg-soft px-3 text-[15px] font-medium text-link">{label}<X aria-hidden className="h-4 w-4" /></button></li>
          ))}
        </ul>
      )}

      <div className="mt-4 flex items-end justify-between gap-3 px-0.5">
        <p className="min-w-0"><span className="block font-semibold">Total, {totals.count === 1 ? '1 holding' : `${totals.count} holdings`}</span>{prices.text && !isSample && <span className={cn('block text-sm', prices.old ? 'text-warn' : 'text-mute')}>{prices.text}</span>}</p>
        <p className="shrink-0 text-right">
          <strong aria-label="Total value" title={money(totals.net, currency, 2)} className="block text-lg font-title"><Amount value={totals.net} currency={currency} /></strong>
          {totals.withCost > 0 && <span className="block text-sm"><Change value={totals.gain} currency={currency} rate={totals.gain / totals.cost} /></span>}
        </p>
      </div>

      {shown.length === 0 ? (
        <div className="py-7">
          <p className="text-mute">Nothing found. Try another word or fewer filters.</p>
          <button type="button" className={LINK} onClick={clear}>Clear search and filters</button>
        </div>
      ) : isTable ? <HoldingsTable lines={lines} currency={currency} total={totals.assets} sort={view.sort} onSort={(sort) => arrange({ sort })} onOpen={openRow} onFold={fold} /> : <HoldingsList lines={lines} currency={currency} isGrouped={view.groupBy !== 'none'} onOpen={openRow} onFold={fold} />}

      {uncounted.length > 0 && (
        <div className="mt-4">
          <button type="button" className={LINK} aria-expanded={showUncounted} onClick={() => setShowUncounted(!showUncounted)}>{uncounted.length === 1 ? '1 holding is' : `${uncounted.length} holdings are`} not counted in net worth. {showUncounted ? 'Hide' : 'Show'}</button>
          {showUncounted && <ul className={cn(CARD, 'divide-y divide-line overflow-hidden')}>{toRows(uncounted, false).map((row) => <li key={row.key}><RowButton row={row} currency={currency} onOpen={openRow} /></li>)}</ul>}
        </div>
      )}

      {view.groupBy === 'account' && emptyAccounts.length > 0 && (
        <div className="mt-4">
          <button type="button" className={LINK} aria-expanded={showEmpty} onClick={() => setShowEmpty(!showEmpty)}>{showEmpty ? 'Hide empty accounts' : `Show empty accounts (${emptyAccounts.length})`}</button>
          {showEmpty && <ul aria-label="Empty accounts" className={cn(CARD, 'divide-y divide-line')}>{emptyAccounts.map(({ id, name, detail }) => <li key={id} className="flex min-h-14 items-center justify-between gap-3 px-4 py-2"><span className="min-w-0"><span className="block break-words">{name}</span><span className="block text-sm text-mute">{detail}</span></span><span className="shrink-0 text-mute">No holdings</span></li>)}</ul>}
        </div>
      )}

      {isFiltering && (
        <Sheet title="Filter and sort" onClose={() => setIsFiltering(false)} footer={<div className="flex gap-2.5"><PlainButton className="h-12 flex-1 text-base" onClick={() => { setFilter({ ...NO_FILTER, text: filter.text }); arrange({ sort: SORTS[0].sort }); }}>Clear all</PlainButton><MainButton className="h-12 flex-1 text-base" onClick={() => setIsFiltering(false)}>Show {filterHoldings(counted, filter).length}</MainButton></div>}>
          <Chips label="Sort" options={SORTS.map(({ label }) => label)} isOn={(label) => isSame(view.sort, SORTS.find((sort) => sort.label === label)!.sort)} onPress={(label) => arrange({ sort: SORTS.find((sort) => sort.label === label)!.sort })} />
          {FILTERS.map(({ key, label }) => {
            const options = [...new Set([...listOptions(counted, key), ...(filter.only[key] ?? [])])];
            return options.length > (key === 'more' ? 0 : 1) && <Chips key={key} label={label} options={options} isOn={(option) => Boolean(filter.only[key]?.includes(option))} onPress={(option) => setFilter(toggleFilter(filter, key, option))} />;
          })}
        </Sheet>
      )}
      {props.onOpenAverageCost && !isSample && all.some(({ asset }) => canHaveCost(asset)) && <button type="button" className={cn(LINK, 'mt-4 flex items-center gap-1')} onClick={props.onOpenAverageCost}>Average cost for tax<ChevronRight aria-hidden className="h-4 w-4" /></button>}
      <HoldingDetails openKey={openKey} onKey={setOpenKey} household={household} holdings={shown} total={totals.assets} currency={currency} onEdit={props.onEditAsset} onOpenUpdate={onOpenUpdate} onOpenAverageCost={props.onOpenAverageCost} />
    </div>
  );
}

/** Accounts and debts that were set up and have nothing in them now. */
function useEmptyAccounts({ person, personFor, isSample }: Household) {
  const { householdFinance, householdFinancePreview } = usePortfolio();
  return useMemo(() => {
    if (isSample || !householdFinance?.accounts) return [];
    const used = new Set(householdFinancePreview?.accounts.map(({ id }) => id));
    return householdFinance.accounts.filter(({ id }) => !used.has(id)).flatMap(({ id, ownerPersonId, accountType, institutionName }) => {
      const owner = householdFinance.people.find((one) => one.id === ownerPersonId);
      const ownerName = owner ? personFor(owner.sourceOwnerLabel).name : 'Nobody named';
      if (person !== EVERYONE && ownerName !== person) return [];
      const type = FINANCIAL_ACCOUNT_TYPE_BY_CODE.get(accountType)?.label ?? 'Account';
      return [{ id, name: institutionName === 'Unspecified' ? type : `${institutionName}, ${type}`, detail: ownerName }];
    });
  }, [householdFinance, householdFinancePreview, person, personFor, isSample]);
}

const isSame = (left: Sort, right: Sort) => left.by === right.by && left.isDown === right.isDown;

function Chips({ label, options, isOn, onPress }: { key?: React.Key; label: string; options: string[]; isOn: (option: string) => boolean; onPress: (option: string) => void }) {
  return (
    <section role="group" aria-label={label} className="mb-5">
      <h3 className="mb-2 text-[15px] font-semibold">{label}</h3>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => (
          <button key={option} type="button" aria-pressed={isOn(option)} onClick={() => onPress(option)} className={cn('min-h-11 max-w-full break-words rounded-part border px-3 text-left text-[15px] font-medium', isOn(option) ? 'border-transparent bg-soft text-link' : 'border-line bg-card')}>{option}</button>
        ))}
      </div>
    </section>
  );
}

/** Money in a bank is worth what was put in, which is not worth saying on every line. */
const hasGain = ({ gain }: Row) => gain !== null && Math.abs(gain) >= 0.005;
const describePlace = ({ items, main }: Row) => (items.length > 1 ? `${items.length} accounts` : [main.person, main.asset.accountType?.trim()].filter(Boolean).join(', '));
const needsUpdate = (row: Row) => row.isOld && <span className="font-semibold text-warn"> needs an update</span>;

function RowButton({ row, currency, onOpen, className }: { row: Row; currency: DisplayCurrency; onOpen: (row: Row) => void; className?: string }) {
  return (
    <button type="button" onClick={() => onOpen(row)} className={cn('flex h-16 w-full items-center gap-3 px-3.5 text-left hover:bg-page', className)}>
      <HoldingLogo asset={row.main.asset} />
      {/* The name shares its line with the value alone, so that a long gain never cuts it short. */}
      <span className="min-w-0 flex-1">
        <span className="flex justify-between gap-3"><span className="min-w-0 truncate">{row.main.asset.name}</span><span className="shrink-0 font-semibold"><Amount value={row.value} currency={currency} /></span></span>
        <span className="flex justify-between gap-3 text-sm">
          <span className="min-w-0 truncate text-mute">{describePlace(row)}{needsUpdate(row)}</span>
          <span className="shrink-0">{hasGain(row) ? <><Change value={row.gain!} currency={currency} rate={row.gain! / row.cost!} />{row.isEstimate && <span className="text-mute"> estimate</span>}</> : row.value < 0 && <span className="text-mute">owed</span>}</span>
        </span>
      </span>
    </button>
  );
}

/** Every line is this tall, so that only those near the screen have to be drawn. */
const LINE = 64;

function HoldingsList({ lines, currency, isGrouped, onOpen, onFold }: { lines: Line[]; currency: DisplayCurrency; isGrouped: boolean; onOpen: (row: Row) => void; onFold: (label: string) => void }) {
  const { ref, start, end, before, after } = useWindowed(lines.length, LINE);
  return (
    <ul aria-label="Holdings" ref={ref} className={cn(!isGrouped && 'mt-3')} style={{ paddingTop: before, paddingBottom: after }}>
      {lines.slice(start, end).map((line) => (line.kind === 'group' ? (
        <li key={line.key} className="flex h-16 items-end justify-between gap-3 px-0.5 font-semibold"><h2 className="min-w-0"><FoldButton line={line} onFold={onFold} /></h2><span className="flex h-11 shrink-0 items-center"><Amount value={line.totals.net} currency={currency} /></span></li>
      ) : (
        <li key={line.key} className={cn('h-16 overflow-hidden border-x border-t border-line bg-card', line.isFirst && 'rounded-t-[calc(var(--nx-box)-1px)]', line.isLast && 'rounded-b-[calc(var(--nx-box)-1px)] border-b')}><RowButton row={line.row} currency={currency} onOpen={onOpen} /></li>
      )))}
    </ul>
  );
}

function FoldButton({ line, onFold }: { line: Line & { kind: 'group' }; onFold: (label: string) => void }) {
  const Icon = line.isFolded ? ChevronRight : ChevronDown;
  return <button type="button" aria-expanded={!line.isFolded} onClick={() => onFold(line.label)} className="flex h-11 max-w-full items-center gap-1.5 text-left font-semibold hover:underline"><Icon aria-hidden className="h-4 w-4 shrink-0 text-mute" /><span className="truncate">{line.label}</span></button>;
}

const CELL = 'h-16 border-t border-line px-3 text-right align-middle';

function HoldingsTable({ lines, currency, total, sort, onSort, onOpen, onFold }: { lines: Line[]; currency: DisplayCurrency; total: number; sort: Sort; onSort: (sort: Sort) => void; onOpen: (row: Row) => void; onFold: (label: string) => void }) {
  const { ref, start, end, before, after } = useWindowed(lines.length, LINE);
  const head = (by: SortKey, label: string) => {
    const isOn = sort.by === by;
    return (
      <th scope="col" aria-sort={isOn ? (sort.isDown ? 'descending' : 'ascending') : 'none'} className={cn('px-1 font-medium', by === 'name' ? 'pl-2 text-left' : 'text-right')}>
        <button type="button" onClick={() => onSort({ by, isDown: isOn ? !sort.isDown : by !== 'name' })} className={cn('inline-flex min-h-11 items-center gap-1 rounded-part px-2 hover:text-ink', isOn && 'font-semibold text-ink')}>{label}{isOn && (sort.isDown ? <ArrowDown aria-hidden className="h-4 w-4" /> : <ArrowUp aria-hidden className="h-4 w-4" />)}</button>
      </th>
    );
  };
  return (
    <div className={cn(CARD, 'mt-3 overflow-clip')}>
      <table className="w-full table-fixed border-separate border-spacing-0" aria-rowcount={lines.length + 1}>
        <colgroup><col /><col className="w-[11%]" /><col className="w-[13%]" /><col className="w-[15%]" /><col className="w-[17%]" /><col className="w-[9%]" /></colgroup>
        <thead className="sticky top-0 z-10 bg-card text-[15px] text-mute"><tr>{head('name', 'Holding')}{head('quantity', 'Quantity')}{head('price', 'Price')}{head('value', 'Value')}{head('gain', 'Gain')}<th scope="col" className="px-3 pr-4 text-right font-medium">Share</th></tr></thead>
        <tbody ref={ref}>
          {before > 0 && <tr aria-hidden><td colSpan={6} style={{ height: before, padding: 0 }} /></tr>}
          {lines.slice(start, end).map((line, index) => {
            if (line.kind === 'group') {
              return (
                <tr key={line.key} aria-rowindex={start + index + 2} className="bg-page font-semibold">
                  <th scope="rowgroup" colSpan={3} className="h-16 border-t border-line px-4 text-left font-semibold"><FoldButton line={line} onFold={onFold} /></th>
                  <td className={CELL}><Amount value={line.totals.net} currency={currency} /></td>
                  <td className={CELL}>{Math.abs(line.totals.gain) >= 0.5 && <Change value={line.totals.gain} currency={currency} />}{line.yearly !== null && <span className="block text-sm font-normal text-mute">{percent(line.yearly)} a year</span>}</td>
                  <td className={cn(CELL, 'pr-4')}>{share(line.totals.net / total)}</td>
                </tr>
              );
            }
            const { row } = line;
            const { asset } = row.priced;
            return (
              <tr key={line.key} aria-rowindex={start + index + 2} className="group cursor-pointer hover:bg-page" onClick={() => onOpen(row)}>
                <td className={cn(CELL, 'px-4 text-left')}>
                  <div className="flex items-center gap-3">
                    <HoldingLogo asset={row.main.asset} />
                    <div className="min-w-0">
                      <button type="button" onClick={(event) => { event.stopPropagation(); onOpen(row); }} className="block max-w-full truncate text-left font-medium group-hover:underline">{row.main.asset.name}</button>
                      <span className="block truncate text-sm text-mute">{[row.main.asset.ticker, describePlace(row)].filter(Boolean).join(', ')}{needsUpdate(row)}</span>
                    </div>
                  </div>
                </td>
                <td className={CELL}>{row.quantity !== null && <Units quantity={row.quantity} />}</td>
                <td className={CELL}>{row.quantity !== null && asset.currentPrice != null && <Amount value={asset.currentPrice} currency={asset.currency} digits={2} />}</td>
                <td className={cn(CELL, 'font-semibold')}><Amount value={row.value} currency={currency} /></td>
                <td className={CELL}>{hasGain(row) ? <><Change value={row.gain!} currency={currency} /><span className="block text-sm text-mute">{percent(row.gain! / row.cost!)}{row.isEstimate && ', estimate'}</span></> : row.value < 0 && <span className="text-mute">owed</span>}</td>
                <td className={cn(CELL, 'pr-4')}>{share(row.value / total)}</td>
              </tr>
            );
          })}
          {after > 0 && <tr aria-hidden><td colSpan={6} style={{ height: after, padding: 0 }} /></tr>}
        </tbody>
      </table>
    </div>
  );
}
