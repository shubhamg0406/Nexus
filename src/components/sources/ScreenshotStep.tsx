import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Asset } from '../../store/db';
import type { HoldingChange } from '../../lib/holdingsUpdate';
import type { Platform } from '../../lib/platforms';
import { extractAssetsFromScreenshots } from '../../lib/screenshotImport';
import { checkSeen, planSeen, toSeen } from '../../lib/screenshotPlan';
import type { SeenHolding } from '../../lib/screenshotPlan';
import type { HoldingsUndo, Person, SourceRecord } from '../../lib/sources';
import { readNumber } from '../../lib/statements/types';
import type { StatementCurrency } from '../../lib/statements/types';
import { Answers, Field, FIELD, formatQuantity, MainButton, messageOf, Notice, Panel, PlainButton, Step } from './parts';
import { ReviewChanges } from './Preview';

const IMAGES = 'image/png,image/jpeg,image/webp,image/heic,image/heif';
const isImage = (file: File) => IMAGES.includes(file.type || '-') || /\.(png|jpe?g|webp|heic|heif)$/i.test(file.name);

/** Numbers stay as typed until they are compared, so that "1." can become "1.5". */
function NumberField({ label, value, onChange }: { label: string; value: number | null; onChange: (value: number | null) => void }) {
  const [text, setText] = useState(value === null ? '' : String(value));
  return <Field label={label}><input inputMode="decimal" className={`${FIELD} tabular-nums`} value={text} onChange={(event) => { setText(event.target.value); onChange(readNumber(event.target.value)); }} /></Field>;
}

function SeenRow({ row, holdings, onChange }: { key?: React.Key; row: SeenHolding; holdings: Asset[]; onChange: (patch: Partial<SeenHolding>) => void }) {
  const isNew = row.sameAs === 'new';
  return (
    <div role="group" aria-label={row.name || 'Holding without a name'} className="space-y-3 px-4 py-3">
      <label className="flex min-h-11 cursor-pointer items-center gap-3">
        <input type="checkbox" className="h-5 w-5 shrink-0 accent-action" checked={row.isWanted} onChange={() => onChange({ isWanted: !row.isWanted })} />
        <span className={row.isWanted ? 'min-w-0 break-words font-semibold' : 'min-w-0 break-words text-mute line-through'}>{row.name || 'No name read'}</span>
      </label>
      {row.isWanted && (
        <>
          {row.doubts.length > 0 && <p className="text-sm text-warn">{row.doubts.join(' ')}</p>}
          <Field label="In Nexus">
            <select className={FIELD} value={row.sameAs} onChange={(event) => onChange({ sameAs: event.target.value })}>
              <option value="new">A new holding</option>
              {holdings.map((asset) => <option key={asset.id} value={asset.id}>{asset.name} ({formatQuantity(asset.quantity)}, {asset.assetClass})</option>)}
            </select>
          </Field>
          {!isNew && (
            <Answers label={`What the picture shows for ${row.name}`} value={row.isPurchase ? 'more' : 'now'} onChange={(answer: 'now' | 'more') => onChange({ isPurchase: answer === 'more' })}
              options={[{ value: 'now', label: 'What you have now' }, { value: 'more', label: 'What you just bought' }]} />
          )}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <NumberField label="Quantity" value={row.quantity} onChange={(quantity) => onChange({ quantity })} />
            <NumberField label="Price for one" value={row.price} onChange={(price) => onChange({ price })} />
            <Field label="Currency"><select className={FIELD} value={row.currency} onChange={(event) => onChange({ currency: event.target.value as StatementCurrency })}>{['CAD', 'USD', 'INR'].map((name) => <option key={name}>{name}</option>)}</select></Field>
          </div>
          {isNew && (
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Name"><input className={FIELD} value={row.name} onChange={(event) => onChange({ name: event.target.value })} /></Field>
              <Field label="Ticker, if it has one"><input className={FIELD} value={row.ticker} onChange={(event) => onChange({ ticker: event.target.value })} /></Field>
              <Field label="Type"><input className={FIELD} placeholder="Stocks, TFSA, Gold" value={row.assetClass} onChange={(event) => onChange({ assetClass: event.target.value })} /></Field>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Reads holdings from pictures. The person checks each one, and it ends in the same preview as every other way. */
export function ScreenshotStep({ platform, person, holdings, source, back, onBack, onSaved }: {
  platform: Platform; person: Person; holdings: Asset[]; source: SourceRecord; back: string; onBack: () => void; onSaved: (undo: HoldingsUndo, applied: HoldingChange[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const isOpen = useRef(true);
  useEffect(() => { isOpen.current = true; return () => { isOpen.current = false; }; }, []);
  const [progress, setProgress] = useState('');
  const [notes, setNotes] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [rows, setRows] = useState<SeenHolding[] | null>(null);
  const [isChecked, setIsChecked] = useState(false);
  const title = `${platform.id ? platform.name : 'Other holdings'} · ${person.name}`;
  const changes = useMemo(() => (isChecked && rows ? planSeen({ rows, holdings, person, platform }) : []), [isChecked, rows, holdings, person, platform]);

  const read = async (list: FileList | null) => {
    const files = [...(list ?? [])].filter(isImage);
    if (input.current) input.current.value = '';
    setError(files.length === 0 && list?.length ? 'Choose pictures: PNG, JPEG, WebP or HEIC.' : '');
    if (files.length === 0) return;
    setProgress('Reading…');
    try {
      const result = await extractAssetsFromScreenshots(files, ({ currentFile, totalFiles }) => { if (currentFile) setProgress(`Reading picture ${currentFile} of ${totalFiles}…`); });
      if (!isOpen.current) return;
      setNotes(result.errors);
      if (result.candidates.length > 0) setRows(toSeen(result.candidates, holdings));
      else setError('No holdings were found. Try a picture that shows names and quantities.');
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setProgress('');
    }
  };

  if (rows && isChecked) {
    return (
      <Step back="Back to what was read" onBack={() => setIsChecked(false)} title={title}>
        <ReviewChanges changes={changes} choices={{}} onChoose={() => {}} source={source} onSaved={onSaved} onCancel={onBack} />
      </Step>
    );
  }

  if (rows) {
    const check = () => { const problem = checkSeen(rows); setError(problem ?? ''); if (!problem) setIsChecked(true); };
    return (
      <Step back="Choose other pictures" onBack={() => { setRows(null); setNotes([]); setError(''); }} title="Check what was read" detail={`${title}. Reading a picture can go wrong, so compare the numbers.`}>
        {notes.length > 0 && <Notice tone="warn" role="alert"><ul className="space-y-1">{notes.map((note) => <li key={note}>{note}</li>)}</ul></Notice>}
        <Panel>{rows.map((row) => <SeenRow key={row.id} row={row} holdings={holdings} onChange={(patch) => setRows(rows.map((other) => (other.id === row.id ? { ...other, ...patch } : other)))} />)}</Panel>
        {error && <Notice tone="warn" role="alert">{error}</Notice>}
        <div className="flex flex-wrap gap-3"><MainButton onClick={check}>See the changes</MainButton><PlainButton onClick={onBack}>Cancel</PlainButton></div>
      </Step>
    );
  }

  return (
    <Step back={back} onBack={onBack} title="Read a screenshot" detail={title}>
      <p>Take a picture of the page that lists your holdings, with names and quantities, or of a receipt.</p>
      <input ref={input} type="file" accept={IMAGES} multiple className="sr-only" aria-label="Pictures" tabIndex={-1} onChange={(event) => void read(event.target.files)} />
      <MainButton disabled={progress !== ''} onClick={() => input.current?.click()}>{progress || 'Choose pictures'}</MainButton>
      {notes.length > 0 && <Notice tone="warn" role="alert"><ul className="space-y-1">{notes.map((note) => <li key={note}>{note}</li>)}</ul></Notice>}
      {error && <Notice tone="warn" role="alert">{error}</Notice>}
      <p className="text-sm text-mute">This needs your own key for an AI service, such as Google Gemini, which you add in Settings. The pictures are sent to that service to be read. Nexus does not keep them.</p>
    </Step>
  );
}
