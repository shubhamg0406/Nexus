import React, { useMemo, useState } from 'react';
import { useAuth } from '../../store/AuthContext';
import { useConnectedAccounts } from '../../store/ConnectedAccountsContext';
import { usePortfolio } from '../../store/PortfolioContext';
import type { HoldingChange } from '../../lib/holdingsUpdate';
import { getPlatform, PLATFORMS } from '../../lib/platforms';
import type { Platform, SourceMethod } from '../../lib/platforms';
import { describeDay, findPerson, listPeople, listRestorePoints, listSources, RESTORE_DAYS, sourceKey, SPREADSHEET_ID } from '../../lib/sources';
import type { HoldingsUndo, LiveConnection, Person, RestorePoint, SourceRecord, SourceRow } from '../../lib/sources';
import type { Statement, StatementCurrency } from '../../lib/statements/types';
import { cn } from '../../lib/utils';
import { FileStep } from './FileStep';
import { HandStep } from './HandStep';
import { IbkrStep } from './IbkrStep';
import { Field, FIELD, MainButton, messageOf, Notice, Panel, PlainButton, Step } from './parts';
import { Saved, StatementPreview } from './Preview';
import { SheetSaved, SpreadsheetStep } from './SpreadsheetStep';
import type { SheetResult } from './SpreadsheetStep';

type Target = { platform: Platform; person: Person; method: SourceMethod; from: 'list' | 'add' };
type Screen =
  | { name: 'list' }
  | { name: 'add' }
  | { name: 'sheet' }
  | { name: 'sheet-saved'; result: SheetResult }
  | { name: 'update'; target: Target }
  | { name: 'preview'; target: Target; statement: Statement; accessEndsAt?: number | null }
  | { name: 'saved'; target: Target; undo: HoldingsUndo; applied: HoldingChange[] };

const DAY = 86_400_000;

function SourceLine({ row, person, button, onPress, isBusy }: { key?: React.Key; row: SourceRow; person: Person; button: string | null; onPress: () => void; isBusy: boolean }) {
  const isDue = row.state === 'due';
  return (
    <div className="grid grid-cols-[1fr_auto] items-center gap-x-4 px-4 py-3 sm:grid-cols-[1fr_1fr_auto]">
      <p className="min-w-0 break-words font-semibold">{row.platform.id ? row.platform.name : 'Other holdings'} <span className="inline-block font-normal text-slate-500 dark:text-slate-400">· {person.name}</span></p>
      <div className="col-start-1 row-start-2 text-sm sm:col-start-2 sm:row-start-1">
        <p className={cn('sm:text-base', isDue && 'font-semibold text-amber-800 dark:text-amber-300')}>{row.headline}</p>
        <p className="text-slate-500 dark:text-slate-400">{row.detail}</p>
      </div>
      <div className="col-start-2 row-span-2 row-start-1 sm:col-start-3 sm:row-span-1">
        {button && (isDue
          ? <MainButton className="w-28 px-2" disabled={isBusy} onClick={onPress} aria-label={`${button} ${row.platform.name}, ${person.name}`}>{isBusy ? 'Wait…' : button}</MainButton>
          : <PlainButton className="w-28 px-2" disabled={isBusy} onClick={onPress} aria-label={`${button} ${row.platform.name}, ${person.name}`}>{isBusy ? 'Wait…' : button}</PlainButton>)}
      </div>
    </div>
  );
}

const METHOD_TEXT: Record<SourceMethod, { title: string; note: string }> = {
  direct: { title: 'Connect directly', note: 'Refreshes with one tap.' },
  file: { title: 'Upload a file', note: 'Works if the platform lets you download your holdings as CSV.' },
  hand: { title: 'Enter by hand', note: 'Best for one or two holdings.' },
};

function AddStep({ people, onBack, onChoose }: { people: Person[]; onBack: () => void; onChoose: (platform: Platform, person: Person, method: SourceMethod) => void }) {
  const [platformId, setPlatformId] = useState('');
  const [otherName, setOtherName] = useState('');
  const [owner, setOwner] = useState(people[0]?.label ?? '');
  const platform = platformId === 'other' ? (otherName.trim() ? getPlatform(otherName) : null) : PLATFORMS.find((known) => known.id === platformId) ?? null;
  const person = findPerson(people, owner);
  const methods: SourceMethod[] = platform ? [...(platform.directId ? ['direct' as const] : []), 'file', 'hand'] : [];

  return (
    <Step back="Sources" onBack={onBack} title="Add a source">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Platform">
          <select className={FIELD} value={platformId} onChange={(event) => setPlatformId(event.target.value)}>
            <option value="">Choose…</option>
            {[...PLATFORMS].sort((left, right) => left.name.localeCompare(right.name)).map((known) => <option key={known.id} value={known.id}>{known.name}</option>)}
            <option value="other">Another platform</option>
          </select>
        </Field>
        <Field label="Whose account">
          <select className={FIELD} value={owner} onChange={(event) => setOwner(event.target.value)}>
            {people.map((candidate) => <option key={candidate.label} value={candidate.label}>{candidate.name}</option>)}
          </select>
        </Field>
        {platformId === 'other' && <Field label="Name of the platform"><input className={FIELD} value={otherName} onChange={(event) => setOtherName(event.target.value)} /></Field>}
      </div>
      {platform && person && (
        <>
          <section className="rounded-xl border-2 border-[#1f6f50] bg-white p-5 dark:bg-[#151816]">
            <h3 className="text-lg font-semibold">{METHOD_TEXT[platform.method].title}</h3>
            <p className="mb-4 mt-1 text-slate-500 dark:text-slate-400">Recommended. {platform.why}</p>
            <MainButton onClick={() => onChoose(platform, person, platform.method)}>{METHOD_TEXT[platform.method].title}</MainButton>
          </section>
          <Panel title="Other ways">
            {methods.filter((method) => method !== platform.method).map((method) => (
              <div key={method} className="flex items-center justify-between gap-4 px-4 py-3">
                <div><p>{METHOD_TEXT[method].title}</p><p className="text-sm text-slate-500 dark:text-slate-400">{METHOD_TEXT[method].note}</p></div>
                <PlainButton onClick={() => onChoose(platform, person, method)} aria-label={METHOD_TEXT[method].title}>Choose</PlainButton>
              </div>
            ))}
          </Panel>
        </>
      )}
    </Step>
  );
}

/** Where every holding comes from, when it was last brought up to date, and one button to do it again. */
export function SourcesPage({ onAddAsset, onOpenHoldings }: { key?: React.Key; onAddAsset: () => void; onOpenHoldings: () => void }) {
  const { user } = useAuth();
  const { savedAssets, sources, saveSource, householdFinancePreview, members, sharedIntegrationMembers, refreshMemberIntegration, restorePoints, undoHoldingsUpdate } = usePortfolio();
  const { connectUpstox } = useConnectedAccounts();
  const [screen, setScreen] = useState<Screen>({ name: 'list' });
  const [busyKey, setBusyKey] = useState('');
  const [note, setNote] = useState('');

  const people = useMemo(() => listPeople(savedAssets, householdFinancePreview.people, members), [savedAssets, householdFinancePreview.people, members]);
  const live = useMemo(() => sharedIntegrationMembers
    .filter(({ upstox }) => upstox.status.status !== 'disconnected')
    .map(({ member, upstox }): LiveConnection & { uid: string } => ({
      uid: member.uid, platformId: 'upstox', owner: findPerson(people, member.label)?.label ?? findPerson(people, member.email)?.label ?? member.label,
      updatedAt: upstox.status.lastSyncAt, needsSignIn: upstox.status.status !== 'connected',
    })), [sharedIntegrationMembers, people]);
  const rows = useMemo(() => listSources({ assets: savedAssets, records: sources, live, people }), [savedAssets, sources, live, people]);

  const personFor = (owner: string): Person => findPerson(people, owner) ?? { label: owner, name: owner, aliases: [owner] };
  const isMe = (person: Person) => !person.memberEmail || person.memberEmail === user?.email?.toLowerCase();
  const holdingsOf = ({ platform, person }: Target) => rows.find((row) => row.key === sourceKey(platform.id, person.label))?.holdings ?? [];
  const recordFor = ({ platform, person, method }: Target, accessEndsAt?: number | null): SourceRecord => {
    const previous = sources.find((record) => sourceKey(record.platformId, findPerson(people, record.owner)?.label ?? record.owner) === sourceKey(platform.id, person.label));
    const { asOf: _asOf, ...kept } = previous ?? {};
    return {
      ...kept, platformId: platform.id, platformName: platform.id ? platform.name : '', owner: previous?.owner ?? person.label, method,
      ...(accessEndsAt ? { accessEndsAt } : {}), ...(method === 'direct' && user?.uid ? { connectedUid: user.uid } : {}),
    };
  };
  const toList = (message = '') => { setNote(message); setScreen({ name: 'list' }); };
  const goBack = (target: Target) => (target.from === 'add' ? setScreen({ name: 'add' }) : toList());

  const refreshUpstox = async (key: string, person: Person) => {
    const connection = live.find((candidate) => sourceKey('upstox', candidate.owner) === key);
    if (!connection || connection.needsSignIn) {
      if (isMe(person)) connectUpstox();
      else setNote(`${person.name} has to sign in to Upstox from their own Nexus account.`);
      return;
    }
    setBusyKey(key);
    setNote('');
    try {
      await refreshMemberIntegration('upstox', connection.uid);
      setNote('Upstox is up to date.');
    } catch (failure) {
      setNote(messageOf(failure));
    } finally {
      setBusyKey('');
    }
  };

  const open = (platform: Platform, person: Person, method: SourceMethod, from: Target['from']) => {
    setNote('');
    if (method === 'direct' && platform.directId === 'upstox') {
      void refreshUpstox(sourceKey(platform.id, person.label), person);
      return;
    }
    if (method === 'direct' && !isMe(person)) {
      toList(`${person.name} has to connect ${platform.name} from their own Nexus account.`);
      return;
    }
    setScreen({ name: 'update', target: { platform, person, method, from } });
  };

  if (screen.name === 'sheet') return <SpreadsheetStep people={people} onBack={() => toList()} onSaved={(result) => setScreen({ name: 'sheet-saved', result })} />;
  if (screen.name === 'sheet-saved') return <SheetSaved result={screen.result} onDone={() => toList()} onOpenHoldings={onOpenHoldings} />;
  if (screen.name === 'add') return <AddStep people={people} onBack={() => toList()} onChoose={(platform, person, method) => open(platform, person, method, 'add')} />;

  if (screen.name === 'saved') {
    const { platform, person } = screen.target;
    return <Saved undo={screen.undo} applied={screen.applied} title={`${platform.id ? platform.name : 'Other holdings'} · ${person.name}`} onDone={() => toList()} />;
  }

  if (screen.name === 'preview') {
    const { target, statement, accessEndsAt } = screen;
    return (
      <StatementPreview
        statement={statement} person={target.person} platformName={target.platform.name} source={recordFor(target, accessEndsAt)}
        back={target.method === 'file' ? 'Choose another file' : 'Back'} onBack={() => setScreen({ name: 'update', target })} onCancel={() => toList()}
        onSaved={(undo, applied) => setScreen({ name: 'saved', target, undo, applied })}
      />
    );
  }

  if (screen.name === 'update') {
    const { target } = screen;
    const { platform, person, method } = target;
    const shared = { person, back: target.from === 'add' ? 'Add a source' : 'Sources', onBack: () => goBack(target) };
    if (method === 'direct') {
      const record = recordFor(target);
      return (
        <IbkrStep
          {...shared} isConnected={Boolean(record.accessEndsAt) && record.connectedUid === user?.uid}
          isEnding={rows.some((row) => row.key === sourceKey(platform.id, person.label) && row.state === 'due' && row.headline.startsWith('Access'))}
          onRead={(statement, accessEndsAt) => {
            // Kept even if the preview is cancelled, so the end of the access is never forgotten.
            void saveSource(recordFor(target, accessEndsAt)).catch(() => {});
            setScreen({ name: 'preview', target, statement, accessEndsAt });
          }}
          onDisconnected={async () => {
            const { accessEndsAt: _ended, connectedUid: _uid, ...rest } = record;
            await saveSource(rest);
            toList('Interactive Brokers is disconnected. Your holdings are still here.');
          }}
          onUseFile={() => setScreen({ name: 'update', target: { ...target, method: 'file' } })}
        />
      );
    }
    if (method === 'hand') {
      return <HandStep {...shared} platform={platform} holdings={holdingsOf(target)} source={recordFor(target)} onSaved={(undo, applied) => setScreen({ name: 'saved', target, undo, applied })} onAddAsset={onAddAsset} />;
    }
    const currency = (holdingsOf(target)[0]?.currency ?? (platform.id === 'zerodha' ? 'INR' : platform.id === 'fidelity' ? 'USD' : 'CAD')) as StatementCurrency;
    return (
      <FileStep
        {...shared} platform={platform} currency={currency} onRead={(statement) => setScreen({ name: 'preview', target, statement })}
        onRemind={async () => {
          await saveSource({ ...recordFor(target), remindAt: Date.now() + DAY });
          toList(`${platform.name} will be at the top of this page from tomorrow.`);
        }}
      />
    );
  }

  const sheetAt = sources.find((record) => record.platformId === SPREADSHEET_ID)?.updatedAt;
  const takeBack = async (point: RestorePoint) => {
    setBusyKey(point.undo.updateId);
    setNote('');
    try {
      const kept = await undoHoldingsUpdate(point.undo);
      setNote(`Undone. Your holdings are back as they were${kept > 0 ? `, except ${kept} you edited since` : ''}.`);
    } catch (failure) {
      setNote(messageOf(failure));
    } finally {
      setBusyKey('');
    }
  };

  const due = rows.filter((row) => row.state === 'due');
  const groups = [
    { title: 'Needs you', rows: due },
    { title: 'Up to date', rows: rows.filter((row) => row.state === 'fine') },
    { title: 'Not updated from here yet', rows: rows.filter((row) => row.state === 'new') },
  ];
  const buttonFor = (row: SourceRow, person: Person): string | null => {
    if (row.method === 'file') return 'Upload';
    if (row.method === 'hand') return 'Update';
    if (row.platform.directId === 'upstox') {
      const connection = live.find((candidate) => sourceKey('upstox', candidate.owner) === row.key);
      if (!connection || connection.needsSignIn) return isMe(person) ? 'Sign in' : null;
      return 'Refresh';
    }
    if (!isMe(person)) return null;
    return !row.record?.accessEndsAt ? 'Connect' : row.state === 'due' && row.headline.startsWith('Access') ? 'Renew' : 'Refresh';
  };

  return (
    <div className="mx-auto max-w-4xl">
      <div className="mb-6 flex items-start justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">Sources</h2>
          <p className="mt-1 text-slate-500 dark:text-slate-400">
            {rows.length === 0 ? 'Add a platform to bring in your holdings.' : due.length === 0 ? 'Nothing needs you now.' : `${due.length} ${due.length === 1 ? 'needs' : 'need'} you.`}
          </p>
        </div>
        <PlainButton onClick={() => { setNote(''); setScreen({ name: 'add' }); }}>Add</PlainButton>
      </div>
      <div className="space-y-6">
        {note && <Notice role="status">{note}</Notice>}
        <Panel title="My spreadsheet">
          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <div>
              <p className="font-semibold">Your whole portfolio in one file</p>
              <p className="text-sm text-slate-500 dark:text-slate-400">{sheetAt ? `Last updated ${describeDay(sheetAt, Date.now()).replace(/^(To|Yester)day$/, (day) => day.toLowerCase())}` : 'Upload the Excel copy of your Google Sheet'}</p>
            </div>
            <PlainButton className="w-28 px-2" onClick={() => { setNote(''); setScreen({ name: 'sheet' }); }} aria-label="Upload my spreadsheet">Upload</PlainButton>
          </div>
          {[...listRestorePoints(restorePoints)].reverse().map((point) => (
            <div key={point.undo.updateId} className="flex items-center justify-between gap-4 px-4 py-3">
              <div>
                <p>{describeDay(point.at, Date.now())}: {point.summary}</p>
                <p className="text-sm text-slate-500 dark:text-slate-400">Can be undone until {describeDay(point.at + RESTORE_DAYS * DAY, Date.now())}</p>
              </div>
              <PlainButton className="w-28 px-2" disabled={busyKey !== ''} onClick={() => void takeBack(point)} aria-label={`Undo ${point.summary}`}>{busyKey === point.undo.updateId ? 'Wait…' : 'Undo'}</PlainButton>
            </div>
          ))}
        </Panel>
        {groups.filter((group) => group.rows.length > 0).map((group) => (
          <Panel key={group.title} title={group.title}>
            {group.rows.map((row) => {
              const person = personFor(row.owner);
              return <SourceLine key={row.key} row={row} person={person} button={buttonFor(row, person)} isBusy={busyKey === row.key} onPress={() => open(row.platform, person, row.method, 'list')} />;
            })}
          </Panel>
        ))}
      </div>
    </div>
  );
}
