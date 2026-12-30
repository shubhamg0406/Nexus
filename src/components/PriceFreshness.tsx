import React, { useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { Asset } from '../store/db';
import { usePortfolio } from '../store/PortfolioContext';
import { isBseCode } from '../lib/exchanges';
import { valueHoldings } from '../lib/figures';
import { describePrices } from '../lib/freshness';
import { formatPriceDate, getPriceStatus, summarizePrices } from '../lib/priceStatus';
import { getCurrentPrice, formatCurrency } from '../lib/portfolioMetrics';
import { SHEET_PROVIDER } from '../store/priceRefresh';
import { TickerRepairModal } from './TickerRepairModal';
import { Button } from './ui/button';
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog';

/** One quiet line about prices. It opens the list of what is behind it. */
export function PriceFreshness({ onEditAsset }: { onEditAsset?: (asset: Asset) => void }) {
  const { assets, rates, isRefreshing, priceNote, refreshPrices } = usePortfolio();
  const [isOpen, setIsOpen] = useState(false);
  // A price goes out of date without the holdings changing, so it is looked at again each minute.
  const minute = Math.floor(Date.now() / 60_000);
  const summary = useMemo(() => summarizePrices(assets), [assets, minute]);
  const described = useMemo(() => describePrices(valueHoldings(assets, { currency: 'CAD', rates, people: [] })).text, [assets, rates, minute]);
  const tracked = summary.current.length + summary.older.length + summary.attention.length;
  if (tracked === 0) return null;

  return (
    <div className="text-[15px] text-mute md:text-base">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <button type="button" onClick={() => setIsOpen(true)} className="min-h-11 rounded text-left hover:text-slate-900 hover:underline dark:hover:text-slate-100">
          {isRefreshing ? 'Updating prices…' : described}
          {summary.attention.length > 0 && (
            <span className="font-medium text-warn">
              {', '}{summary.attention.length} need{summary.attention.length === 1 ? 's' : ''} attention
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => void refreshPrices()}
          disabled={isRefreshing}
          aria-label="Refresh prices"
          title="Refresh prices"
          className="flex h-11 w-11 items-center justify-center rounded-lg hover:text-ink disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
        </button>
      </div>
      {priceNote && <p role="status" className="mt-1">{priceNote}</p>}

      <PriceDialog open={isOpen} onOpenChange={setIsOpen} onEditAsset={onEditAsset} />
    </div>
  );
}

/** Every price that is not the latest, why, and the one thing that fixes it. */
export function PriceDialog({ open, onOpenChange, onEditAsset }: { open: boolean; onOpenChange: (open: boolean) => void; onEditAsset?: (asset: Asset) => void }) {
  const { assets, priceSheet } = usePortfolio();
  const [repairId, setRepairId] = useState<string | null>(null);
  const summary = useMemo(() => summarizePrices(open ? assets : []), [assets, open]);
  const tracked = summary.current.length + summary.older.length + summary.attention.length;
  const repairAsset = useMemo(() => assets.find((asset) => asset.id === repairId), [assets, repairId]);
  const fromGoogle = assets.filter((asset) => asset.priceProvider === SHEET_PROVIDER).length;
  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogHeader>
          <DialogTitle>Prices</DialogTitle>
          <DialogDescription>
            {summary.current.length} of {tracked} holdings have the latest price from their market.
            {fromGoogle > 0 && ` ${fromGoogle} of these prices come from your Google sheet and show only on this device, so other members may see slightly different totals.`}
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-[70vh] space-y-6 overflow-y-auto pr-1">
          {summary.attention.length > 0 && (
            <PriceGroup title="Need attention">
              {summary.attention.map((asset) => {
                const problem = getPriceStatus(asset).problem;
                const hasNoSource = asset.priceIssue === 'not_found' && isBseCode(asset.ticker);
                return (
                  <PriceRow key={asset.id} asset={asset} detail={problem?.title}>
                    {hasNoSource && priceSheet?.status === 'off' && (
                      <Button variant="outline" size="sm" onClick={() => { onOpenChange(false); void priceSheet.connect(); }}>Use a price sheet</Button>
                    )}
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => { onOpenChange(false); if (hasNoSource && onEditAsset) onEditAsset(asset); else setRepairId(asset.id); }}
                    >
                      {problem?.fix}
                    </Button>
                  </PriceRow>
                );
              })}
            </PriceGroup>
          )}
          {summary.older.length > 0 && (
            <PriceGroup title="Older prices" hint="Nothing to do here. Nexus tries these again by itself.">
              {summary.older.map((asset) => <PriceRow key={asset.id} asset={asset} />)}
            </PriceGroup>
          )}
          {summary.attention.length + summary.older.length === 0 && (
            <p className="text-sm text-slate-500 dark:text-slate-400">Every price is up to date.</p>
          )}
          {summary.manual.length > 0 && (
            <details>
              <summary className="cursor-pointer text-sm font-medium text-slate-700 dark:text-slate-200">
                {summary.manual.length} valued by hand
              </summary>
              <ul className="mt-2 divide-y divide-slate-200 dark:divide-slate-800">
                {summary.manual.map((asset) => (
                  <PriceRow key={asset.id} asset={asset} hideDate>
                    {onEditAsset && (
                      <Button variant="outline" size="sm" onClick={() => { onOpenChange(false); onEditAsset(asset); }}>Edit</Button>
                    )}
                  </PriceRow>
                ))}
              </ul>
            </details>
          )}
        </div>
      </Dialog>

      <TickerRepairModal asset={repairAsset} open={Boolean(repairAsset)} onOpenChange={(open) => { if (!open) setRepairId(null); }} />
    </>
  );
}

function PriceGroup({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section aria-label={title}>
      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
      {hint && <p className="text-sm text-slate-500 dark:text-slate-400">{hint}</p>}
      <ul className="mt-2 divide-y divide-slate-200 dark:divide-slate-800">{children}</ul>
    </section>
  );
}

function PriceRow({ asset, detail, hideDate, children }: {
  key?: React.Key;
  asset: Asset;
  detail?: string;
  hideDate?: boolean;
  children?: React.ReactNode;
}) {
  const price = asset.currentPrice != null ? formatCurrency(getCurrentPrice(asset), asset.currency) : 'No price yet';
  return (
    <li className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <div className="min-w-0">
        <div className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">{asset.name}</div>
        <div className="text-[15px] text-slate-500 dark:text-slate-400">{[asset.ticker, asset.owner].filter(Boolean).join(' · ')}</div>
        {detail && <div className="mt-0.5 text-[15px] text-amber-700 dark:text-amber-300">{detail}</div>}
      </div>
      <div className="flex shrink-0 items-center justify-between gap-4">
        <div className="text-[15px] tabular-nums sm:text-right text-slate-500 dark:text-slate-400">
          <div className="text-sm text-slate-900 dark:text-slate-100">{price}</div>
          {!hideDate && asset.currentPrice != null && <PriceAge asset={asset} />}
        </div>
        {children}
      </div>
    </li>
  );
}

function PriceAge({ asset }: { asset: Asset }) {
  const date = formatPriceDate(asset);
  return <div>{date ? `Price from ${date}` : 'Date unknown'}</div>;
}

/** The one marker a holding carries when its price is not the latest. */
export function PriceMarker({ asset }: { asset: Asset }) {
  const { state, problem } = getPriceStatus(asset);
  if (state !== 'older' && state !== 'attention') return null;
  return (
    <div
      className={`text-[11px] ${state === 'attention' ? 'text-amber-700 dark:text-amber-300' : 'text-slate-500 dark:text-slate-400'}`}
      title={problem?.title}
    >
      {asset.currentPrice != null ? <PriceAge asset={asset} /> : 'No price yet'}
    </div>
  );
}
