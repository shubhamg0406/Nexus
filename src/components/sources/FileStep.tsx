import React, { useRef, useState } from 'react';
import type { Platform, PlatformGuide } from '../../lib/platforms';
import { getPlatform } from '../../lib/platforms';
import { describeInterval } from '../../lib/sources';
import type { Person } from '../../lib/sources';
import { readStatementFile, readWithColumns } from '../../lib/statements';
import type { ColumnMapping, ColumnRole } from '../../lib/statements';
import type { Statement, StatementCurrency } from '../../lib/statements/types';
import { cn } from '../../lib/utils';
import { Field, FIELD, MainButton, messageOf, Notice, PlainButton, Step, Steps } from './parts';

const MAX_FILE_BYTES = 5 * 1024 * 1024;

const COLUMNS: Array<[ColumnRole, string]> = [
  ['name', 'Name'], ['symbol', 'Symbol'], ['quantity', 'Quantity'], ['price', 'Price of one unit'], ['cost', 'Total cost'],
  ['averageCost', 'Cost of one unit'], ['currency', 'Currency'], ['account', 'Account'], ['exchange', 'Exchange'], ['isin', 'ISIN'],
];

const ANY_FILE: PlatformGuide = {
  minutes: 3, url: '',
  steps: ['Log in on the platform\u2019s website.', 'Look for **Export** or **Download** on the page that lists your holdings.', 'Choose **CSV**. If there is only Excel, open it and save it as CSV.'],
};

export function FileStep({ platform, person, currency, back, onBack, onRead, onRemind }: {
  platform: Platform;
  person: Person;
  /** Used for rows that do not state one. */
  currency: StatementCurrency;
  back: string;
  onBack: () => void;
  onRead: (statement: Statement) => void;
  onRemind: () => Promise<void>;
}) {
  const guide = platform.fileGuide ?? ANY_FILE;
  const input = useRef<HTMLInputElement>(null);
  const [isOver, setIsOver] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [table, setTable] = useState<{ text: string; headers: string[]; mapping: ColumnMapping; currency: StatementCurrency } | null>(null);

  const accept = (statement: Statement) => {
    if (statement.platform !== platform.name && getPlatform(statement.platform).id !== platform.id) {
      throw new Error(`This file is from ${statement.platform}, not ${platform.name}. Nothing was changed.`);
    }
    onRead(statement);
  };

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    setError('');
    try {
      if (file.size > MAX_FILE_BYTES) throw new Error('This file is larger than 5 MB, so it is probably not a list of holdings.');
      const text = await file.text();
      const result = readStatementFile(text);
      if (result.status === 'read') accept(result.statement);
      else setTable({ text, headers: result.headers, mapping: result.suggested, currency });
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      if (input.current) input.current.value = '';
    }
  };

  const copyLink = async () => {
    const link = `${window.location.origin}/?view=sources`;
    try {
      if (navigator.share) await navigator.share({ title: 'Nexus', url: link });
      else {
        await navigator.clipboard.writeText(link);
        setNote('Link copied. Send it to yourself and open it on a computer.');
      }
    } catch (failure) {
      if ((failure as Error)?.name !== 'AbortError') setNote(`Open ${link} on a computer.`);
    }
  };

  const remind = async () => {
    try {
      await onRemind();
    } catch (failure) {
      setNote(messageOf(failure));
    }
  };

  const title = `Update ${platform.name} · ${person.name}`;
  if (table) {
    return (
      <Step back="Choose another file" onBack={() => { setTable(null); setError(''); }} title={title} detail="Check which column is which. Nexus has filled in what it recognised.">
        <div className="grid gap-4 sm:grid-cols-2">
          {COLUMNS.map(([role, label]) => (
            <Field key={role} label={label}>
              <select className={FIELD} value={table.mapping[role] ?? ''} onChange={(event) => setTable({ ...table, mapping: { ...table.mapping, [role]: event.target.value || undefined } })}>
                <option value="">Not in this file</option>
                {table.headers.map((header) => <option key={header} value={header}>{header}</option>)}
              </select>
            </Field>
          ))}
          {!table.mapping.currency && (
            <Field label="Currency of every holding">
              <select className={FIELD} value={table.currency} onChange={(event) => setTable({ ...table, currency: event.target.value as StatementCurrency })}>
                {['CAD', 'USD', 'INR'].map((code) => <option key={code}>{code}</option>)}
              </select>
            </Field>
          )}
        </div>
        {error && <Notice tone="warn" role="alert">{error}</Notice>}
        <MainButton onClick={() => {
          setError('');
          try {
            accept(readWithColumns(table.text, table.mapping, { platform: platform.name, currency: table.currency }));
          } catch (failure) {
            setError(messageOf(failure));
          }
        }}>See the changes</MainButton>
      </Step>
    );
  }

  return (
    <Step back={back} onBack={onBack} title={title} detail={`About ${guide.minutes} minutes, ${describeInterval(platform.everyDays)}.${guide.computerOnly ? ` Use a computer: ${guide.computerOnly.charAt(0).toLowerCase()}${guide.computerOnly.slice(1)}` : ''}`}>
      {guide.computerOnly && (
        <div className="space-y-3 sm:hidden">
          <Notice>
            <p className="mb-3">You need a computer for this one.</p>
            <div className="flex flex-wrap gap-2">
              <MainButton onClick={() => void remind()}>Remind me tomorrow</MainButton>
              <PlainButton onClick={() => void copyLink()}>Send me the link</PlainButton>
            </div>
          </Notice>
        </div>
      )}
      {note && <Notice role="status">{note}</Notice>}
      <Steps steps={guide.steps} />
      {guide.url && <a href={guide.url} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center font-medium text-[#185c43] underline dark:text-emerald-300">Open {platform.name}</a>}
      {guide.unsure && <p className="text-sm text-slate-500 dark:text-slate-400">{guide.unsure}</p>}
      <div
        onDragOver={(event) => { event.preventDefault(); setIsOver(true); }} onDragLeave={() => setIsOver(false)}
        onDrop={(event) => { event.preventDefault(); setIsOver(false); void readFile(event.dataTransfer.files[0]); }}
        className={cn('rounded-xl border-2 border-dashed p-8 text-center', isOver ? 'border-[#1f6f50] bg-[#e8f2ed] dark:bg-[#20372d]' : 'border-slate-300 bg-white dark:border-slate-700 dark:bg-[#151816]')}
      >
        <p className="mb-3 hidden font-semibold sm:block">Drop the file here</p>
        <input ref={input} type="file" accept=".csv,.txt,.xml,text/csv" className="sr-only" aria-label="Holdings file" tabIndex={-1} onChange={(event) => void readFile(event.target.files?.[0])} />
        <MainButton onClick={() => input.current?.click()}>Choose file</MainButton>
      </div>
      {error && <Notice tone="warn" role="alert">{error}</Notice>}
      <p className="text-sm text-slate-500 dark:text-slate-400">The file is read on this device, then discarded. You see every change before anything is saved.</p>
    </Step>
  );
}
