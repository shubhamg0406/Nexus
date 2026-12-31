import React, { useMemo, useState } from 'react';
import type { Asset } from '../../store/db';
import { useConnectedAccounts } from '../../store/ConnectedAccountsContext';
import { usePortfolio } from '../../store/PortfolioContext';
import type { ConnectedHolding } from '../../lib/connectedAccountsApi';
import { canHaveCost } from '../../lib/averageCost';
import { hasUnknownCost, toRows } from '../../lib/figures';
import type { Row, Valued } from '../../lib/figures';
import { describeAge } from '../../lib/freshness';
import { HIDDEN_DIGITS, useHiddenAmounts } from '../../lib/hideAmounts';
import { NOT_KNOWN, percent, share } from '../../lib/money';
import { getAssetXirr } from '../../lib/portfolioMetrics';
import type { DisplayCurrency } from '../../lib/portfolioMetrics';
import { markOf } from '../../lib/numberChecks';
import type { NumberCheck } from '../../lib/numberChecks';
import { formatPriceDate } from '../../lib/priceStatus';
import { Field, FIELD, MainButton, messageOf, PlainButton } from '../sources/parts';
import { useNumberChecks } from '../checks/useNumberChecks';
import { TaxLine } from '../tax/TaxLine';
import { TickerRepairModal } from '../TickerRepairModal';
import { Amount, Change, LINK, toneOf } from '../view/controls';
import { HoldingLogo } from '../view/HoldingLogo';
import { Sheet } from '../view/Sheet';
import type { Household } from '../view/useHousehold';

const describeAccount = ({ asset }: Row['main']) => asset.accountType?.trim() || 'Account not named';

/** Hidden with the amounts: with the price of the day, a quantity gives the value away. */
export function Units({ quantity }: { quantity: number }) {
  return useHiddenAmounts() ? <><span aria-hidden>{HIDDEN_DIGITS}</span><span className="sr-only">quantity hidden</span></> : <>{quantity.toLocaleString('en-CA', { maximumFractionDigits: 4 })}</>;
}

const PRICE_SOURCES: Record<string, string> = { yahoo: 'Yahoo Finance', alphavantage: 'Alpha Vantage', finnhub: 'Finnhub', amfi: 'AMFI', massive: 'Massive', upstox: 'Upstox', gold: 'gold price', google: 'your Google sheet' };

interface PanelProps {
  key?: React.Key;
  row: Row;
  total: number;
  currency: DisplayCurrency;
  rates: Record<string, number> | null;
  isSample: boolean;
  onClose: () => void;
  onOpen: (row: Row) => void;
  onEdit: (asset: Asset) => void;
  onOpenUpdate: () => void;
  onRepair: (asset: Asset) => void;
  onOpenAverageCost?: () => void;
  /** Numbers that look wrong, and somebody said they are right. */
  saidRight: NumberCheck[];
}

interface DetailsProps {
  /** A holding, or several accounts with the same one. null shows nothing. */
  openKey: string | null;
  onKey: (key: string | null) => void;
  household: Household;
  /** Those that count as accounts of the same holding. */
  holdings: Valued[];
  total: number;
  currency: DisplayCurrency;
  onEdit: (asset: Asset) => void;
  onOpenUpdate: () => void;
  onOpenAverageCost?: () => void;
}

/** The details that open from a row, on Home and on Holdings. */
export function HoldingDetails({ openKey, onKey, household, holdings, total, currency, onEdit, onOpenUpdate, onOpenAverageCost }: DetailsProps) {
  const { assets } = usePortfolio();
  const [repairId, setRepairId] = useState<string | null>(null);
  const { right } = useNumberChecks(household);
  // Looked up again each time, so it follows a price check or an edit.
  const row = useMemo(() => {
    if (!openKey) return null;
    const single = household.all.find(({ asset }) => asset.id === openKey);
    return single ? toRows([single], false)[0] : toRows(holdings, true).find(({ key }) => key === openKey) ?? null;
  }, [openKey, household.all, holdings]);
  return (
    <>
      {row && (
        <HoldingPanel
          key={openKey} row={row} total={total} currency={currency} rates={household.rates} isSample={household.isSample} onClose={() => onKey(null)}
          onOpen={(item) => onKey(item.main.asset.id)} onEdit={(asset) => { onKey(null); onEdit(asset); }} onOpenUpdate={onOpenUpdate} onRepair={(asset) => { onKey(null); setRepairId(asset.id); }} onOpenAverageCost={onOpenAverageCost} saidRight={right.filter(({ holding }) => row.items.length === 1 && holding.asset.id === row.main.asset.id)}
        />
      )}
      <TickerRepairModal asset={assets.find(({ id }) => id === repairId)} open={repairId !== null} onOpenChange={(open) => { if (!open) setRepairId(null); }} />
    </>
  );
}

/** Everything about one holding, and what can be done with it. */
function HoldingPanel({ row, total, currency, rates, isSample, onClose, onOpen, onEdit, onOpenUpdate, onRepair, onOpenAverageCost, saidRight }: PanelProps) {
  const { removeAsset, duplicateAsset, refreshAsset, sayNumberIsRight } = usePortfolio();
  const { upstoxHoldings } = useConnectedAccounts();
  const [isDeleting, setIsDeleting] = useState(false);
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  const { main, priced, items } = row;
  const { asset } = main;
  const isOne = items.length === 1;
  const native = asset.currency;
  const isPriced = asset.autoUpdate && (Boolean(asset.ticker?.trim()) || asset.assetClass === 'Gold');
  const canChange = isOne && !asset.sourceManaged && !isSample;
  // Typed in here, so it is updated here. The rest comes from a file or a connection.
  const isByHand = !asset.autoUpdate;
  const yearly = isOne ? getAssetXirr(asset, native, rates) : null;
  const priceDay = formatPriceDate(priced.asset);

  const run = async (name: string, action: () => Promise<void>, done?: string) => {
    setBusy(name);
    setNote('');
    try {
      await action();
      if (done) setNote(done);
      else onClose();
    } catch (error) {
      setNote(messageOf(error));
    } finally {
      setBusy('');
    }
  };

  const facts: Array<[string, React.ReactNode]> = [];
  if (row.quantity !== null) facts.push(['Quantity', <Units quantity={row.quantity} />]);
  if (row.quantity !== null && priced.asset.currentPrice != null) facts.push(['Price', <><Amount value={priced.asset.currentPrice} currency={native} digits={2} />{priceDay && <Small>{priceDay}{priced.asset.priceProvider ? `, ${PRICE_SOURCES[priced.asset.priceProvider] ?? priced.asset.priceProvider}` : ''}</Small>}</>]);
  if (row.dayShare !== null) facts.push(['Last change', <span className={toneOf(row.dayShare * 100)}>{percent(row.dayShare, 2)}</span>]);
  if (row.cost !== null) {
    const paid = items.reduce((sum, item) => sum + (item.cost === null ? 0 : item.asset.costBasis), 0);
    const estimate = row.isEstimate && <Small>Estimate, because the units changed</Small>;
    facts.push(['Paid', <><Amount value={paid} currency={native} digits={2} />{estimate}</>]);
    if (row.quantity) facts.push(['Average cost', <><Amount value={items.reduce((sum, item) => sum + item.asset.costBasis, 0) / row.quantity} currency={native} digits={2} />{row.isEstimate && <Small>Estimate</Small>}</>]);
  }
  else if (items.some(hasUnknownCost)) facts.push(['Paid', NOT_KNOWN]);
  if (row.gain !== null) facts.push(['Since you bought', <><Change value={row.gain} currency={currency} digits={2} /><Small>{percent(row.gain / row.cost!)}{row.isEstimate && ', estimate'}</Small></>]);
  if (yearly !== null) facts.push(['Gain per year', <>{percent(yearly)}<Small>Estimate from one purchase date</Small></>]);
  facts.push(['Share of the list', share(row.value / total)]);
  if (isOne) {
    facts.push(['Person', main.person], ['Type', main.className]);
    if (asset.accountType) facts.push(['Account', asset.accountType]);
    facts.push(['Place', main.platform], ['Country', main.country]);
    facts.push(['Quantity or balance', <span className={main.isOld ? 'font-semibold text-warn' : ''}>{describeAge(main.updatedAt)}</span>]);
    if (asset.purchaseDate) facts.push(['Bought', asset.purchaseDate]);
    if (asset.sourceManaged) facts.push(['Kept up to date by', asset.connectedProvider === 'splitwise' ? 'Splitwise' : 'Upstox']);
    else if (!asset.autoUpdate) facts.push(['Price', 'Updated by hand']);
    if (asset.hiddenFromDashboard) facts.push(['Net worth', 'Not counted']);
  }

  return (
    <Sheet
      logo={<HoldingLogo asset={asset} />} title={asset.name} detail={[asset.ticker, main.className, isOne ? null : `${items.length} accounts`].filter(Boolean).join(', ') || undefined} onClose={onClose}
      footer={canChange ? (isDeleting ? (
        <div>
          <p className="mb-2">Delete {asset.name} from Nexus? This cannot be undone.</p>
          <div className="flex gap-2">
            <PlainButton className="flex-1 border-loss text-base text-loss" disabled={busy !== ''} onClick={() => void run('delete', () => removeAsset(asset.id))}>Delete</PlainButton>
            <PlainButton className="flex-1 text-base" onClick={() => setIsDeleting(false)}>Keep it</PlainButton>
          </div>
        </div>
      ) : (
        <div className="flex gap-2.5">
          {isByHand ? <PlainButton className="h-12 flex-1 text-base" onClick={onClose}>Close</PlainButton> : <PlainButton className="h-12 flex-1 text-base" onClick={() => onEdit(asset)}>Edit</PlainButton>}
          <MainButton className="h-12 flex-1 text-base" onClick={() => (isByHand ? onEdit(asset) : onOpenUpdate())}>Update</MainButton>
        </div>
      )) : undefined}
    >
      <p className="text-[34px] font-title leading-tight tracking-[-0.02em]"><Amount value={row.value} currency={currency} digits={2} /></p>
      {native !== currency && <p className="text-mute"><Amount value={row.native} currency={native} digits={2} /></p>}
      {items.map(({ asset: item, price }) => price.problem && <p key={item.id} className="mt-2 text-warn">{price.problem.title}{isOne ? '' : `, ${item.owner}`}</p>)}
      {note && <p role="status" className="mt-2">{note}</p>}

      <dl className="mt-4 divide-y divide-line border-y border-line">
        {facts.map(([name, value], index) => <div key={index} className="flex justify-between gap-6 py-2.5"><dt className="shrink-0 text-mute">{name}</dt><dd className="min-w-0 break-words text-right">{value}</dd></div>)}
      </dl>
      {isOne && !isSample && onOpenAverageCost && canHaveCost(asset) && <TaxLine asset={asset} onOpen={onOpenAverageCost} />}
      {saidRight.map((check) => (
        <p key={check.key} className="mt-3 flex flex-wrap items-center gap-x-3 text-mute">
          {check.title}. You said this is right.
          <button type="button" className={LINK} disabled={busy !== ''} onClick={() => void run('check', () => sayNumberIsRight(markOf(check), false), 'It is under “Numbers to check” on Home again.')}>Check again</button>
        </p>
      ))}
      {isOne && asset.comments?.trim() && <section className="mt-4"><h3 className="font-semibold">Notes</h3><p className="mt-1 whitespace-pre-wrap break-words">{asset.comments}</p></section>}

      {!isOne && (
        <section className="mt-5">
          <h3 className="font-semibold">Accounts</h3>
          <ul className="mt-1 divide-y divide-line">
            {toRows(items, false).map((item) => (
              <li key={item.key}>
                <button type="button" onClick={() => onOpen(item)} className="flex min-h-14 w-full items-center justify-between gap-4 py-2 text-left hover:underline">
                  <span className="min-w-0"><span className="block break-words">{item.main.person}, {describeAccount(item.main)}</span><span className="block text-[15px] text-mute">{item.main.platform}{item.quantity !== null && <>, <Units quantity={item.quantity} /> units</>}</span><span className={`block text-[15px] ${item.isOld ? 'font-semibold text-warn' : 'text-mute'}`}>{describeAge(item.updatedAt)}</span></span>
                  <span className="font-semibold"><Amount value={item.value} currency={currency} /></span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {canChange && (
        <div className="mt-4 flex flex-col items-start">
          {isPriced && <button type="button" className={LINK} disabled={busy !== ''} onClick={() => void run('refresh', () => refreshAsset(asset.id), 'Price checked.')}>{busy === 'refresh' ? 'Checking the price…' : 'Check the price now'}</button>}
          {asset.autoUpdate && <button type="button" className={LINK} onClick={() => onRepair(asset)}>{main.price.problem?.fix ?? (asset.ticker ? 'Change ticker or price source' : 'Price settings')}</button>}
          <button type="button" className={LINK} disabled={busy !== ''} onClick={() => void run('copy', () => duplicateAsset(asset.id))}>Duplicate</button>
          <button type="button" className={`${LINK} text-loss`} onClick={() => setIsDeleting(true)}>Delete</button>
        </div>
      )}
      {isOne && asset.sourceManaged && asset.connectedProvider === 'splitwise' && !isSample && (
        <button type="button" className={`${LINK} mt-4`} disabled={busy !== ''} onClick={() => void run('refresh', () => refreshAsset(asset.id), 'Balance checked.')}>Check the balance now</button>
      )}
      {isOne && !isSample && upstoxHoldings.some(({ id }) => id === asset.connectedHoldingId) && <Correction key={asset.id} holding={upstoxHoldings.find(({ id }) => id === asset.connectedHoldingId)!} />}
    </Sheet>
  );
}

/** Upstox decides the numbers. The name and the note are the person's own. */
function Correction({ holding }: { key?: React.Key; holding: ConnectedHolding }) {
  const { saveUpstoxOverride } = useConnectedAccounts();
  const [isOpen, setIsOpen] = useState(false);
  const [name, setName] = useState(holding.override?.customLabel ?? '');
  const [notes, setNotes] = useState(holding.override?.notes ?? '');
  const [message, setMessage] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  if (!isOpen) return <button type="button" className={`${LINK} mt-4`} onClick={() => setIsOpen(true)}>Change its name or note</button>;
  const save = async () => {
    setIsSaving(true);
    try {
      await saveUpstoxOverride(holding.id, { customLabel: name.trim(), notes: notes.trim() });
      setMessage('Saved.');
    } catch (error) {
      setMessage(messageOf(error));
    } finally {
      setIsSaving(false);
    }
  };
  return (
    <form className="mt-4 space-y-3" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <Field label="Name"><input className={FIELD} placeholder={holding.securityName} value={name} onChange={(event) => setName(event.target.value)} /></Field>
      <Field label="Note"><input className={FIELD} value={notes} onChange={(event) => setNotes(event.target.value)} /></Field>
      <MainButton type="submit" disabled={isSaving}>{isSaving ? 'Saving…' : 'Save'}</MainButton>
      {message && <p role="status">{message}</p>}
    </form>
  );
}

const Small = ({ children }: { children: React.ReactNode }) => <span className="block text-[15px] text-mute">{children}</span>;
