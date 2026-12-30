import React, { useState } from 'react';
import type { Asset } from '../../store/db';
import { usePortfolio } from '../../store/PortfolioContext';
import { toRows } from '../../lib/figures';
import type { Row } from '../../lib/figures';
import { change, money, percent, share } from '../../lib/money';
import { getAssetXirr } from '../../lib/portfolioMetrics';
import type { DisplayCurrency } from '../../lib/portfolioMetrics';
import { formatPriceDate } from '../../lib/priceStatus';
import { MainButton, messageOf, PlainButton } from '../sources/parts';
import { LINK, toneOf } from '../view/controls';
import { Sheet } from '../view/Sheet';

export const describeAccount = ({ asset, className }: Row['main']) => asset.accountType?.trim() || className;
export const formatUnits = (quantity: number) => quantity.toLocaleString('en-CA', { maximumFractionDigits: 4 });

const PRICE_SOURCES: Record<string, string> = { yahoo: 'Yahoo Finance', alphavantage: 'Alpha Vantage', finnhub: 'Finnhub', amfi: 'AMFI', massive: 'Massive', upstox: 'Upstox', gold: 'gold price', google: 'your Google sheet' };

export interface PanelProps {
  key?: React.Key;
  row: Row;
  total: number;
  currency: DisplayCurrency;
  rates: Record<string, number> | null;
  isSample: boolean;
  onClose: () => void;
  onOpen: (row: Row) => void;
  onEdit: (asset: Asset) => void;
  onRepair: (asset: Asset) => void;
}

/** Everything about one holding, and what can be done with it. */
export function HoldingPanel({ row, total, currency, rates, isSample, onClose, onOpen, onEdit, onRepair }: PanelProps) {
  const { removeAsset, duplicateAsset, refreshAsset } = usePortfolio();
  const [isDeleting, setIsDeleting] = useState(false);
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  const { main, priced, items } = row;
  const { asset } = main;
  const isOne = items.length === 1;
  const native = asset.currency;
  const isPriced = asset.autoUpdate && (Boolean(asset.ticker?.trim()) || asset.assetClass === 'Gold');
  const canChange = isOne && !asset.sourceManaged && !isSample;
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
  if (row.quantity !== null) facts.push(['Quantity', formatUnits(row.quantity)]);
  if (row.quantity !== null && priced.asset.currentPrice != null) facts.push(['Price', <>{money(priced.asset.currentPrice, native, 2)}{priceDay && <Small>{priceDay}{priced.asset.priceProvider ? `, ${PRICE_SOURCES[priced.asset.priceProvider] ?? priced.asset.priceProvider}` : ''}</Small>}</>]);
  if (row.dayShare !== null) facts.push(['Last change', <span className={toneOf(row.dayShare * 100)}>{percent(row.dayShare, 2)}</span>]);
  if (row.cost !== null) {
    const paid = items.reduce((sum, item) => sum + (item.cost === null ? 0 : item.asset.costBasis), 0);
    facts.push(['Paid', money(paid, native, 2)]);
    if (row.quantity) facts.push(['Average cost', money(items.reduce((sum, item) => sum + item.asset.costBasis, 0) / row.quantity, native, 2)]);
  }
  if (row.gain !== null) facts.push(['Gain or loss', <span className={toneOf(row.gain)}>{change(row.gain, currency, 2)}<Small>{percent(row.gain / row.cost!)}</Small></span>]);
  if (yearly !== null) facts.push(['Gain per year', <>{percent(yearly)}<Small>Estimate from one purchase date</Small></>]);
  facts.push(['Share of the list', share(row.value / total)]);
  if (isOne) {
    facts.push(['Person', main.person], ['Class', main.className]);
    if (asset.accountType) facts.push(['Account', asset.accountType]);
    facts.push(['Platform', main.platform], ['Country', main.country]);
    if (asset.purchaseDate) facts.push(['Bought', asset.purchaseDate]);
    if (asset.sourceManaged) facts.push(['Kept up to date by', asset.connectedProvider === 'splitwise' ? 'Splitwise' : 'Upstox']);
    else if (!asset.autoUpdate) facts.push(['Price', 'Updated by hand']);
    if (asset.hiddenFromDashboard) facts.push(['Net worth', 'Not counted']);
  }

  return (
    <Sheet
      title={asset.name} detail={[asset.ticker, isOne ? null : `${items.length} accounts`].filter(Boolean).join(' · ') || undefined} onClose={onClose}
      footer={canChange ? (isDeleting ? (
        <div>
          <p className="mb-2">Delete {asset.name} from Nexus? This cannot be undone.</p>
          <div className="flex gap-2">
            <PlainButton className="flex-1 border-loss text-base text-loss" disabled={busy !== ''} onClick={() => void run('delete', () => removeAsset(asset.id))}>Delete</PlainButton>
            <PlainButton className="flex-1 text-base" onClick={() => setIsDeleting(false)}>Keep it</PlainButton>
          </div>
        </div>
      ) : <MainButton className="w-full text-base" onClick={() => onEdit(asset)}>Edit holding</MainButton>) : undefined}
    >
      <p className="text-[34px] font-[680] leading-tight tracking-[-0.02em]">{money(row.value, currency, 2)}</p>
      {native !== currency && <p className="text-mute">{money(row.native, native, 2)}</p>}
      {items.map(({ asset: item, price }) => price.problem && <p key={item.id} className="mt-2 text-warn">{price.problem.title}{isOne ? '' : `, ${item.owner}`}</p>)}
      {note && <p role="status" className="mt-2">{note}</p>}

      <dl className="mt-4 divide-y divide-line border-y border-line">
        {facts.map(([name, value], index) => <div key={index} className="flex justify-between gap-6 py-2.5"><dt className="shrink-0 text-mute">{name}</dt><dd className="min-w-0 break-words text-right">{value}</dd></div>)}
      </dl>
      {isOne && asset.comments?.trim() && <section className="mt-4"><h3 className="font-semibold">Notes</h3><p className="mt-1 whitespace-pre-wrap break-words">{asset.comments}</p></section>}

      {!isOne && (
        <section className="mt-5">
          <h3 className="font-semibold">Accounts</h3>
          <ul className="mt-1 divide-y divide-line">
            {toRows(items, false).map((item) => (
              <li key={item.key}>
                <button type="button" onClick={() => onOpen(item)} className="flex min-h-14 w-full items-center justify-between gap-4 py-2 text-left hover:underline">
                  <span className="min-w-0"><span className="block break-words">{item.main.person}, {describeAccount(item.main)}</span><span className="block text-[15px] text-mute">{item.main.platform}{item.quantity !== null ? ` · ${formatUnits(item.quantity)}` : ''}</span></span>
                  <span className="font-semibold">{money(item.value, currency)}</span>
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
    </Sheet>
  );
}

const Small = ({ children }: { children: React.ReactNode }) => <span className="block text-[15px] text-mute">{children}</span>;
