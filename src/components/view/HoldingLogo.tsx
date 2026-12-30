import React, { useState } from 'react';
import { CreditCard } from 'lucide-react';
import type { Asset } from '../../store/db';
import { usePortfolio } from '../../store/PortfolioContext';
import { getClassIcon, resolveAssetClassBranding } from '../../lib/assetClassBranding';
import { listLogos } from '../../lib/assetLogos';
import { isDebtAssetClass } from '../../lib/portfolioMetrics';

/** Rows are drawn again while scrolling, so what loaded and what failed is remembered for the visit. */
const loaded = new Set<string>();
const failed = new Set<string>();
const same = (left: string, right: string) => left.trim().toLowerCase() === right.trim().toLowerCase();

function Tile({ asset }: { asset: Asset }) {
  if (isDebtAssetClass(asset.assetClass)) return <CreditCard className="h-5 w-5" />;
  // Two stocks have the same type, so a letter tells them apart better.
  if (asset.ticker?.trim() || resolveAssetClassBranding(asset.assetClass) === 'other') return <>{asset.name.trim().charAt(0).toUpperCase() || '?'}</>;
  return <>{getClassIcon(asset.assetClass)}</>;
}

/** The first logo that loads, over a neutral tile. The name is always beside it, so it is not read aloud. */
export function HoldingLogo({ asset }: { asset: Asset }) {
  const { assetClasses } = usePortfolio();
  const [, redraw] = useState(0);
  const chosen = assetClasses?.find(({ name, country, image }) => image && same(name, asset.assetClass) && same(country, asset.country))?.image;
  const src = listLogos(asset, chosen).find((url) => !failed.has(url));
  const remember = (list: Set<string>, url: string) => { list.add(url); redraw((count) => count + 1); };
  return (
    <span aria-hidden data-logo className="relative flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-[10px] bg-track text-base font-semibold text-bar">
      <Tile asset={asset} />
      {src && <img key={src} src={src} alt="" loading="lazy" onLoad={() => remember(loaded, src)} onError={() => remember(failed, src)} className={`absolute inset-0 h-full w-full rounded-[10px] border border-line bg-white object-contain p-[3px] ${loaded.has(src) ? '' : 'opacity-0'}`} />}
    </span>
  );
}
