import React, { useState } from 'react';
import type { Asset } from '../../store/db';
import { planByHand } from '../../lib/holdingsUpdate';
import type { HandEdit, HoldingChange } from '../../lib/holdingsUpdate';
import type { Platform } from '../../lib/platforms';
import { describeInterval } from '../../lib/sources';
import type { HoldingsUndo, Person, SourceRecord } from '../../lib/sources';
import { readNumber } from '../../lib/statements/types';
import { FIELD, MainButton, Notice, Panel, PlainButton, Step } from './parts';
import { ReviewChanges } from './Preview';

type Draft = { quantity?: string; value?: string; remove?: boolean };

const isPriced = (asset: Asset) => asset.autoUpdate && Boolean(asset.ticker?.trim());
const roundMoney = (value: number) => Math.round(value * 100) / 100;

/** Every holding of one platform in one short form, with the last values filled in. */
export function HandStep({ platform, person, holdings, source, back, onBack, onSaved, onAddAsset, onScreenshot, onSetPlatform }: {
  platform: Platform;
  person: Person;
  holdings: Asset[];
  source: SourceRecord;
  back: string;
  onBack: () => void;
  onSaved: (undo: HoldingsUndo, applied: HoldingChange[]) => void;
  onAddAsset: () => void;
  onScreenshot: () => void;
  onSetPlatform?: () => void;
}) {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [review, setReview] = useState<HoldingChange[] | null>(null);
  const [error, setError] = useState('');
  const edit = (id: string, patch: Draft) => setDrafts((all) => ({ ...all, [id]: { ...all[id], ...patch } }));
  const title = `${platform.id ? `Update ${platform.name}` : 'Update other holdings'} · ${person.name}`;

  if (review) {
    return (
      <Step back="Back to the values" onBack={() => setReview(null)} title={title}>
        <ReviewChanges changes={review} choices={{}} onChoose={() => {}} source={source} onSaved={onSaved} onCancel={onBack} />
      </Step>
    );
  }

  const check = () => {
    const edits: Record<string, HandEdit> = {};
    for (const asset of holdings) {
      const draft = drafts[asset.id];
      if (!draft) continue;
      const quantity = draft.quantity === undefined ? undefined : readNumber(draft.quantity);
      const value = draft.value === undefined ? undefined : readNumber(draft.value);
      if (!draft.remove && (quantity === null || value === null || (quantity !== undefined && quantity <= 0))) {
        setError(`Check the number for ${asset.name}. To take a holding out, choose Remove.`);
        return;
      }
      edits[asset.id] = draft.remove ? { remove: true } : { ...(quantity != null ? { quantity } : {}), ...(value != null ? { value } : {}) };
    }
    setError('');
    setReview(planByHand(holdings, edits));
  };

  return (
    <Step back={back} onBack={onBack} title={title} detail={`Change only what is different, ${describeInterval(platform.everyDays)}.`}>
      {platform.handHint && <Notice>{platform.handHint}</Notice>}
      {holdings.length === 0 ? <Notice>No holdings from {platform.name} yet. Add the first one, then update it here.</Notice> : (
        <Panel>
          {holdings.map((asset) => {
            const draft = drafts[asset.id] ?? {};
            const field = isPriced(asset) ? 'quantity' : 'value';
            const saved = field === 'quantity' ? asset.quantity : roundMoney(asset.quantity * (asset.currentPrice ?? (asset.quantity ? asset.costBasis / asset.quantity : 0)));
            return (
              <div key={asset.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                <div className="min-w-0 flex-1 basis-48">
                  <p className={draft.remove ? 'font-semibold line-through' : 'font-semibold'}>{asset.name}</p>
                  <p className="text-sm text-mute">{asset.assetClass}</p>
                </div>
                {!draft.remove && (
                  <label className="flex items-center gap-2 text-sm text-mute">
                    {field === 'quantity' ? 'Quantity' : `Value, ${asset.currency}`}
                    <input inputMode="decimal" aria-label={`${field === 'quantity' ? 'Quantity' : 'Value'} of ${asset.name}`} className={`${FIELD} w-32 text-right tabular-nums sm:w-36`} value={draft[field] ?? String(saved)} onChange={(event) => edit(asset.id, { [field]: event.target.value })} />
                  </label>
                )}
                <button type="button" className="min-h-11 px-1 text-sm font-medium text-mute underline" aria-label={draft.remove ? `Keep ${asset.name}` : `Remove ${asset.name}`} onClick={() => edit(asset.id, { remove: !draft.remove })}>{draft.remove ? 'Keep' : 'Remove'}</button>
              </div>
            );
          })}
        </Panel>
      )}
      {error && <Notice tone="warn" role="alert">{error}</Notice>}
      <div className="flex flex-wrap gap-3">
        {holdings.length > 0 && <MainButton onClick={check}>See the changes</MainButton>}
        <PlainButton onClick={onAddAsset}>Add a holding</PlainButton>
        <PlainButton onClick={onScreenshot}>Read a screenshot</PlainButton>
        {onSetPlatform && holdings.length > 0 && <PlainButton onClick={onSetPlatform}>Set the platform</PlainButton>}
      </div>
    </Step>
  );
}
