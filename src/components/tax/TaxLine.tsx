import React from 'react';
import type { Asset } from '../../store/db';
import { Amount, LINK } from '../view/controls';
import { useAverageCost } from './useAverageCost';

/** Beside the cost Nexus uses, and only once every purchase is there. */
export function TaxLine({ asset, onOpen }: { asset: Asset; onOpen: () => void }) {
  const { result } = useAverageCost();
  const pool = result.pools.find(({ assetIds }) => assetIds.includes(asset.id));
  if (!pool) return null;
  const average = pool.state === 'done' ? pool.average : null;
  return (
    <div className="mt-3">
      {average != null && <p>Average cost for tax: <Amount value={average} currency="CAD" digits={2} /> a unit.{asset.quantity > 0 && asset.costBasis > 0 && <> Nexus uses <Amount value={asset.costBasis / asset.quantity} currency={asset.currency} digits={2} /> for your gain.</>}</p>}
      <button type="button" className={LINK} onClick={onOpen}>{average != null ? 'Show the working' : 'Average cost for tax'}</button>
    </div>
  );
}
