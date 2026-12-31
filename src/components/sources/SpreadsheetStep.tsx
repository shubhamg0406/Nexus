import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../../store/AuthContext';
import { getSetting, saveSetting } from '../../store/db';
import { usePortfolio } from '../../store/PortfolioContext';
import { buildExportPayload, downloadExportFile } from '../../lib/dataPortability';
import { downloadCsv, emptyTemplate, exampleList } from '../../lib/holdingsCsv';
import type { ListCountry } from '../../lib/holdingsCsv';
import { findPerson, SPREADSHEET_ID, UndoTooLargeError } from '../../lib/sources';
import type { HoldingsUndo, Person } from '../../lib/sources';
import type { HoldingField, HoldingsTab, SheetAnswers, SheetProblem, SheetQuestion, SheetReading } from '../../lib/spreadsheet/readHoldings';
import { findHoldingsTabs, readHoldings } from '../../lib/spreadsheet/readHoldings';
import type { Asset } from '../../store/db';
import { readCsv } from '../../lib/spreadsheet/csv';
import type { CsvFile } from '../../lib/spreadsheet/csv';
import { openWorkbook } from '../../lib/spreadsheet/xlsx';
import type { Workbook } from '../../lib/spreadsheet/xlsx';
import { compareTotals, describeSheetPlan, listChanges, mayHaveMissed, planSheet } from '../../lib/spreadsheet/planSheet';
import type { Connection, MatchAnswers, MatchQuestion, OnlyInNexus, PersonTotal, SheetHolding, SheetPlan } from '../../lib/spreadsheet/planSheet';
import type { StatementCurrency } from '../../lib/statements/types';
import type { SheetTab } from '../../lib/tables/types';
import { cn } from '../../lib/utils';
import { Answers, CanadianValue, Field, FIELD, formatMoney, formatQuantity, MainButton, messageOf, Notice, Panel, PlainButton, Step, Steps } from './parts';

const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MUTED = 'text-mute';
const FIRST_ROWS = 8;
const count = (number: number, one: string, many = `${one}s`) => `${number} ${number === 1 ? one : many}`;

export interface SheetResult { undo: HoldingsUndo; summary: string; isTest: boolean }

/** The whole portfolio from one Excel file. It is read here, in the browser, and never sent anywhere. */
export function SpreadsheetStep({ people, onBack, onSaved }: { people: Person[]; onBack: () => void; onSaved: (result: SheetResult) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [isOver, setIsOver] = useState(false);
  const [isReading, setIsReading] = useState(false);
  const [error, setError] = useState('');
  const [file, setFile] = useState<{ name: string; workbook: Workbook; tabs: HoldingsTab[]; chosen: Set<string> } | null>(null);
  const [tabs, setTabs] = useState<SheetTab[] | null>(null);
  /** A CSV that does not say which country it is about. */
  const [asking, setAsking] = useState<{ name: string; csv: CsvFile } | null>(null);
  const [isCsv, setIsCsv] = useState(false);

  const run = async (work: () => Promise<void>) => {
    setError('');
    setIsReading(true);
    try {
      await work();
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setIsReading(false);
      if (input.current) input.current.value = '';
    }
  };

  const openCsv = async (name: string, csv: CsvFile, country: ListCountry) => {
    const workbook = csv.open(country);
    const found = await findHoldingsTabs(workbook);
    if (found.length === 0) throw new Error('This file does not look like a list of holdings. Nexus looks for headings such as Holding Name, Owner, Qty and Current Value.');
    const read = await Promise.all(found.map((tab) => workbook.read(tab.info)));
    if (readHoldings(read).lots.length === 0 && readHoldings(read).questions.length === 0) throw new Error('This list has headings but no holdings under them.');
    setAsking(null);
    setFile({ name, workbook, tabs: found, chosen: new Set(found.map((tab) => tab.title)) });
    setTabs(read);
  };

  const open = (picked: File | undefined) => picked && run(async () => {
    if (picked.size > MAX_FILE_BYTES) throw new Error('This file is larger than 25 MB. Remove tabs you do not need from a copy, and choose that.');
    const isText = /\.(csv|tsv|txt)$/i.test(picked.name);
    setIsCsv(isText);
    if (isText) {
      const csv = readCsv(picked.name, await picked.text());
      if (csv.country) await openCsv(picked.name, csv, csv.country);
      else setAsking({ name: picked.name, csv });
      return;
    }
    const workbook = await openWorkbook(await picked.arrayBuffer());
    const found = await findHoldingsTabs(workbook);
    if (found.length === 0) throw new Error('No tab in this file looks like a list of holdings. Nexus looks for headings such as Holding Name, Owner, Qty and Current Value.');
    setFile({ name: picked.name, workbook, tabs: found, chosen: new Set(found.filter((tab) => tab.isSuggested).map((tab) => tab.title)) });
  });

  const read = () => file && run(async () => {
    const read: SheetTab[] = [];
    for (const tab of file.tabs) if (file.chosen.has(tab.title)) read.push(await file.workbook.read(tab.info));
    setTabs(read);
  });

  if (file && tabs) return <SheetPreview fileName={file.name} tabs={tabs} people={people} isCsv={isCsv} onBack={() => { setTabs(null); if (isCsv) setFile(null); }} onCancel={onBack} onSaved={onSaved} />;

  if (asking) {
    return (
      <Step back="Choose another file" onBack={() => { setAsking(null); setError(''); }} title="Which holdings are these?" detail={asking.name}>
        <Answers label="Which holdings are these?" value={undefined} options={[{ value: 'Canada', label: 'Canadian, in dollars' }, { value: 'India', label: 'Indian, in rupees' }]}
          onChange={(country: ListCountry) => void run(() => openCsv(asking.name, asking.csv, country))} />
        {error && <Notice tone="warn" role="alert">{error}</Notice>}
      </Step>
    );
  }

  if (file) {
    const others = file.workbook.tabs.length - file.tabs.length;
    const toggle = (title: string) => {
      const chosen = new Set(file.chosen);
      if (!chosen.delete(title)) chosen.add(title);
      setFile({ ...file, chosen });
    };
    return (
      <Step back="Choose another file" onBack={() => { setFile(null); setError(''); }} title="Which tabs hold your holdings?" detail={file.name}>
        <Panel>
          {file.tabs.map((tab) => (
            <label key={tab.title} className="flex min-h-12 cursor-pointer items-center gap-3 px-4 py-2">
              <input type="checkbox" className="h-5 w-5 accent-action" checked={file.chosen.has(tab.title)} onChange={() => toggle(tab.title)} />
              <span className="font-medium">{tab.title}</span>
              {tab.hidden && <span className={cn('text-sm', MUTED)}>Hidden in your file</span>}
            </label>
          ))}
        </Panel>
        {others > 0 && <p className={cn('text-sm', MUTED)}>{count(others, 'other tab')} will be ignored.</p>}
        {error && <Notice tone="warn" role="alert">{error}</Notice>}
        <MainButton disabled={file.chosen.size === 0 || isReading} onClick={() => void read()}>{isReading ? 'Reading…' : 'See the changes'}</MainButton>
      </Step>
    );
  }

  return (
    <Step back="Update" onBack={onBack} title="My spreadsheet" detail="Brings your whole sheet into Nexus. Upload a newer copy any time to update what changed.">
      <Steps steps={['Open your sheet in Google Sheets.', 'Choose **File**, **Download**, then **Microsoft Excel (.xlsx)**.', 'Choose that file here.']} />
      <div
        onDragOver={(event) => { event.preventDefault(); setIsOver(true); }} onDragLeave={() => setIsOver(false)}
        onDrop={(event) => { event.preventDefault(); setIsOver(false); void open(event.dataTransfer.files[0]); }}
        className={cn('rounded-control border-2 border-dashed p-8 text-center', isOver ? 'border-action bg-soft' : 'border-line bg-card')}
      >
        <p className="mb-3 hidden font-semibold sm:block">Drop the file here</p>
        <input ref={input} type="file" accept=".xlsx,.csv,.tsv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="sr-only" aria-label="Excel or CSV file" tabIndex={-1} onChange={(event) => void open(event.target.files?.[0])} />
        <MainButton disabled={isReading} onClick={() => input.current?.click()}>{isReading ? 'Reading…' : 'Choose file'}</MainButton>
      </div>
      {error && <Notice tone="warn" role="alert">{error}</Notice>}
      <p className={cn('text-sm', MUTED)}>The file stays on this device. Tabs about taxes, pay or transactions are not opened, and nothing is saved until you say so.</p>
      <details>
        <summary className="flex min-h-11 cursor-pointer items-center font-medium text-link">No spreadsheet yet? Start from a list</summary>
        <p className={cn('mb-3 text-sm', MUTED)}>Fill one in and choose it above. A CSV file of your Canadian or Indian holdings works too.</p>
        <Panel>
          {(['Canada', 'India'] as const).map((country) => (
            <div key={country} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
              <span className="font-medium">{country}</span>
              <span className="flex gap-2">
                <PlainButton aria-label={`Empty list for ${country}`} onClick={() => downloadCsv(emptyTemplate(country), `${country.toLowerCase()}_holdings_template.csv`)}>Empty</PlainButton>
                <PlainButton aria-label={`Example list for ${country}`} onClick={() => downloadCsv(exampleList(country), `${country.toLowerCase()}_holdings_example.csv`)}>Example</PlainButton>
              </span>
            </div>
          ))}
        </Panel>
      </details>
    </Step>
  );
}

const FIELD_NAMES: Partial<Record<HoldingField, string>> = { owner: 'who owns each holding', name: 'the name of each holding', quantity: 'the quantity' };

function QuestionCard({ question, people, onSheetAnswer, onMatchAnswer }: {
  key?: React.Key;
  question: SheetQuestion | MatchQuestion;
  people: Person[];
  onSheetAnswer: (change: (given: SheetAnswers) => SheetAnswers) => void;
  onMatchAnswer: (change: (given: MatchAnswers) => MatchAnswers) => void;
}) {
  if (question.kind === 'column') {
    const answer = (column: number) => onSheetAnswer((given) => ({ ...given, columns: { ...given.columns, [question.tab]: { ...given.columns?.[question.tab], [question.field]: column } } }));
    return (
      <>
        <p>Which column of <strong>{question.tab}</strong> says {FIELD_NAMES[question.field] ?? question.field}?</p>
        <Field label="Column">
          <select className={FIELD} value="" onChange={(event) => answer(Number(event.target.value))}>
            <option value="" disabled>Choose…</option>
            {question.choices.map(({ column, label }, index) => <option key={column} value={column}>{label}{question.samples[0]?.[index] ? ` (${question.samples[0][index]})` : ''}</option>)}
            {question.field === 'owner' && <option value={-1}>None, they all belong to one person</option>}
          </select>
        </Field>
      </>
    );
  }
  if (question.kind === 'currency') {
    return (
      <>
        <p>On <strong>{question.tab}</strong>, are U.S. holdings in U.S. or Canadian dollars?</p>
        <p className={cn('text-sm', MUTED)}>{count(question.count, 'purchase')}, such as {question.example}. The sheet only shows “$”.</p>
        <Answers label="Currency of U.S. holdings" value={undefined} options={[{ value: 'USD', label: 'U.S. dollars' }, { value: 'CAD', label: 'Canadian dollars' }]}
          onChange={(currency: StatementCurrency) => onSheetAnswer((given) => ({ ...given, usCurrency: { ...given.usCurrency, [question.tab]: currency } }))} />
      </>
    );
  }
  if (question.kind === 'cash') {
    return (
      <>
        <p>Is <strong>{question.name}</strong> cash or a fund?</p>
        <p className={cn('text-sm', MUTED)}>{question.account}. The sheet has an amount for it, but no ticker.</p>
        <Answers label={`What ${question.name} is`} value={undefined} options={[{ value: 'cash', label: 'Cash' }, { value: 'fund', label: 'A fund or something else' }]}
          onChange={(answer: 'cash' | 'fund') => onSheetAnswer((given) => ({ ...given, cash: { ...given.cash, [question.id]: answer } }))} />
      </>
    );
  }
  if (question.kind === 'owner') {
    // An address nothing belongs to is someone who is, or can be added, under their name.
    const named = people.filter((person) => !person.name.includes('@') || person.hasHoldings);
    const choices = named.length > 0 ? named : people;
    return (
      <>
        <p>{question.owner ? <>Who is <strong>{question.owner}</strong> in Nexus?</> : <>Who owns the {count(question.count, 'purchase')} without an owner?</>}</p>
        <Answers label={`Owner ${question.owner}`} value={undefined}
          options={[...choices.map((person) => ({ value: person.label, label: person.name })), ...(question.owner ? [{ value: 'new', label: `Add ${question.owner}` }] : [])]}
          onChange={(owner) => onMatchAnswer((given) => ({ ...given, owners: { ...given.owners, [question.owner]: owner } }))} />
      </>
    );
  }
  return (
    <>
      <p>Is <strong>{question.sheet}</strong> in your sheet the same account as <strong>{question.nexus}</strong> in Nexus?</p>
      <p className={cn('text-sm', MUTED)}>{question.personName}, {count(question.count, 'holding')} in both, such as {question.example}.</p>
      <Answers label={`${question.sheet} and ${question.nexus}`} value={undefined} options={[{ value: 'same', label: 'Yes, the same' }, { value: 'different', label: 'No, a different one' }]}
        onChange={(answer: 'same' | 'different') => onMatchAnswer((given) => ({ ...given, places: { ...given.places, [question.id]: answer } }))} />
    </>
  );
}

function Totals({ totals, hasLeftOut }: { totals: PersonTotal[]; hasLeftOut: boolean }) {
  const cell = 'px-3 pb-1 pt-2.5 text-right tabular-nums sm:px-4';
  return (
    <section>
      <h3 className="mb-2 font-semibold">Totals</h3>
      <div className="overflow-x-auto rounded-control border border-line bg-card">
        <table className="w-full text-sm">
          <thead className={MUTED}><tr className="border-b border-line">
            <th scope="col" className={cn(cell, 'pb-2.5 text-left font-medium')}>Person</th>
            <th scope="col" className={cn(cell, 'hidden pb-2.5 font-medium sm:table-cell')}>Nexus now</th>
            <th scope="col" className={cn(cell, 'pb-2.5 font-medium')}>Your sheet</th>
            <th scope="col" className={cn(cell, 'pb-2.5 font-medium')}>Nexus after</th>
          </tr></thead>
          {totals.map((total) => {
            const whole = (value: number) => (Number.isFinite(value) ? value.toLocaleString('en-CA', { style: 'currency', currency: total.currency, currencyDisplay: 'narrowSymbol', maximumFractionDigits: 0 }) : 'No rate');
            return (
              <tbody key={`${total.person}|${total.currency}`} className="border-b border-line last:border-0">
                <tr>
                  <th scope="row" className={cn(cell, 'text-left font-medium')}>{total.person} <span className={cn('font-normal', MUTED)}>{total.currency}</span></th>
                  <td className={cn(cell, 'hidden sm:table-cell', MUTED)}>{whole(total.before)}</td>
                  <td className={cell}>{whole(total.sheet)}</td>
                  <td className={cn(cell, 'font-semibold')}>{whole(total.after)}</td>
                </tr>
                <tr><td colSpan={4} className={cn('px-3 pb-2.5 sm:px-4', MUTED)}>{total.note}</td></tr>
              </tbody>
            );
          })}
        </table>
      </div>
      <p className={cn('mt-2 text-sm', MUTED)}>U.S. dollars are included in Canadian dollars.{hasLeftOut ? ' Rows your sheet does not count, such as “Gold (used)”, are not in its total here.' : ''}</p>
    </section>
  );
}

function Rows<T>({ title, items, render }: { title?: string; items: T[]; render: (item: T) => React.ReactNode }) {
  const [isAll, setIsAll] = useState(false);
  if (items.length === 0) return null;
  return (
    <Panel title={title && `${title} (${items.length})`}>
      {(isAll ? items : items.slice(0, FIRST_ROWS)).map(render)}
      {!isAll && items.length > FIRST_ROWS && <button type="button" onClick={() => setIsAll(true)} className="min-h-11 w-full px-4 text-left text-sm font-medium text-link hover:underline">Show all {items.length}</button>}
    </Panel>
  );
}

function Line({ title, note, right, rightNote, value, children }: { key?: React.Key; title: string; note: string; right?: React.ReactNode; rightNote?: string; value?: { amount: number; currency: string }; children?: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 px-4 py-2.5">
      <div className="min-w-0"><p className="break-words font-semibold">{title}</p><p className={cn('text-sm', MUTED)}>{note}</p>{children}</div>
      {right && <div className="max-w-[45%] shrink-0 text-right tabular-nums sm:max-w-none"><p>{right}</p>{rightNote && <p className={cn('text-sm', MUTED)}>{rightNote}</p>}{value && <CanadianValue value={value.amount} currency={value.currency} />}</div>}
    </div>
  );
}

const isAmount = (holding: SheetHolding) => holding.quantity.sheet === holding.quantity.nexus || (!holding.symbol && holding.quantity.sheet === 1);

function HoldingLine({ holding }: { key?: React.Key; holding: SheetHolding }) {
  const isNew = holding.status === 'added';
  const show = (side: 'sheet' | 'nexus') => (isAmount(holding) ? formatMoney(holding.value[side], holding.currency) : formatQuantity(holding.quantity[side]));
  const isMoved = !isNew && show('sheet') !== show('nexus');
  const purchases = holding.purchases > 1 ? `, ${holding.purchases} purchases` : '';
  return (
    <Line
      title={holding.symbol && holding.symbol !== holding.name.toUpperCase() ? `${holding.symbol}, ${holding.name}` : holding.name}
      note={`${holding.personName}, ${holding.place}${purchases}`}
      right={isNew ? show('sheet') : isMoved ? <>{show('nexus')} <span aria-hidden>→</span><span className="sr-only">to</span> <strong>{show('sheet')}</strong></> : `Adds ${holding.detail}`}
      rightNote={isNew ? (isAmount(holding) ? '' : formatMoney(holding.value.sheet, holding.currency)) : isMoved && holding.detail ? `Also ${holding.detail}` : ''}
      value={isNew || (isMoved && isAmount(holding)) ? { amount: holding.value.sheet, currency: holding.currency } : undefined}
    />
  );
}

function SheetPreview({ fileName, tabs, people, isCsv, onBack, onCancel, onSaved }: {
  fileName: string; tabs: SheetTab[]; people: Person[]; isCsv: boolean; onBack: () => void; onCancel: () => void; onSaved: (result: SheetResult) => void;
}) {
  const {
    assets, savedAssets, assetClasses, baseCurrency, primaryCurrency, secondaryCurrency, householdFinance, dailyTotals, changeMonths, changeBase, dividends = [], dividendPeriods = [], trades = [], tradePeriods = [], taxPools = [], rightNumbers = [], rates, sources, sharedIntegrationMembers,
    applyHoldingsUpdate, tryInTestPortfolio, isTestPortfolio,
  } = usePortfolio();
  const [sheetAnswers, setSheetAnswers] = useState<SheetAnswers>({});
  const [matchAnswers, setMatchAnswers] = useState<MatchAnswers>({});
  // Answers about the sheet itself hold for the next copy too. They stay on this device.
  const answersKey = `sheetAnswers:${useAuth().user?.uid ?? ''}`;
  useEffect(() => {
    let isCurrent = true;
    void getSetting<{ sheet: SheetAnswers; owners?: MatchAnswers['owners'] }>(answersKey).then((kept) => {
      if (!isCurrent || !kept) return;
      setSheetAnswers((given) => (Object.keys(given).length > 0 ? given : kept.sheet));
      setMatchAnswers((given) => (Object.keys(given).length > 0 || !kept.owners ? given : { owners: kept.owners }));
    }).catch(() => {});
    return () => { isCurrent = false; };
  }, [answersKey]);
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [isPicking, setIsPicking] = useState(false);
  const [backup, setBackup] = useState<'none' | 'needed' | 'done'>('none');
  const [saving, setSaving] = useState<'main' | 'test' | null>(null);
  const [error, setError] = useState('');

  const reading: SheetReading = useMemo(() => readHoldings(tabs, sheetAnswers), [tabs, sheetAnswers]);
  const connected = useMemo(() => assets.filter((asset) => asset.sourceManaged), [assets]);
  const connections = useMemo(() => sharedIntegrationMembers.flatMap(({ member, splitwise }): Connection[] => (
    splitwise.summary || splitwise.status.connected ? [{ provider: 'splitwise', owner: (findPerson(people, member.label) ?? findPerson(people, member.email))?.label ?? member.label }] : [])), [sharedIntegrationMembers, people]);
  // A CSV is about one country, so it says nothing about holdings in the other.
  const isAbout = useMemo(() => {
    const countries = new Set<string>(reading.lots.map((lot) => lot.country));
    return (asset: Asset) => !isCsv || countries.has(asset.country);
  }, [reading, isCsv]);
  const plan: SheetPlan = useMemo(() => {
    const whole = planSheet({ lots: reading.lots, assets: savedAssets, connected, connections, people, rates, answers: matchAnswers });
    return { ...whole, onlyInNexus: whole.onlyInNexus.filter(({ change }) => isAbout(change.before!)) };
  }, [reading, savedAssets, connected, connections, people, rates, matchAnswers, isAbout]);
  const totals = useMemo(() => compareTotals({ plan, assets: savedAssets.filter(isAbout), connected: connected.filter(isAbout), removed, people, rates }), [plan, savedAssets, connected, removed, people, rates, isAbout]);
  const questions = [...reading.questions, ...plan.questions];
  const answered = [...Object.values(sheetAnswers.columns ?? {}).flatMap((columns) => Object.keys(columns ?? {})), ...Object.keys(sheetAnswers.usCurrency ?? {}), ...Object.keys(sheetAnswers.cash ?? {}), ...Object.keys(matchAnswers.owners ?? {}), ...Object.keys(matchAnswers.places ?? {})].length;
  const isAsking = questions.length > 0;
  const removals = plan.onlyInNexus.filter(({ change }) => removed.has(change.id)).length;
  const summary = describeSheetPlan(plan, removals);
  const isNothing = summary === 'Nothing has changed';
  const added = plan.holdings.filter((holding) => holding.status === 'added');
  const changed = plan.holdings.filter((holding) => holding.status === 'changed');
  const same = plan.holdings.length - added.length - changed.length;
  const isFirst = !isTestPortfolio && !sources.some((record) => record.platformId === SPREADSHEET_ID);
  const isOddMatch = mayHaveMissed(plan, savedAssets);

  const save = async (where: 'main' | 'test') => {
    setSaving(where);
    setError('');
    const update = { changes: listChanges(plan, removed), source: { platformId: SPREADSHEET_ID, platformName: 'My spreadsheet', owner: '', method: 'file' as const }, summary, withoutUndo: where === 'test' || isTestPortfolio || backup === 'done' };
    try {
      onSaved({ undo: where === 'test' ? await tryInTestPortfolio(update) : await applyHoldingsUpdate(update), summary, isTest: where === 'test' || isTestPortfolio });
      void saveSetting(answersKey, { sheet: sheetAnswers, owners: matchAnswers.owners ?? {} }).catch(() => {});
    } catch (failure) {
      if (failure instanceof UndoTooLargeError) setBackup('needed');
      else setError(messageOf(failure));
      setSaving(null);
    }
  };
  const downloadBackup = () => {
    downloadExportFile(buildExportPayload({ assets: savedAssets, assetClasses, baseCurrency, primaryCurrency, secondaryCurrency, householdFinance, dailyTotals, changeMonths, changeBase, dividends, dividendPeriods, trades, tradePeriods, taxPools, rightNumbers }));
    setBackup('done');
  };

  const toggle = ({ change }: OnlyInNexus) => setRemoved((given) => {
    const next = new Set(given);
    if (!next.delete(change.id)) next.add(change.id);
    return next;
  });

  const UpdateButton = isFirst ? PlainButton : MainButton;
  const TestButton = isFirst ? MainButton : PlainButton;
  const updateButton = (
    <UpdateButton disabled={saving !== null || backup === 'needed'} onClick={() => void save('main')}>
      {saving === 'main' ? 'Saving…' : isTestPortfolio ? 'Update test portfolio' : isNothing ? 'Mark as up to date' : 'Update my portfolio'}
    </UpdateButton>
  );
  const testButton = <TestButton disabled={saving !== null} onClick={() => void save('test')}>{saving === 'test' ? 'Copying…' : 'Try in a separate test portfolio'}</TestButton>;

  return (
    <Step back={isCsv ? 'Choose another file' : 'Choose tabs'} onBack={onBack} title={isAsking ? 'A quick question' : 'Check the changes'} detail={`${fileName}: ${count(reading.lots.length, 'purchase')}, ${count(plan.holdings.length, 'holding')}`}>
      {isAsking ? (
        <section className="space-y-3 rounded-control border-2 border-action bg-card p-5">
          <p className={cn('text-sm', MUTED)}>{questions.length === 1 ? 'Last question' : `${questions.length} questions left`}</p>
          <QuestionCard key={questions[0].id} question={questions[0]} people={people} onSheetAnswer={setSheetAnswers} onMatchAnswer={setMatchAnswers} />
        </section>
      ) : (
        <>
          <p className="text-lg font-semibold">{[summary, same > 0 && `${same} the same`, plan.onlyInNexus.length > removals && `${plan.onlyInNexus.length - removals} only in Nexus`].filter(Boolean).join(', ')}</p>
          {isOddMatch && <Notice tone="warn">{added.length} holdings look new, although Nexus already has {savedAssets.length}. Nexus may not have recognised them. Try the test portfolio first and check for doubles.</Notice>}
          <Totals totals={totals} hasLeftOut={reading.lots.some((lot) => lot.leftOut)} />
          <Rows title="Changed" items={changed} render={(holding: SheetHolding) => <HoldingLine key={holding.id} holding={holding} />} />
          <Rows title="New" items={added} render={(holding: SheetHolding) => <HoldingLine key={holding.id} holding={holding} />} />
          {plan.onlyInNexus.length > 0 && (
            <section className="space-y-3">
              <div>
                <h3 className="font-semibold">Only in Nexus ({plan.onlyInNexus.length})</h3>
                <p className={cn('text-sm', MUTED)}>Your sheet does not list {plan.onlyInNexus.length === 1 ? 'this one' : 'these'}. {plan.onlyInNexus.length === 1 ? 'It may be' : 'They may be'} old, or added in Nexus only.</p>
              </div>
              <Answers label="Holdings only in Nexus" value={isPicking ? 'pick' : 'keep'} options={[{ value: 'keep', label: 'Keep all' }, { value: 'pick', label: 'Pick what to remove' }]}
                onChange={(answer: 'keep' | 'pick') => { setIsPicking(answer === 'pick'); setRemoved(new Set()); }} />
              {isPicking && (
                <button type="button" className="min-h-11 text-sm font-medium underline" onClick={() => setRemoved(removals === plan.onlyInNexus.length ? new Set() : new Set(plan.onlyInNexus.map(({ change }) => change.id)))}>
                  {removals === plan.onlyInNexus.length ? 'Tick none' : `Tick all ${plan.onlyInNexus.length}`}
                </button>
              )}
              <Rows items={plan.onlyInNexus} render={(item: OnlyInNexus) => (
                <Line key={item.change.id} title={item.change.name} note={[`${item.personName}, ${item.place}`, item.note].filter(Boolean).join('. ')} right={formatMoney(item.value, item.change.before!.currency)} value={{ amount: item.value, currency: item.change.before!.currency }}>
                  {isPicking && (
                    <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
                      <input type="checkbox" className="h-5 w-5 accent-action" checked={removed.has(item.change.id)} onChange={() => toggle(item)} />Remove from Nexus
                    </label>
                  )}
                </Line>
              )} />
            </section>
          )}
          <Rows title="Left out" items={plan.leftOut} render={(item: SheetPlan['leftOut'][number]) => <Line key={item.id} title={item.name} note={`${item.personName}. ${item.reason}.`} />} />
          <Rows title="Could not be read" items={reading.problems} render={(item: SheetProblem) => <Line key={`${item.tab}:${item.row}`} title={item.name} note={`${item.tab}, row ${item.row}: ${item.reason}.`} />} />
          {reading.notes.length > 0 && <Notice tone="warn"><ul className="space-y-1">{reading.notes.map((note) => <li key={note}>{note}</li>)}</ul></Notice>}
        </>
      )}
      {answered > 0 && <button type="button" className="min-h-11 text-sm font-medium underline" onClick={() => { setSheetAnswers({}); setMatchAnswers({}); }}>Change my answers</button>}
      {error && <Notice tone="warn" role="alert">{error}</Notice>}
      {!isAsking && (
        <div className="sticky bottom-0 -mx-4 border-t border-line bg-page/95 px-4 py-3 backdrop-blur sm:mx-0 sm:px-0">
          {backup !== 'none' && (
            <div className="mb-3">
              <Notice tone="warn" role="alert">
                {backup === 'needed'
                  ? <>This import is too large to keep an Undo for, so nothing was changed. Download a backup of your holdings first. You can bring it back in Settings. <button type="button" className="min-h-11 font-medium underline" onClick={downloadBackup}>Download backup</button></>
                  : 'Backup downloaded. You can go ahead now. This import cannot be undone from Update.'}
              </Notice>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3">
            {isFirst
              ? <>{testButton}{updateButton}</>
              : <>{updateButton}{!isTestPortfolio && testButton}</>}
            <PlainButton disabled={saving !== null} onClick={onCancel}>Cancel</PlainButton>
          </div>
          <p className={cn('mt-2 text-sm', MUTED)}>
            {isTestPortfolio || backup !== 'none' ? '' : 'The test portfolio is only on this device. '}{backup === 'none' ? 'You can undo an update for up to 30 days.' : ''}{removals === 0 && plan.onlyInNexus.length > 0 ? ' Nothing is removed.' : ''}
          </p>
        </div>
      )}
    </Step>
  );
}

/** What was saved, with Undo in the same place. */
export function SheetSaved({ result, onDone, onOpenHoldings }: { result: SheetResult; onDone: () => void; onOpenHoldings: () => void }) {
  const { undoHoldingsUpdate, removeTestPortfolio } = usePortfolio();
  const [state, setState] = useState<'saved' | 'busy' | 'undone'>('saved');
  const [kept, setKept] = useState(0);
  const [error, setError] = useState('');
  const act = async (work: () => Promise<void>) => {
    setState('busy');
    setError('');
    try {
      await work();
    } catch (failure) {
      setError(messageOf(failure));
      setState('saved');
    }
  };
  const isUndone = state === 'undone';
  return (
    <Step back="Update" onBack={onDone} title={isUndone ? 'Undone' : result.isTest ? 'Your test portfolio is ready' : 'Saved'} detail="My spreadsheet">
      <p role="status" className="text-lg font-semibold">
        {isUndone ? `Your holdings are back as they were${kept > 0 ? `, except ${kept} you edited since` : ''}.` : result.summary}
      </p>
      {!isUndone && result.isTest && <Notice>It is a copy on this device only, so it does not appear on your phone or for anyone else. Your real portfolio has not changed. Holdings that a connection brings in, such as Upstox, are not in the copy.</Notice>}
      {error && <Notice tone="warn" role="alert">{error}</Notice>}
      <div className="flex flex-wrap gap-3">
        <MainButton disabled={state === 'busy'} onClick={onOpenHoldings}>See my holdings</MainButton>
        {!isUndone && <PlainButton disabled={state === 'busy'} onClick={() => void act(async () => { setKept(await undoHoldingsUpdate(result.undo)); setState('undone'); })}>Undo</PlainButton>}
        {result.isTest && <PlainButton disabled={state === 'busy'} onClick={() => void act(async () => { await removeTestPortfolio(); onDone(); })}>Remove test portfolio</PlainButton>}
      </div>
    </Step>
  );
}
