import React, { useState } from 'react';
import type { Asset } from '../../store/db';
import { usePortfolio } from '../../store/PortfolioContext';
import type { HoldingChange } from '../../lib/holdingsUpdate';
import { getPlatform, PLATFORMS } from '../../lib/platforms';
import type { Person, SourceRecord } from '../../lib/sources';
import { getCurrentTotal } from '../../lib/portfolioMetrics';
import { CanadianValue, Field, FIELD, formatMoney, MainButton, messageOf, Notice, Panel, PlainButton, Step } from './parts';

/** Says for several holdings at once which platform they are on. */
export function PlatformStep({ person, holdings, source, onBack, onSaved }: { person: Person; holdings: Asset[]; source: SourceRecord; onBack: () => void; onSaved: (note: string) => void }) {
  const { applyHoldingsUpdate } = usePortfolio();
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [platformId, setPlatformId] = useState('');
  const [otherName, setOtherName] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');
  const name = platformId === 'other' ? getPlatform(otherName).id && getPlatform(otherName).name : PLATFORMS.find((known) => known.id === platformId)?.name;
  const isAll = chosen.size === holdings.length;

  const toggle = (id: string) => setChosen((given) => {
    const next = new Set(given);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  const save = async () => {
    setIsSaving(true);
    setError('');
    const now = Date.now();
    const changes = holdings.filter((asset) => chosen.has(asset.id)).map((asset): HoldingChange => ({
      id: `platform:${asset.id}`, kind: 'details', accountLabel: asset.assetClass, name: asset.name, before: asset, after: { ...asset, holdingPlatform: name!, lastUpdated: now }, costEstimated: false, selected: true,
    }));
    const summary = `${changes.length} ${changes.length === 1 ? 'holding' : 'holdings'} moved to ${name}`;
    try {
      await applyHoldingsUpdate({ changes, source, summary, isSorting: true });
      onSaved(`${summary}. You can undo this below.`);
    } catch (failure) {
      setError(messageOf(failure));
      setIsSaving(false);
    }
  };

  return (
    <Step back="Sources" onBack={onBack} title={`Set the platform · ${person.name}`} detail="Tick the holdings that are on the same platform, then choose it.">
      <Panel>
        <label className="flex min-h-12 cursor-pointer items-center gap-3 px-4 py-2 font-medium">
          <input type="checkbox" className="h-5 w-5 accent-[#1f6f50]" checked={isAll} onChange={() => setChosen(isAll ? new Set() : new Set(holdings.map((asset) => asset.id)))} />All {holdings.length}
        </label>
        {holdings.map((asset) => (
          <label key={asset.id} className="flex min-h-12 cursor-pointer items-center gap-3 px-4 py-2">
            <input type="checkbox" className="h-5 w-5 shrink-0 accent-[#1f6f50]" checked={chosen.has(asset.id)} onChange={() => toggle(asset.id)} />
            <span className="min-w-0 flex-1"><span className="block break-words font-medium">{asset.name}</span><span className="text-sm text-slate-500 dark:text-slate-400">{asset.assetClass}</span></span>
            <div className="shrink-0 text-right tabular-nums">{formatMoney(getCurrentTotal(asset), asset.currency)}<CanadianValue value={getCurrentTotal(asset)} currency={asset.currency} /></div>
          </label>
        ))}
      </Panel>
      <div className="sticky bottom-0 -mx-4 space-y-3 border-t border-slate-200 bg-[#f7f8f6]/95 px-4 py-3 backdrop-blur dark:border-slate-800 dark:bg-[#0f1110]/95 sm:mx-0 sm:px-0">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Platform">
            <select className={FIELD} value={platformId} onChange={(event) => setPlatformId(event.target.value)}>
              <option value="">Choose…</option>
              {[...PLATFORMS].sort((left, right) => left.name.localeCompare(right.name)).map((known) => <option key={known.id} value={known.id}>{known.name}</option>)}
              <option value="other">Another platform</option>
            </select>
          </Field>
          {platformId === 'other' && <Field label="Name of the platform"><input className={FIELD} value={otherName} onChange={(event) => setOtherName(event.target.value)} /></Field>}
        </div>
        {error && <Notice tone="warn" role="alert">{error}</Notice>}
        <div className="flex flex-wrap gap-3">
          <MainButton disabled={isSaving || chosen.size === 0 || !name} onClick={() => void save()}>{isSaving ? 'Saving…' : chosen.size === 0 ? 'Save' : `Save for ${chosen.size}`}</MainButton>
          <PlainButton disabled={isSaving} onClick={onBack}>Cancel</PlainButton>
        </div>
      </div>
    </Step>
  );
}
