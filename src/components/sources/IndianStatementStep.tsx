import React, { useMemo, useRef, useState } from 'react';
import { usePortfolio } from '../../store/PortfolioContext';
import type { HoldingChange } from '../../lib/holdingsUpdate';
import { PasswordError, readIndianStatement } from '../../lib/indianStatement';
import type { CasStatement } from '../../lib/indianStatement';
import { findNewerUpdate, LEAVE_OUT, planIndianStatement, suggestPerson } from '../../lib/indianStatement/plan';
import type { CasQuestion } from '../../lib/indianStatement/plan';
import { INDIAN_STATEMENT, INDIAN_STATEMENT_DAYS, INDIAN_STATEMENT_ID } from '../../lib/platforms';
import { findPerson, peopleToChoose, personNamed, SPREADSHEET_ID } from '../../lib/sources';
import type { HoldingsUndo, Person } from '../../lib/sources';
import { cn } from '../../lib/utils';
import { Answers, Field, FIELD, formatMoney, formatQuantity, MainButton, messageOf, Notice, Panel, PlainButton, SOMEBODY_ELSE, Step, Steps } from './parts';
import { ReviewChanges, Saved } from './Preview';
import { MissingSymbols } from './SymbolsStep';

const GUIDE = [
  'Find the monthly e-mail from **CDSL** or **NSDL** with your Consolidated Account Statement, and save its PDF.',
  'For funds only, you can ask **CAMS** or **KFintech** for a statement. Choose **Detailed**, and a period from before your first purchase.',
  'Choose the PDF below and type its password. For CDSL and NSDL it is usually your **PAN in capital letters**.',
];
const dayOf = (at: number) => new Date(at).toLocaleDateString('en-CA', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });

/** Reads a Consolidated Account Statement on this device, asks who is who, and shows every change before saving. */
export function IndianStatementStep({ people, back, onBack, onDone, onFindSymbols }: { people: Person[]; back: string; onBack: () => void; onDone: () => void; onFindSymbols: () => void }) {
  const [statement, setStatement] = useState<CasStatement | null>(null);
  const [saved, setSaved] = useState<{ undo: HoldingsUndo; applied: HoldingChange[] } | null>(null);
  if (saved) return <Saved undo={saved.undo} applied={saved.applied} title={INDIAN_STATEMENT} onDone={onDone}><MissingSymbols onFind={onFindSymbols} /></Saved>;
  if (statement) return <IndianStatementPreview statement={statement} people={people} onBack={() => setStatement(null)} onCancel={onDone} onSaved={(undo, applied) => setSaved({ undo, applied })} />;
  return <ChooseStep back={back} onBack={onBack} onRead={setStatement} />;
}

function ChooseStep({ back, onBack, onRead }: { back: string; onBack: () => void; onRead: (statement: CasStatement) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState('');
  const [isReading, setIsReading] = useState(false);
  const [isOver, setIsOver] = useState(false);
  const [error, setError] = useState('');

  const choose = (chosen: File | undefined) => {
    if (!chosen) return;
    setFile(chosen);
    setError('');
  };
  const read = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!file || isReading) return;
    setIsReading(true);
    setError('');
    try {
      const statement = await readIndianStatement(new Uint8Array(await file.arrayBuffer()), password);
      setPassword('');
      onRead(statement);
    } catch (failure) {
      if (!(failure instanceof PasswordError)) setPassword('');
      setError(messageOf(failure));
      setIsReading(false);
    }
  };

  return (
    <Step back={back} onBack={onBack} title={INDIAN_STATEMENT} detail="About 3 minutes, once a month. Stocks, funds and bonds in one PDF.">
      <Steps steps={GUIDE} />
      <form onSubmit={(event) => void read(event)} className="space-y-4">
        <div
          onDragOver={(event) => { event.preventDefault(); setIsOver(true); }} onDragLeave={() => setIsOver(false)}
          onDrop={(event) => { event.preventDefault(); setIsOver(false); choose(event.dataTransfer.files[0]); }}
          className={cn('rounded-control border-2 border-dashed p-6 text-center', isOver ? 'border-action bg-soft' : 'border-line bg-card')}
        >
          <p className="mb-3 break-words font-semibold" role="status">{file ? 'PDF chosen' : <span className="hidden sm:inline">Drop the PDF here</span>}</p>
          <input ref={input} type="file" accept="application/pdf,.pdf" className="sr-only" aria-label="Statement PDF" tabIndex={-1} onChange={(event) => { choose(event.target.files?.[0]); event.target.value = ''; }} />
          <PlainButton onClick={() => input.current?.click()}>{file ? 'Choose another PDF' : 'Choose PDF'}</PlainButton>
        </div>
        <Field label="Password of the PDF" hint="Leave it empty if the PDF opens without one.">
          <input className={FIELD} type="password" autoComplete="off" autoCapitalize="off" spellCheck={false} value={password} onChange={(event) => setPassword(event.target.value)} />
        </Field>
        {error && <Notice tone="warn" role="alert">{error}</Notice>}
        <MainButton type="submit" disabled={!file || isReading}>{isReading ? 'Reading…' : 'Read the statement'}</MainButton>
      </form>
      <p className="text-sm text-mute">The PDF is read on this device, then discarded. The PDF, its password, and the PAN, folio numbers, address and e-mail in it are never sent, saved or logged. You see every change before anything is saved.</p>
    </Step>
  );
}

function IndianStatementPreview({ statement, people: known, onBack, onCancel, onSaved }: { statement: CasStatement; people: Person[]; onBack: () => void; onCancel: () => void; onSaved: (undo: HoldingsUndo, applied: HoldingChange[]) => void }) {
  const { assets, savedAssets, sources } = usePortfolio();
  const [holders, setHolders] = useState<Record<string, string>>(() => Object.fromEntries(statement.holders.flatMap(({ key, name }) => {
    const label = suggestPerson(name, known);
    return label ? [[key, label]] : [];
  })));
  const [typed, setTyped] = useState<Record<string, string>>({});
  // Two holders with the same new name are one person.
  const people = useMemo(() => (Object.values(typed) as string[]).reduce<Person[]>((all, name) => {
    const person = personNamed(all, name);
    return person && !all.includes(person) ? [...all, person] : all;
  }, known), [known, typed]);
  /** The person's label for each holder. Empty until a name is typed. */
  const named = useMemo(() => Object.fromEntries(Object.entries(holders).map(([key, label]) => [key, label === SOMEBODY_ELSE ? personNamed(people, typed[key] ?? '')?.label ?? '' : label])), [holders, typed, people]);
  const [isKnown, setIsKnown] = useState(false);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [useCosts, setUseCosts] = useState<Record<string, boolean>>({});
  const [choices, setChoices] = useState<Record<string, boolean>>({});

  const plan = useMemo(() => planIndianStatement({
    // Prices only this device knows must not be saved, so the saved rows are compared.
    assets: [...savedAssets, ...assets.filter((asset) => asset.sourceManaged)], statement, people, holders: named, answers, useCosts,
  }), [savedAssets, assets, statement, people, named, answers, useCosts]);

  const isAnswered = statement.holders.every(({ key }) => named[key]) && Object.values(named).some((label) => label !== LEAVE_OUT);
  const covered = people.filter(({ label }) => Object.values(named).includes(label));
  const detail = `${statement.issuer}, as of ${dayOf(statement.asOf)}.`;
  if (!isKnown) {
    return (
      <Step back="Choose another PDF" onBack={onBack} title="Who is who?" detail={detail}>
        <Panel>
          {statement.holders.map((holder) => (
            <div key={holder.key} className="space-y-2 px-4 py-3">
              <p className="font-semibold">{holder.name}</p>
              <ul className="text-sm text-mute">{statement.accounts.filter(({ holderKey }) => holderKey === holder.key).map(({ key, label, holdings }) => <li key={key}>{label}: {holdings.length} {holdings.length === 1 ? 'holding' : 'holdings'}</li>)}</ul>
              {/ and /.test(holder.name) && <p className="text-sm">A joint account belongs to one person in Nexus. Choose whose it is.</p>}
              <Answers
                label={`Who is ${holder.name}`} value={holders[holder.key]} onChange={(label) => setHolders((given) => ({ ...given, [holder.key]: label }))}
                options={[...peopleToChoose(known).map(({ label, name }) => ({ value: label, label: name })), { value: SOMEBODY_ELSE, label: 'Somebody else' }, { value: LEAVE_OUT, label: 'Leave out' }]}
              />
              {holders[holder.key] === SOMEBODY_ELSE && <Field label="Their name"><input className={FIELD} autoComplete="off" maxLength={60} value={typed[holder.key] ?? ''} onChange={(event) => setTyped((given) => ({ ...given, [holder.key]: event.target.value }))} /></Field>}
            </div>
          ))}
        </Panel>
        <div className="flex flex-wrap items-center gap-3">
          <MainButton disabled={!isAnswered} onClick={() => setIsKnown(true)}>See the changes</MainButton>
          <PlainButton onClick={onCancel}>Cancel</PlainButton>
        </div>
      </Step>
    );
  }

  const alike = plan.questions.filter(({ suggested }) => suggested);
  // After their holdings were deleted, there is nothing newer to turn back.
  const newer = savedAssets.some(({ owner }) => covered.some(({ aliases }) => aliases.includes(owner))) ? findNewerUpdate(statement, sources, covered) : undefined;
  const reasons = [
    ...(newer ? [`This statement is from ${dayOf(statement.asOf)}. ${newer.platformId === SPREADSHEET_ID ? 'Your spreadsheet' : newer.platformName} was updated later, on ${dayOf(newer.asOf ?? newer.updatedAt!)}. Saving can bring back older numbers.`]
      : Date.now() - statement.asOf > INDIAN_STATEMENT_DAYS * 86_400_000 ? [`This statement is from ${dayOf(statement.asOf)}. A newer one may be in your e-mail.`] : []),
    ...statement.problems,
  ];
  // Somebody whose holdings were not compared keeps the old date.
  const updated = covered.filter(({ label }) => plan.updated.includes(label));
  const [source, ...otherSources] = (updated.length > 0 ? updated : covered.slice(0, 1)).map(({ label }) => ({
    platformId: INDIAN_STATEMENT_ID, platformName: INDIAN_STATEMENT, method: 'file' as const, asOf: statement.asOf,
    owner: sources.find((record) => record.platformId === INDIAN_STATEMENT_ID && findPerson(people, record.owner)?.label === label)?.owner ?? label,
  }));
  return (
    <Step back="Who is who?" onBack={() => { setIsKnown(false); setAnswers({}); setUseCosts({}); setChoices({}); }} title={INDIAN_STATEMENT} detail={`${detail} ${covered.map(({ name }) => name).join(' and ')}.`}>
      {plan.questions.length > 0 && (
        <Panel title="Nexus needs to know">
          {alike.length > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <p className="min-w-0 flex-1">{alike.length} holdings look like one you already have. Check the names below.</p>
              <PlainButton onClick={() => setAnswers((given) => ({ ...given, ...Object.fromEntries(alike.map(({ id, suggested }) => [id, suggested!])) }))}>All {alike.length} are the same</PlainButton>
            </div>
          )}
          {plan.questions.map((question) => <Question key={question.id} question={question} onAnswer={(value) => setAnswers((given) => ({ ...given, [question.id]: value }))} />)}
        </Panel>
      )}
      {Object.keys(answers).length > 0 && <button type="button" className="min-h-11 text-sm font-medium underline" onClick={() => setAnswers({})}>Change my answers</button>}
      <ReviewChanges
        changes={plan.changes} choices={choices} onChoose={(id, remove) => setChoices((given) => ({ ...given, [id]: remove }))} source={source} otherSources={otherSources} isSorting={updated.length === 0} notes={plan.notes}
        {...(reasons.length > 0 ? { warning: { title: 'Check this before you save', reasons, accept: 'I have checked it, save anyway' } } : {})}
        onSaved={onSaved} onCancel={onCancel}
      >
        {plan.unchanged > 0 && <p className="text-mute">{plan.unchanged} already {plan.unchanged === 1 ? 'agrees' : 'agree'}.</p>}
        {plan.costs.length > 0 && (
          <Panel title="The statement has another cost">
            <p className="px-4 py-3 text-sm text-mute">Your own cost stays unless you tick the one from the statement.</p>
            {plan.costs.map((cost) => (
              <label key={cost.id} className="flex min-h-11 items-center gap-3 px-4 py-3">
                <input type="checkbox" className="h-5 w-5 shrink-0 accent-action" checked={useCosts[cost.id] ?? false} onChange={(event) => setUseCosts((given) => ({ ...given, [cost.id]: event.target.checked }))} />
                <span className="min-w-0 flex-1"><span className="block font-semibold">{cost.name}</span><span className="block text-sm text-mute">{cost.isAfterChange ? `The units changed. Without this, your cost is an estimate: ${formatMoney(cost.saved, 'INR')}` : `Yours: ${formatMoney(cost.saved, 'INR')}`}</span></span>
                <span className="shrink-0 text-right tabular-nums"><span className="block text-sm text-mute">Statement</span>{formatMoney(cost.stated, 'INR')}</span>
              </label>
            ))}
          </Panel>
        )}
      </ReviewChanges>
    </Step>
  );
}

function Question({ question, onAnswer }: { key?: React.Key; question: CasQuestion; onAnswer: (value: string) => void }) {
  const { reason, name, units, where, person, options } = question;
  return (
    <div className="space-y-2 px-4 py-3">
      <p>{reason === 'same' ? <>Is <strong>{name}</strong> one of these?</> : <>Which one is <strong>{name}</strong>?</>} <span className="text-mute">{formatQuantity(units)} units, {where}, {person}</span></p>
      <Answers label={`Match for ${name}, ${where}`} value={undefined} options={options} onChange={onAnswer} />
    </div>
  );
}
