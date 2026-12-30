import React, { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, X } from 'lucide-react';
import type { Asset } from '../../store/db';
import { usePortfolio } from '../../store/PortfolioContext';
import { useSampleMode } from '../../lib/samplePortfolio';
import { addUp, labelOf, missingRates, sortRows, splitBy, toRows, valueHoldings } from '../../lib/figures';
import type { Dimension, Row, SortKey, Totals, Valued } from '../../lib/figures';
import { filterHoldings, listChips, NO_FILTER, PRICE_LABELS, readView, saveView, SHOW_LABELS } from '../../lib/holdingsFilter';
import type { Column, HoldingsFilter, HoldingsView, PriceShow, Show } from '../../lib/holdingsFilter';
import { change, money, percent, share } from '../../lib/money';
import type { DisplayCurrency } from '../../lib/portfolioMetrics';
import { formatPriceDate } from '../../lib/priceStatus';
import { cn } from '../../lib/utils';
import { PriceFreshness } from '../PriceFreshness';
import { FIELD, MainButton, PlainButton } from '../sources/parts';
import { useSources } from '../sources/useSources';
import { TickerRepairModal } from '../TickerRepairModal';
import { CARD, Checks, CurrencyChoice, LINK, Menu, toneOf, useIsPhone } from '../view/controls';
import { Sheet } from '../view/Sheet';
import { describeAccount, formatUnits, HoldingPanel } from './HoldingPanel';
import { useWindowed } from './useWindowed';

export interface HoldingsStart { by: Dimension; label: string; people: string[] }

export interface HoldingsProps {
  key?: React.Key;
  currency: DisplayCurrency;
  onCurrency: (currency: DisplayCurrency) => void;
  /** Shown first, when opened from a part of Overview. */
  start?: HoldingsStart;
  onEditAsset: (asset: Asset) => void;
  onOpenSources: () => void;
}

const DIMENSIONS: Array<{ value: Dimension; label: string }> = [
  { value: 'person', label: 'Person' }, { value: 'country', label: 'Country' }, { value: 'class', label: 'Class' }, { value: 'platform', label: 'Platform' }, { value: 'currency', label: 'Currency' },
];
const COLUMNS: Array<{ value: Column; label: string }> = [{ value: 'quantity', label: 'Quantity' }, { value: 'price', label: 'Price' }, { value: 'gain', label: 'Gain or loss' }, { value: 'share', label: 'Share' }];
const SORTS: Array<{ value: SortKey; label: string }> = [{ value: 'value', label: 'Value' }, { value: 'name', label: 'Name' }, { value: 'gain', label: 'Gain or loss' }, { value: 'day', label: 'Change today' }, { value: 'quantity', label: 'Quantity' }];

type Line =
  | { kind: 'group'; key: string; label: string; totals: Totals; isOpen: boolean }
  | { kind: 'row'; key: string; row: Row; isOpen: boolean }
  | { kind: 'child'; key: string; row: Row };

const startFilter = (start?: HoldingsStart): HoldingsFilter => (start ? { ...NO_FILTER, only: { ...NO_FILTER.only, person: start.people, [start.by]: [start.label] } } : NO_FILTER);

export function Holdings({ currency, onCurrency, start, onEditAsset, onOpenSources }: HoldingsProps) {
  const { assets: ownAssets, rates: ownRates, isRefreshing } = usePortfolio();
  const { isSampleMode, sampleData } = useSampleMode();
  const { people } = useSources();
  const isPhone = useIsPhone();
  const [filter, setFilter] = useState(() => startFilter(start));
  const [view, setView] = useState(readView);
  const [opened, setOpened] = useState<string[]>([]);
  const [panelKey, setPanelKey] = useState<string | null>(null);
  const [showFilters, setShowFilters] = useState(false);
  const [showHidden, setShowHidden] = useState(false);
  const [repairId, setRepairId] = useState<string | null>(null);

  const assets = isSampleMode ? sampleData.assets : ownAssets;
  const rates = isSampleMode ? sampleData.rates : ownRates;
  const all = useMemo(() => valueHoldings(assets, { currency, rates, people }), [assets, currency, rates, people]);
  const counted = useMemo(() => all.filter(({ asset }) => !asset.hiddenFromDashboard), [all]);
  const hidden = useMemo(() => all.filter(({ asset }) => asset.hiddenFromDashboard), [all]);
  const usedFilter = useDeferredValue(filter);
  const shown = useMemo(() => filterHoldings(counted, usedFilter), [counted, usedFilter]);
  const totals = useMemo(() => addUp(shown), [shown]);

  useEffect(() => saveView(view), [view]);

  const lines = useMemo(() => {
    const result: Line[] = [];
    const add = (holdings: Valued[], prefix: string) => {
      for (const row of sortRows(toRows(holdings, view.isCombined), view.sort)) {
        const key = `${prefix}${row.key}`;
        const isOpen = row.items.length > 1 && opened.includes(key);
        result.push({ kind: 'row', key, row, isOpen });
        if (isOpen) for (const child of sortRows(toRows(row.items, false), view.sort)) result.push({ kind: 'child', key: `${key}/${child.key}`, row: child });
      }
    };
    const { groupBy } = view;
    if (groupBy === 'none') add(shown, '');
    else {
      const groups = new Map<string, Valued[]>();
      for (const holding of shown) {
        const label = labelOf(holding, groupBy);
        const group = groups.get(label);
        if (group) group.push(holding);
        else groups.set(label, [holding]);
      }
      const sized = [...groups].map(([label, holdings]) => ({ label, holdings, totals: addUp(holdings) })).sort((left, right) => right.totals.net - left.totals.net);
      for (const group of sized) {
        const key = `closed:${groupBy}:${group.label}`;
        const isOpen = !opened.includes(key);
        result.push({ kind: 'group', key, label: group.label, totals: group.totals, isOpen });
        if (isOpen) add(group.holdings, `${group.label}/`);
      }
    }
    return result;
  }, [shown, view, opened]);

  const chips = listChips(filter);
  const isFiltered = chips.length > 0 || filter.text.trim() !== '';
  const noRate = missingRates(shown);
  const optionsFor = (by: Dimension) => [...new Set([...splitBy(counted, by).map(({ label }) => label), ...counted.map((holding) => labelOf(holding, by))])];
  const setOnly = (by: Dimension, chosen: string[]) => setFilter({ ...filter, only: { ...filter.only, [by]: chosen } });
  const arrange = (next: Partial<HoldingsView>) => setView({ ...view, ...next });
  const sortBy = (by: SortKey) => arrange({ sort: { by, isDown: view.sort.by === by ? !view.sort.isDown : by !== 'name' } });
  const toggle = (key: string) => setOpened(opened.includes(key) ? opened.filter((other) => other !== key) : [...opened, key]);

  // Looked up again each time, so the panel follows a price check or an edit.
  const panelRow = useMemo(() => {
    if (!panelKey) return null;
    const single = all.find(({ asset }) => asset.id === panelKey);
    return single ? toRows([single], false)[0] : toRows(shown, true).find(({ key }) => key === panelKey) ?? null;
  }, [panelKey, all, shown]);
  const openPanel = (row: Row) => setPanelKey(row.items.length === 1 ? row.main.asset.id : row.key);

  if (all.length === 0) {
    return (
      <div className="mx-auto max-w-md py-16 text-center sm:py-24">
        <h2 className="text-2xl font-semibold tracking-tight">No holdings yet</h2>
        <p className="mt-2 text-mute">Upload your spreadsheet or add a platform, and they are listed here.</p>
        <MainButton className="mt-6 h-12 px-8 text-base" onClick={onOpenSources}>Bring in holdings</MainButton>
      </div>
    );
  }

  const amounts = (
    <div className="space-y-3">
      <Range label={`Value in ${currency}`} from={filter.valueFrom} to={filter.valueTo} onChange={(valueFrom, valueTo) => setFilter({ ...filter, valueFrom, valueTo })} />
      <Range label={`Gain or loss in ${currency}`} from={filter.gainFrom} to={filter.gainTo} onChange={(gainFrom, gainTo) => setFilter({ ...filter, gainFrom, gainTo })} />
    </div>
  );
  const more = (
    <>
      <Pick<Show> label="Show" options={SHOW_LABELS} value={filter.show} onChange={(show) => setFilter({ ...filter, show })} />
      <Pick<PriceShow> label="Price" options={PRICE_LABELS} value={filter.prices} onChange={(prices) => setFilter({ ...filter, prices })} />
      <Checks options={['With notes']} chosen={filter.hasNotes ? ['With notes'] : []} onChange={(chosen) => setFilter({ ...filter, hasNotes: chosen.length > 0 })} />
      {amounts}
    </>
  );
  const listProps = { lines, currency, total: totals.assets, onOpen: openPanel, onToggle: toggle };

  return (
    <div>
      <h1 className="sr-only">Holdings</h1>
      <div className="flex flex-wrap items-center gap-2">
        <input type="search" aria-label="Search holdings" placeholder={isPhone ? 'Search' : 'Search name, ticker, account or note'} value={filter.text} onChange={(event) => setFilter({ ...filter, text: event.target.value })} className="h-11 min-w-0 flex-1 rounded-xl border border-line bg-card px-4 text-base placeholder:text-mute md:max-w-sm" />
        {isPhone ? (
          <PlainButton className={cn('rounded-xl border-line bg-card px-4 text-base', chips.length > 0 && 'border-action text-link')} onClick={() => setShowFilters(true)}>{chips.length ? `Filters (${chips.length})` : 'Filters'}</PlainButton>
        ) : (
          <>
            {DIMENSIONS.filter(({ value }) => value !== 'currency').map(({ value, label }) => {
              const options = optionsFor(value);
              return options.length > 1 && <Menu key={value} label={label} isActive={filter.only[value].length > 0}><Checks options={options} chosen={filter.only[value]} onChange={(chosen) => setOnly(value, chosen)} /></Menu>;
            })}
            <Menu label="More" name="More filters" isActive={filter.show !== 'all' || filter.prices !== 'all' || filter.hasNotes || Boolean(filter.valueFrom || filter.valueTo || filter.gainFrom || filter.gainTo) || filter.only.currency.length > 0}>
              <div className="space-y-3 p-2">
                {more}
                {optionsFor('currency').length > 1 && <div><p className="text-mute">Currency</p><Checks options={optionsFor('currency')} chosen={filter.only.currency} onChange={(chosen) => setOnly('currency', chosen)} /></div>}
              </div>
            </Menu>
          </>
        )}
      </div>

      {chips.length > 0 && (
        <ul aria-label="Filters that are on" className="mt-3 flex flex-wrap gap-2">
          {chips.map((chip) => (
            <li key={chip.label}><button type="button" onClick={() => setFilter(chip.without)} aria-label={`Remove filter ${chip.label}`} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-soft px-3 font-medium text-link md:min-h-9">{chip.label}<X aria-hidden className="h-4 w-4" /></button></li>
          ))}
          <li><button type="button" className="min-h-11 px-2 font-semibold text-link hover:underline md:min-h-9" onClick={() => setFilter(NO_FILTER)}>Clear filters</button></li>
        </ul>
      )}

      <div className="my-3 flex flex-wrap items-center justify-between gap-2">
        {isSampleMode ? <p className="text-mute">Sample with made-up holdings</p> : <PriceFreshness onEditAsset={onEditAsset} />}
        <div className="flex flex-wrap items-center gap-2">
          {!isPhone && (
            <>
              <Menu label={view.groupBy === 'none' ? 'Group' : `By ${DIMENSIONS.find(({ value }) => value === view.groupBy)!.label.toLowerCase()}`} isActive={view.groupBy !== 'none'} align="right">
                <Pick<Dimension | 'none'> label="Group by" options={{ none: 'No groups', ...Object.fromEntries(DIMENSIONS.map(({ value, label }) => [value, label])) } as Record<Dimension | 'none', string>} value={view.groupBy} onChange={(groupBy) => arrange({ groupBy })} />
              </Menu>
              <Menu label="View" align="right">
                <Checks options={['Combine the same holding']} chosen={view.isCombined ? ['Combine the same holding'] : []} onChange={(chosen) => arrange({ isCombined: chosen.length > 0 })} />
                <p className="mt-1 border-t border-line px-2 pt-2 text-mute">Columns</p>
                <Checks options={COLUMNS.map(({ label }) => label)} chosen={COLUMNS.filter(({ value }) => !view.hidden.includes(value)).map(({ label }) => label)} onChange={(chosen) => arrange({ hidden: COLUMNS.filter(({ label }) => !chosen.includes(label)).map(({ value }) => value) })} />
              </Menu>
            </>
          )}
          <CurrencyChoice value={currency} onChange={onCurrency} />
        </div>
      </div>
      {noRate.length > 0 && <p role="status" className="mb-3 text-warn">No exchange rate for {noRate.join(' or ')} right now, so totals that need it are not shown.</p>}

      {isPhone && (
        <div className="mb-3 flex items-baseline justify-between gap-3 px-1">
          <span className="text-mute">{shown.length === 1 ? '1 holding' : `${shown.length} holdings`}</span>
          <strong aria-label="Total value" className="text-xl font-semibold">{money(totals.net, currency)}</strong>
        </div>
      )}
      {shown.length === 0 ? (
        <div className={cn(CARD, 'px-5 py-10 text-center')}>
          <p>Nothing matches.</p>
          {isFiltered && <button type="button" className={LINK} onClick={() => setFilter(NO_FILTER)}>Clear search and filters</button>}
        </div>
      ) : isPhone ? <PhoneList {...listProps} /> : <HoldingsTable {...listProps} view={view} totals={totals} onSort={sortBy} />}
      <Legend holdings={shown} />

      {hidden.length > 0 && (
        <div className="mt-4">
          <button type="button" className={LINK} aria-expanded={showHidden} onClick={() => setShowHidden(!showHidden)}>{hidden.length === 1 ? '1 holding is' : `${hidden.length} holdings are`} not counted in net worth. {showHidden ? 'Hide' : 'Show'}</button>
          {showHidden && (
            <ul className={cn(CARD, 'divide-y divide-line')}>
              {hidden.map((holding) => (
                <li key={holding.asset.id}><button type="button" onClick={() => setPanelKey(holding.asset.id)} className="flex min-h-14 w-full items-center justify-between gap-4 px-4 py-2 text-left hover:bg-page"><span className="min-w-0"><span className="block truncate">{holding.asset.name}</span><span className="block truncate text-[15px] text-mute">{holding.person}</span></span><span>{money(holding.value, currency)}</span></button></li>
              ))}
            </ul>
          )}
        </div>
      )}

      {showFilters && (
        <Sheet title="Filters" onClose={() => setShowFilters(false)} footer={<div className="flex gap-2"><PlainButton className="flex-1 text-base" onClick={() => setFilter({ ...NO_FILTER, text: filter.text })}>Clear</PlainButton><MainButton className="flex-1 text-base" onClick={() => setShowFilters(false)}>Show {shown.length}</MainButton></div>}>
          <div className="space-y-4">
            <Pick<SortKey> label="Sort by" options={Object.fromEntries(SORTS.map(({ value, label }) => [value, label])) as Record<SortKey, string>} value={view.sort.by} onChange={(by) => arrange({ sort: { by, isDown: by !== 'name' } })} />
            <Pick<Dimension | 'none'> label="Group by" options={{ none: 'No groups', ...Object.fromEntries(DIMENSIONS.map(({ value, label }) => [value, label])) } as Record<Dimension | 'none', string>} value={view.groupBy} onChange={(groupBy) => arrange({ groupBy })} />
            <Checks options={['Smallest first', 'Combine the same holding']} chosen={[...(view.sort.isDown ? [] : ['Smallest first']), ...(view.isCombined ? ['Combine the same holding'] : [])]} onChange={(chosen) => arrange({ isCombined: chosen.includes('Combine the same holding'), sort: { ...view.sort, isDown: !chosen.includes('Smallest first') } })} />
            {DIMENSIONS.map(({ value, label }) => {
              const options = optionsFor(value);
              return options.length > 1 && (
                <details key={value} className="border-t border-line pt-2" open={filter.only[value].length > 0}>
                  <summary className="flex min-h-11 cursor-pointer items-center justify-between font-medium">{label}<ChevronDown aria-hidden className="h-5 w-5 text-mute" /></summary>
                  <Checks options={options} chosen={filter.only[value]} onChange={(chosen) => setOnly(value, chosen)} />
                </details>
              );
            })}
            <div className="space-y-3 border-t border-line pt-4">{more}</div>
          </div>
        </Sheet>
      )}
      {panelRow && (
        <HoldingPanel
          key={panelKey} row={panelRow} total={totals.assets} currency={currency} rates={rates} isSample={isSampleMode} onClose={() => setPanelKey(null)} onOpen={openPanel}
          onEdit={(asset) => { setPanelKey(null); onEditAsset(asset); }} onRepair={(asset) => { setPanelKey(null); setRepairId(asset.id); }}
        />
      )}
      <TickerRepairModal asset={ownAssets.find(({ id }) => id === repairId)} open={repairId !== null} onOpenChange={(open) => { if (!open) setRepairId(null); }} />
      {isRefreshing && <p role="status" className="sr-only">Updating prices</p>}
    </div>
  );
}

function Pick<T extends string>({ label, options, value, onChange }: { label: string; options: Record<T, string>; value: T; onChange: (value: T) => void }) {
  return (
    <label className="block text-mute">{label}
      <select className={cn(FIELD, 'mt-1 border-line bg-card text-base text-ink sm:text-base')} value={value} onChange={(event) => onChange(event.target.value as T)}>
        {(Object.keys(options) as T[]).map((key) => <option key={key} value={key}>{options[key]}</option>)}
      </select>
    </label>
  );
}

function Range({ label, from, to, onChange }: { label: string; from: string; to: string; onChange: (from: string, to: string) => void }) {
  const field = cn(FIELD, 'border-line bg-card text-base text-ink sm:text-base');
  return (
    <fieldset>
      <legend className="mb-1 text-mute">{label}</legend>
      <div className="flex gap-2">
        <input aria-label={`${label}, from`} inputMode="decimal" placeholder="From" className={field} value={from} onChange={(event) => onChange(event.target.value, to)} />
        <input aria-label={`${label}, to`} inputMode="decimal" placeholder="To" className={field} value={to} onChange={(event) => onChange(from, event.target.value)} />
      </div>
    </fieldset>
  );
}

const isOld = ({ price }: Valued) => price.state === 'older' || price.state === 'attention';
const isByHand = ({ price }: Valued) => price.state === 'manual';

/** Orange: the price is out of date. Hollow: somebody types the value. */
function Mark({ row }: { row: Row }) {
  if (row.items.some(isOld)) return <span role="img" aria-label="Price out of date" className="h-2 w-2 shrink-0 rounded-full bg-dot" />;
  if (row.items.every(isByHand)) return <span role="img" aria-label="Updated by hand" className="h-2 w-2 shrink-0 rounded-full border-[1.5px] border-mute" />;
  return null;
}

function Legend({ holdings }: { holdings: Valued[] }) {
  if (!holdings.some((holding) => isOld(holding) || isByHand(holding))) return null;
  return (
    <p className="mt-3 flex flex-wrap gap-x-5 px-1 text-[15px] text-mute">
      {holdings.some(isOld) && <span className="inline-flex items-center gap-2"><span aria-hidden className="h-2 w-2 rounded-full bg-dot" />Price out of date</span>}
      {holdings.some(isByHand) && <span className="inline-flex items-center gap-2"><span aria-hidden className="h-2 w-2 rounded-full border-[1.5px] border-mute" />Updated by hand</span>}
    </p>
  );
}

const describePlace = (row: Row) => {
  if (row.items.length > 1) return `${row.items.length} accounts`;
  return [row.main.person, describeAccount(row.main), row.main.asset.holdingPlatform?.trim() ? row.main.platform : ''].filter(Boolean).join(' · ');
};

interface ListProps {
  lines: Line[];
  currency: DisplayCurrency;
  total: number;
  onOpen: (row: Row) => void;
  onToggle: (key: string) => void;
}

const ROW = 60;
const CELL = 'h-[60px] px-3 text-right align-middle';

function HoldingsTable({ lines, currency, total, onOpen, onToggle, view, totals, onSort }: ListProps & { view: HoldingsView; totals: Totals; onSort: (by: SortKey) => void }) {
  const { ref, start, end, before, after } = useWindowed(lines.length, ROW);
  const has = (column: Column) => !view.hidden.includes(column);
  const columns = 2 + COLUMNS.filter(({ value }) => has(value)).length;
  const head = (by: SortKey, label: string, className = '') => {
    const isOn = view.sort.by === by;
    return (
      <th scope="col" aria-sort={isOn ? (view.sort.isDown ? 'descending' : 'ascending') : 'none'} className={cn('border-b border-line px-1 font-medium', by === 'name' ? 'text-left' : 'text-right', className)}>
        <button type="button" onClick={() => onSort(by)} className={cn('inline-flex min-h-11 items-center gap-1 rounded-lg px-2 hover:text-ink', isOn && 'font-semibold text-ink')}>{label}{isOn && (view.sort.isDown ? <ArrowDown aria-hidden className="h-4 w-4" /> : <ArrowUp aria-hidden className="h-4 w-4" />)}</button>
      </th>
    );
  };
  return (
    <div className={cn(CARD, 'overflow-clip')}>
      <table className="w-full table-fixed border-separate border-spacing-0" aria-rowcount={lines.length + 2}>
        <colgroup><col />{has('quantity') && <col className="w-[11%]" />}{has('price') && <col className="w-[15%]" />}<col className="w-[17%]" />{has('gain') && <col className="w-[16%]" />}{has('share') && <col className="w-[9%]" />}</colgroup>
        <thead className="sticky top-16 z-10 bg-card text-[15px] text-mute">
          <tr>
            {head('name', 'Holding', 'pl-3')}
            {has('quantity') && head('quantity', 'Quantity')}
            {has('price') && head('day', 'Price, change')}
            {head('value', `Value, ${currency}`)}
            {has('gain') && head('gain', 'Gain or loss')}
            {has('share') && <th scope="col" className="border-b border-line px-3 pr-5 text-right font-medium">Share</th>}
          </tr>
        </thead>
        <tbody ref={ref}>
          {before > 0 && <tr aria-hidden><td colSpan={columns} style={{ height: before, padding: 0 }} /></tr>}
          {lines.slice(start, end).map((line, index) => {
            const edge = start + index > 0 && 'border-t border-line';
            if (line.kind === 'group') {
              return (
                <tr key={line.key} aria-rowindex={start + index + 2} className="bg-page">
                  <th scope="rowgroup" colSpan={1 + Number(has('quantity')) + Number(has('price'))} className={cn('h-[60px] truncate px-5 text-left font-semibold', edge)}><GroupButton line={line} onToggle={onToggle} /></th>
                  <td className={cn(CELL, edge, 'font-semibold')}>{money(line.totals.net, currency)}</td>
                  {has('gain') && <td className={cn(CELL, edge, toneOf(line.totals.gain))}>{Math.abs(line.totals.gain) >= 0.5 ? change(line.totals.gain, currency) : '–'}</td>}
                  {has('share') && <td className={cn(CELL, edge, 'pr-5')}>{share(line.totals.net / total)}</td>}
                </tr>
              );
            }
            const { row } = line;
            const { asset } = row.priced;
            const isChild = line.kind === 'child';
            return (
              <tr key={line.key} aria-rowindex={start + index + 2} className={cn('group cursor-pointer hover:bg-page', isChild && 'bg-page')} onClick={() => onOpen(row)}>
                <td className={cn('h-[60px] pr-3', isChild ? 'pl-14' : 'pl-5', edge)}>
                  <div className="flex items-center gap-1.5">
                    {line.kind === 'row' && row.items.length > 1 && (
                      <button type="button" aria-expanded={line.isOpen} aria-label={`Accounts with ${row.main.asset.name}`} onClick={(event) => { event.stopPropagation(); onToggle(line.key); }} className="-ml-3 flex h-10 w-8 shrink-0 items-center justify-center rounded-lg text-mute hover:text-ink"><ChevronRight aria-hidden className={cn('h-4 w-4', line.isOpen && 'rotate-90')} /></button>
                    )}
                    <div className="min-w-0">
                      <span className="flex items-center gap-2"><button type="button" onClick={(event) => { event.stopPropagation(); onOpen(row); }} className="truncate text-left font-medium group-hover:underline">{isChild ? `${row.main.person}, ${describeAccount(row.main)}` : row.main.asset.name}</button><Mark row={row} /></span>
                      <span className="block truncate text-[15px] text-mute">{isChild ? row.main.platform : [row.main.asset.ticker, describePlace(row)].filter(Boolean).join(' · ')}</span>
                    </div>
                  </div>
                </td>
                {has('quantity') && <td className={cn(CELL, edge)}>{row.quantity === null ? '' : formatUnits(row.quantity)}</td>}
                {has('price') && (
                  <td className={cn(CELL, edge)}>
                    {row.quantity !== null && asset.currentPrice != null && <>{money(asset.currentPrice, asset.currency, 2)}<PriceNote row={row} /></>}
                  </td>
                )}
                <td className={cn(CELL, edge)}><span className="font-semibold">{money(row.value, currency)}</span>{asset.currency !== currency && <span className="block text-[15px] text-mute">{money(row.native, asset.currency)}</span>}</td>
                {has('gain') && <td className={cn(CELL, edge)}><Gain row={row} currency={currency} /></td>}
                {has('share') && <td className={cn(CELL, edge, 'pr-5')}>{share(row.value / total)}</td>}
              </tr>
            );
          })}
          {after > 0 && <tr aria-hidden><td colSpan={columns} style={{ height: after, padding: 0 }} /></tr>}
        </tbody>
        <tfoot>
          <tr className="font-semibold">
            <th scope="row" className="h-16 border-t border-line pl-5 text-left font-semibold">Total, {totals.count === 1 ? '1 holding' : `${totals.count} holdings`}</th>
            {has('quantity') && <td className="border-t border-line" />}
            {has('price') && <td className="border-t border-line" />}
            <td aria-label="Total value" title={money(totals.net, currency, 2)} className="border-t border-line px-3 text-right">{money(totals.net, currency)}</td>
            {has('gain') && <td className="border-t border-line px-3 text-right">{totals.withCost ? <><span className={toneOf(totals.gain)}>{change(totals.gain, currency)}</span><span className="block text-[15px] font-normal text-mute">{percent(totals.gain / totals.cost)}</span></> : '–'}</td>}
            {has('share') && <td className="border-t border-line px-3 pr-5" />}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function GroupButton({ line, onToggle }: { line: Line & { kind: 'group' }; onToggle: (key: string) => void }) {
  return (
    <button type="button" aria-expanded={line.isOpen} onClick={() => onToggle(line.key)} className="-ml-2 flex min-h-11 max-w-full items-center gap-1.5 rounded-lg pr-2 text-left">
      <ChevronRight aria-hidden className={cn('h-4 w-4 shrink-0 text-mute', line.isOpen && 'rotate-90')} /><span className="truncate">{line.label}</span> <span className="font-normal text-mute">{line.totals.count}</span>
    </button>
  );
}

function PriceNote({ row }: { row: Row }) {
  if (isOld(row.priced)) return <span className="block text-[15px] text-warn">{formatPriceDate(row.priced.asset) ?? 'No date'}</span>;
  if (row.dayShare === null) return null;
  return <span className={cn('block text-[15px]', toneOf(row.dayShare * 100) || 'text-mute')}>{percent(row.dayShare, 2)}</span>;
}

function Gain({ row, currency }: { row: Row; currency: DisplayCurrency }) {
  // Money in a bank has neither: nothing was gained, and nothing could be.
  if (row.gain === null || (row.items.every(isByHand) && Math.abs(row.gain) < 0.005)) return <span className="text-mute">–</span>;
  return <span className={toneOf(row.gain)}>{change(row.gain, currency)}<span className="block text-[15px]">{percent(row.gain / row.cost!)}</span></span>;
}

const PHONE_ROW = 68;

function PhoneList({ lines, currency, onOpen, onToggle }: ListProps) {
  const { ref, start, end, before, after } = useWindowed(lines.length, PHONE_ROW);
  return (
    <ul ref={ref} className={cn(CARD, 'overflow-clip')} style={{ paddingTop: before, paddingBottom: after }}>
      {lines.slice(start, end).map((line, index) => {
        const edge = start + index > 0 && 'border-t border-line';
        if (line.kind === 'group') return <li key={line.key} className={cn('flex h-[68px] items-center justify-between gap-3 bg-page px-4 font-semibold', edge)}><h2 className="min-w-0"><GroupButton line={line} onToggle={onToggle} /></h2><span>{money(line.totals.net, currency)}</span></li>;
        const { row } = line;
        const isChild = line.kind === 'child';
        const hasGain = row.gain !== null && !(row.items.every(isByHand) && Math.abs(row.gain) < 0.005);
        return (
          <li key={line.key} className={cn('flex h-[68px] items-stretch', isChild && 'bg-page pl-6', edge)}>
            <button type="button" onClick={() => onOpen(row)} className="flex min-w-0 flex-1 items-center justify-between gap-3 py-2 pl-4 pr-4 text-left">
              <span className="min-w-0"><span className="flex items-center gap-2"><span className="truncate font-medium">{isChild ? `${row.main.person}, ${describeAccount(row.main)}` : row.main.asset.name}</span><Mark row={row} /></span><span className="block truncate text-[15px] text-mute">{isChild ? row.main.platform : describePlace(row)}</span></span>
              <span className="shrink-0 text-right"><span className="block font-semibold">{money(row.value, currency)}</span>{hasGain && <span className={cn('block text-[15px]', toneOf(row.gain))}>{percent(row.gain! / row.cost!)}</span>}</span>
            </button>
            {line.kind === 'row' && row.items.length > 1 && <button type="button" aria-expanded={line.isOpen} aria-label={`Accounts with ${row.main.asset.name}`} onClick={() => onToggle(line.key)} className="-ml-2 flex w-11 items-center justify-center text-mute"><ChevronRight aria-hidden className={cn('h-5 w-5', line.isOpen && 'rotate-90')} /></button>}
          </li>
        );
      })}
    </ul>
  );
}
