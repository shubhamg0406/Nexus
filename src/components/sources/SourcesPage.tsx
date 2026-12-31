import React, { useState } from 'react';
import { useAuth } from '../../store/AuthContext';
import { useConnectedAccounts } from '../../store/ConnectedAccountsContext';
import { usePortfolio } from '../../store/PortfolioContext';
import type { HoldingChange } from '../../lib/holdingsUpdate';
import { getPlatform, INDIAN_STATEMENT_ID, PLATFORMS } from '../../lib/platforms';
import type { Platform, SourceMethod } from '../../lib/platforms';
import { describeDay, findPerson, peopleToChoose, personNamed, sourceKey, SPREADSHEET_ID } from '../../lib/sources';
import type { HoldingsUndo, Person, SourceRecord, SourceRow } from '../../lib/sources';
import type { Statement, StatementCurrency } from '../../lib/statements/types';
import { cn } from '../../lib/utils';
import { Connections, ConnectionStep } from './ConnectionSteps';
import type { ConnectionName } from './ConnectionSteps';
import { FileStep } from './FileStep';
import { IndianStatementStep } from './IndianStatementStep';
import { HandStep } from './HandStep';
import { IbkrStep } from './IbkrStep';
import { Field, FIELD, MainButton, Notice, Panel, PlaceTile, PlainButton, SOMEBODY_ELSE, Step } from './parts';
import { PlatformStep } from './PlatformStep';
import { Saved, StatementPreview } from './Preview';
import { RecentUpdates } from './RecentUpdates';
import { ScreenshotStep } from './ScreenshotStep';
import { SheetSaved, SpreadsheetStep } from './SpreadsheetStep';
import type { SheetResult } from './SpreadsheetStep';
import { MissingSymbols, SymbolsStep } from './SymbolsStep';
import { useSources } from './useSources';

type Target = { platform: Platform; person: Person; method: SourceMethod; from: 'list' | 'add' };
type Screen =
  | { name: 'list' }
  | { name: 'add' }
  | { name: 'sheet' }
  | { name: 'symbols' }
  | { name: 'indian'; from: Target['from'] }
  | { name: 'sheet-saved'; result: SheetResult }
  | { name: 'update'; target: Target }
  | { name: 'platform'; target: Target }
  | { name: 'screenshot'; target: Target }
  | { name: 'connection'; connection: ConnectionName }
  | { name: 'preview'; target: Target; statement: Statement; accessEndsAt?: number | null }
  | { name: 'saved'; target: Target; undo: HoldingsUndo; applied: HoldingChange[] };

const DAY = 86_400_000;

function SourceLine({ row, person, button, onPress }: { key?: React.Key; row: SourceRow; person: Person; button: string | null; onPress: () => void }) {
  const isDue = row.state === 'due';
  const place = row.platform.id ? row.platform.name : 'Other holdings';
  const PressButton = isDue ? MainButton : PlainButton;
  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <PlaceTile name={place} />
      <div className="grid min-w-0 flex-1 gap-x-4 sm:grid-cols-2 sm:items-center">
        <div className="min-w-0"><p className="break-words font-semibold">{place}</p><p className="break-words text-[15px] text-mute">{person.name}</p></div>
        <div className="text-[15px]">
          <p className={cn(isDue && 'font-semibold text-warn')}>{row.headline}</p>
          <p className="text-mute">{row.method === 'direct' && !button ? `${person.name} has to sign in to update it` : row.detail}</p>
        </div>
      </div>
      {button && <PressButton className="w-24 shrink-0 px-2 sm:w-28" onClick={onPress} aria-label={`${button} ${row.platform.name}, ${person.name}`}>{button}</PressButton>}
    </div>
  );
}

const FIRST = 5;

/** A long list starts with five, so that what follows it is not pushed out of sight. */
function SourceGroup({ title, rows, isLong, children }: { title: string; rows: SourceRow[]; isLong: boolean; children: (row: SourceRow) => React.ReactNode }) {
  const [isAll, setIsAll] = useState(false);
  const isCut = isLong && !isAll && rows.length > FIRST + 1;
  return (
    <Panel title={title}>
      {(isCut ? rows.slice(0, FIRST) : rows).map(children)}
      {isCut && <button type="button" onClick={() => setIsAll(true)} className="min-h-11 w-full px-4 text-left text-[15px] font-medium text-link hover:underline">Show all {rows.length}</button>}
    </Panel>
  );
}

const METHOD_TEXT: Record<SourceMethod, { title: string; note: string }> = {
  direct: { title: 'Connect directly', note: 'Refreshes with one tap.' },
  file: { title: 'Upload a file', note: 'Works if the platform lets you download your holdings as CSV.' },
  hand: { title: 'Enter by hand', note: 'Best for one or two holdings.' },
};

function AddStep({ people, onBack, onChoose, onScreenshot, onIndian }: { people: Person[]; onBack: () => void; onIndian: () => void; onChoose: (platform: Platform, person: Person, method: SourceMethod) => void; onScreenshot: (platform: Platform, person: Person) => void }) {
  const [platformId, setPlatformId] = useState('');
  const [otherName, setOtherName] = useState('');
  const choices = peopleToChoose(people);
  const [owner, setOwner] = useState(choices[0]?.label ?? SOMEBODY_ELSE);
  const [typed, setTyped] = useState('');
  const platform = platformId === 'other' ? (otherName.trim() ? getPlatform(otherName) : null) : PLATFORMS.find((known) => known.id === platformId) ?? null;
  const person = owner === SOMEBODY_ELSE ? personNamed(people, typed) : findPerson(people, owner);
  // One statement covers several people, so it asks who is who once it is read.
  const isIndian = platformId === INDIAN_STATEMENT_ID;
  const methods: SourceMethod[] = platform ? [...(platform.directId ? ['direct' as const] : []), 'file', 'hand'] : [];

  return (
    <Step back="Update" onBack={onBack} title="Add a place">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Platform">
          <select className={FIELD} value={platformId} onChange={(event) => setPlatformId(event.target.value)}>
            <option value="">Choose…</option>
            {[...PLATFORMS].sort((left, right) => left.name.localeCompare(right.name)).map((known) => <option key={known.id} value={known.id}>{known.name}</option>)}
            <option value="other">Another platform</option>
          </select>
        </Field>
        {!isIndian && (
          <Field label="Whose account">
            <select className={FIELD} value={owner} onChange={(event) => setOwner(event.target.value)}>
              {choices.map((candidate) => <option key={candidate.label} value={candidate.label}>{candidate.name}</option>)}
              <option value={SOMEBODY_ELSE}>Somebody else</option>
            </select>
          </Field>
        )}
        {!isIndian && owner === SOMEBODY_ELSE && <Field label="Their name"><input className={FIELD} autoComplete="off" maxLength={60} value={typed} onChange={(event) => setTyped(event.target.value)} /></Field>}
        {platformId === 'other' && <Field label="Name of the platform"><input className={FIELD} value={otherName} onChange={(event) => setOtherName(event.target.value)} /></Field>}
      </div>
      {isIndian && (
        <section className="rounded-control border-2 border-action bg-card p-5">
          <h3 className="text-lg font-semibold">Upload the PDF</h3>
          <p className="mb-4 mt-1 text-mute">{platform!.why}</p>
          <MainButton onClick={onIndian}>Upload the PDF</MainButton>
        </section>
      )}
      {!isIndian && platform && person && (
        <>
          <section className="rounded-control border-2 border-action bg-card p-5">
            <h3 className="text-lg font-semibold">{METHOD_TEXT[platform.method].title}</h3>
            <p className="mb-4 mt-1 text-mute">Recommended. {platform.why}</p>
            <MainButton onClick={() => onChoose(platform, person, platform.method)}>{METHOD_TEXT[platform.method].title}</MainButton>
          </section>
          <Panel title="Other ways">
            {methods.filter((method) => method !== platform.method).map((method) => (
              <div key={method} className="flex items-center justify-between gap-4 px-4 py-3">
                <div><p>{METHOD_TEXT[method].title}</p><p className="text-sm text-mute">{METHOD_TEXT[method].note}</p></div>
                <PlainButton onClick={() => onChoose(platform, person, method)} aria-label={METHOD_TEXT[method].title}>Choose</PlainButton>
              </div>
            ))}
            <div className="flex items-center justify-between gap-4 px-4 py-3">
              <div><p>Read a screenshot</p><p className="text-sm text-mute">Needs your own key for an AI service.</p></div>
              <PlainButton onClick={() => onScreenshot(platform, person)} aria-label="Read a screenshot">Choose</PlainButton>
            </div>
          </Panel>
        </>
      )}
    </Step>
  );
}

/** Where every holding comes from, when it was last brought up to date, and one button to do it again. */
export function SourcesPage({ prices, connection, onAddAsset, onOpenHoldings, onOpenDividends }: { key?: React.Key; prices?: React.ReactNode; connection?: ConnectionName; onAddAsset: () => void; onOpenHoldings: () => void; onOpenDividends: () => void }) {
  const { user } = useAuth();
  const { sources, saveSource } = usePortfolio();
  const { connectUpstox, upstox, error: upstoxError } = useConnectedAccounts();
  const [screen, setScreen] = useState<Screen>(connection ? { name: 'connection', connection } : { name: 'list' });
  const [note, setNote] = useState('');

  const { people, live, rows, personFor, isMe, isWaiting } = useSources();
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

  const open = (platform: Platform, person: Person, method: SourceMethod, from: Target['from']) => {
    setNote('');
    if (platform.id === INDIAN_STATEMENT_ID) {
      setScreen({ name: 'indian', from });
      return;
    }
    if (method === 'direct' && platform.directId === 'upstox') {
      if (isMe(person)) connectUpstox('sources');
      else toList(`${person.name} has to sign in to Upstox from their own Nexus account.`);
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
  if (screen.name === 'add') return <AddStep people={people} onBack={() => toList()} onChoose={(platform, person, method) => open(platform, person, method, 'add')} onScreenshot={(platform, person) => setScreen({ name: 'screenshot', target: { platform, person, method: 'hand', from: 'add' } })} onIndian={() => setScreen({ name: 'indian', from: 'add' })} />;
  if (screen.name === 'indian') return <IndianStatementStep people={people} back={screen.from === 'add' ? 'Add a place' : 'Update'} onBack={() => (screen.from === 'add' ? setScreen({ name: 'add' }) : toList())} onDone={() => toList()} onFindSymbols={() => setScreen({ name: 'symbols' })} />;
  if (screen.name === 'symbols') return <SymbolsStep people={people} back="Update" onBack={() => toList()} onSaved={toList} />;
  if (screen.name === 'connection') return <ConnectionStep key={screen.connection} name={screen.connection} onBack={() => toList()} />;

  if (screen.name === 'saved') {
    const { platform, person } = screen.target;
    return <Saved undo={screen.undo} applied={screen.applied} title={`${platform.id ? platform.name : 'Other holdings'}, ${person.name}`} onDone={() => toList()} />;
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

  if (screen.name === 'platform') {
    const { target } = screen;
    return <PlatformStep person={target.person} holdings={holdingsOf(target)} source={recordFor(target)} onBack={() => toList()} onSaved={toList} />;
  }

  if (screen.name === 'screenshot') {
    const { target } = screen;
    // How this place is normally updated stays as it is.
    const usual = rows.find((row) => row.key === sourceKey(target.platform.id, target.person.label))?.record?.method ?? target.method;
    return (
      <ScreenshotStep
        platform={target.platform} person={target.person} holdings={holdingsOf(target)} source={recordFor({ ...target, method: usual })} back={target.from === 'add' ? 'Add a place' : 'Back'}
        onBack={() => setScreen(target.from === 'add' ? { name: 'add' } : { name: 'update', target })} onSaved={(undo, applied) => setScreen({ name: 'saved', target, undo, applied })}
      />
    );
  }

  if (screen.name === 'update') {
    const { target } = screen;
    const { platform, person, method } = target;
    const shared = { person, back: target.from === 'add' ? 'Add a place' : 'Update', onBack: () => goBack(target) };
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
      return <HandStep {...shared} platform={platform} holdings={holdingsOf(target)} source={recordFor(target)} onSaved={(undo, applied) => setScreen({ name: 'saved', target, undo, applied })} onAddAsset={onAddAsset} onScreenshot={() => setScreen({ name: 'screenshot', target })} {...(platform.id ? {} : { onSetPlatform: () => setScreen({ name: 'platform', target }) })} />;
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
  const due = rows.filter((row) => row.state === 'due' && !isWaiting(row));
  const groups = [
    { title: 'Needs you', rows: due },
    { title: 'Needs someone else', rows: rows.filter(isWaiting) },
    { title: 'Up to date', rows: rows.filter((row) => row.state === 'fine') },
    { title: 'Not updated from here yet', rows: rows.filter((row) => row.state === 'new') },
  ];
  const buttonFor = (row: SourceRow, person: Person): string | null => {
    if (row.method === 'file') return 'Upload';
    if (row.method === 'hand') return 'Update';
    if (row.platform.directId === 'upstox') {
      const connection = live.find((candidate) => sourceKey('upstox', candidate.owner) === row.key);
      if (!isMe(person)) return null;
      return !connection || connection.needsSignIn ? 'Sign in' : 'Refresh';
    }
    if (!isMe(person)) return null;
    return !row.record?.accessEndsAt ? 'Connect' : row.state === 'due' && row.headline.startsWith('Access') ? 'Renew' : 'Refresh';
  };

  return (
    <div>
      <div className="mb-6 flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-title tracking-tight">Update</h1>
          <p className="mt-1 text-mute">
            {rows.length === 0 ? 'Add a platform to bring in your holdings.' : due.length === 0 ? 'Nothing needs you now.' : `${due.length} ${due.length === 1 ? 'needs' : 'need'} you.`}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-stretch gap-2 sm:flex-row">
          <PlainButton onClick={onAddAsset}>Add a holding</PlainButton>
          <PlainButton onClick={() => { setNote(''); setScreen({ name: 'add' }); }}>Add a place</PlainButton>
        </div>
      </div>
      {prices && <div className="-mt-3 mb-4">{prices}</div>}
      <div className="space-y-6">
        {note && <Notice role="status">{note}</Notice>}
        {upstoxError && upstox && upstox.status !== 'disconnected' && <Notice role="alert">{upstoxError}</Notice>}
        <MissingSymbols onFind={() => { setNote(''); setScreen({ name: 'symbols' }); }} />
        <Panel title="My spreadsheet">
          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <div>
              <p className="font-semibold">Your whole portfolio in one file</p>
              <p className="text-sm text-mute">{sheetAt ? `Last updated ${describeDay(sheetAt, Date.now()).replace(/^(To|Yester)day$/, (day) => day.toLowerCase())}` : 'Upload an Excel or CSV copy'}</p>
            </div>
            <PlainButton className="w-28 px-2" onClick={() => { setNote(''); setScreen({ name: 'sheet' }); }} aria-label="Upload my spreadsheet">Upload</PlainButton>
          </div>
        </Panel>
        {groups.map((group) => (
          <React.Fragment key={group.title}>
            {group === groups[3] && <RecentUpdates people={people} onNote={setNote} />}
            {group.rows.length > 0 && (
              <SourceGroup title={group.title} rows={group.rows} isLong={group === groups[3]}>
                {(row) => {
                  const person = personFor(row.owner);
                  return <SourceLine key={row.key} row={row} person={person} button={buttonFor(row, person)} onPress={() => open(row.platform, person, row.method, 'list')} />;
                }}
              </SourceGroup>
            )}
          </React.Fragment>
        ))}
        <Panel title="Dividends">
          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <p className="text-mute">What your holdings paid, from the files you already use or by hand</p>
            <PlainButton className="w-28 shrink-0 px-2" onClick={onOpenDividends} aria-label="Open dividends">Open</PlainButton>
          </div>
        </Panel>
        <Connections onOpen={(name) => { setNote(''); setScreen({ name: 'connection', connection: name }); }} />
      </div>
    </div>
  );
}
