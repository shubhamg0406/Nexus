import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '../../lib/utils';
import { FIELD, MainButton, messageOf, Notice, PlainButton } from '../sources/parts';

/** One page of Settings. The title takes the focus, so that a screen reader says where it is. */
export function SettingsStep({ title, detail, back = 'Settings', onBack, children, isWide }: { title: string; detail?: React.ReactNode; back?: string; onBack: () => void; children: React.ReactNode; isWide?: boolean }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  return (
    <div className={cn(!isWide && 'max-w-2xl')}>
      <button type="button" onClick={onBack} className="-ml-1 flex min-h-11 items-center gap-1 text-[15px] font-medium text-link hover:underline"><ChevronLeft aria-hidden className="h-4 w-4" />{back}</button>
      <h1 ref={heading} tabIndex={-1} className="mt-1 text-2xl font-title tracking-tight outline-none">{title}</h1>
      {detail && <p className="mt-1 text-mute">{detail}</p>}
      <div className="mt-6 space-y-6">{children}</div>
    </div>
  );
}

export interface ListRow { id: string; label: string; detail?: React.ReactNode; onPress: () => void; tone?: 'loss'; isAction?: boolean }

export function RowList({ label, rows }: { label: string; rows: ListRow[] }) {
  return (
    <ul aria-label={label} className="divide-y divide-line overflow-hidden rounded-box border border-line bg-card">
      {rows.map(({ id, label: name, detail, onPress, tone, isAction }) => (
        <li key={id}>
          <button type="button" data-row={id} onClick={onPress} className="flex min-h-14 w-full items-center justify-between gap-4 px-4 py-2.5 text-left hover:bg-page focus-visible:-outline-offset-2">
            <span className="min-w-0"><span className={cn('block font-semibold', tone === 'loss' && 'text-loss')}>{name}</span>{detail && <span className="block break-words text-[15px] text-mute">{detail}</span>}</span>
            {!isAction && <ChevronRight aria-hidden className="h-5 w-5 shrink-0 text-mute" />}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Comes into view, because the button can be far down the page. */
function Told({ note, error }: { note: string; error: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (note || error) box.current?.scrollIntoView?.({ block: 'center' }); }, [note, error]);
  return <div ref={box} className={note || error ? undefined : 'hidden'}>{note && <Notice role="status">{note}</Notice>}{error && <Notice role="alert" tone="warn">{error}</Notice>}</div>;
}

/** Runs one change at a time and says how it went. */
export function useSaving() {
  const [isBusy, setIsBusy] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const run = async (work: () => Promise<unknown>, done = '') => {
    setIsBusy(true);
    setNote('');
    setError('');
    try { await work(); setNote(done); return true; } catch (failure) { setError(messageOf(failure)); return false; } finally { setIsBusy(false); }
  };
  const message = <Told note={note} error={error} />;
  return { isBusy, run, setNote, setError, message };
}

/** A button that asks once more in the same place, and for a typed word where nothing can bring it back. */
export function AskFirst({ button, question, detail, yes, no = 'Cancel', option, typed, disabled, onYes, spoken }: {
  button: string; spoken?: string; question: string; detail?: React.ReactNode; yes: string; no?: string; option?: string; typed?: string; disabled?: boolean; key?: React.Key; onYes: (isOptionOn: boolean) => void;
}) {
  const [isAsking, setIsAsking] = useState(false);
  const [isOptionOn, setIsOptionOn] = useState(false);
  const [words, setWords] = useState('');
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (isAsking) box.current?.focus(); }, [isAsking]);
  const close = () => { setIsAsking(false); setIsOptionOn(false); setWords(''); };
  if (!isAsking) return <PlainButton disabled={disabled} className="text-loss" aria-label={spoken} onClick={() => setIsAsking(true)}>{button}</PlainButton>;
  return (
    <div ref={box} role="group" tabIndex={-1} aria-label={question} className="w-full space-y-3 outline-none">
      <p className="font-semibold">{question}</p>
      {detail && <div className="text-mute">{detail}</div>}
      {option && <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="h-5 w-5" checked={isOptionOn} onChange={(event) => setIsOptionOn(event.target.checked)} />{option}</label>}
      {typed && <label className="block"><span className="mb-1 block text-mute">Type {typed} to go on</span><input className={FIELD} autoComplete="off" autoCapitalize="none" value={words} onChange={(event) => setWords(event.target.value)} /></label>}
      <div className="flex flex-wrap gap-3">
        <MainButton className="bg-loss text-page hover:bg-loss hover:opacity-90" disabled={disabled || (typed !== undefined && words.trim() !== typed)} onClick={() => { close(); onYes(isOptionOn); }}>{yes}</MainButton>
        <PlainButton onClick={close}>{no}</PlainButton>
      </div>
    </div>
  );
}

export const joinNames = (names: string[]) => new Intl.ListFormat('en', { type: 'conjunction' }).format(names);
export const EACH = 'flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 py-3';
