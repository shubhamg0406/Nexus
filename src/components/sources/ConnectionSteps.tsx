import React, { useEffect, useState } from 'react';
import { useAuth } from '../../store/AuthContext';
import { useConnectedAccounts } from '../../store/ConnectedAccountsContext';
import { usePortfolio } from '../../store/PortfolioContext';
import { useSplitwise } from '../../store/SplitwiseContext';
import { convertAmount } from '../../lib/portfolioMetrics';
import { preloadGoogleSignIn } from '../../lib/priceSheetClient';
import { HouseholdPendingNote } from '../HouseholdPendingNote';
import { describeDay } from '../../lib/sources';
import type { CurrencyAmount } from '../../lib/splitwiseTypes';
import { formatMoney, MainButton, messageOf, Notice, Panel, PlainButton, Step } from './parts';

export type ConnectionName = 'splitwise' | 'upstox' | 'google';
const EACH = 'flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3';
const when = (at?: number) => (at ? `Last read ${describeDay(at, Date.now()).replace(/^(To|Yester)day$/, (day) => day.toLowerCase())}` : 'Not read yet');

/** Asks once more, in the same place, before something is switched off. */
function Disconnect({ of, detail, disabled, onConfirm }: { of: string; detail: string; disabled?: boolean; onConfirm: () => void }) {
  const [isAsking, setIsAsking] = useState(false);
  if (!isAsking) return <PlainButton disabled={disabled} onClick={() => setIsAsking(true)} aria-label={`Disconnect ${of}`}>Disconnect</PlainButton>;
  return (
    <div role="group" aria-label={`Disconnect ${of}?`} className="w-full space-y-2">
      <p>Disconnect {of}? {detail}</p>
      <div className="flex gap-3"><MainButton disabled={disabled} onClick={() => { setIsAsking(false); onConfirm(); }}>Yes, disconnect</MainButton><PlainButton onClick={() => setIsAsking(false)}>Keep it</PlainButton></div>
    </div>
  );
}

/** The same connection of the other people in the portfolio. Only the owner of the portfolio can change theirs. */
function OtherPeople({ provider }: { provider: 'splitwise' | 'upstox' }) {
  const { user } = useAuth();
  const { members, sharedIntegrationMembers, currentUserRole, refreshSharedIntegrations, disconnectMemberIntegration, refreshMemberIntegration } = usePortfolio();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const others = sharedIntegrationMembers.filter(({ member }) => member.uid !== user?.uid);
  const waiting = members.filter(({ uid }) => !uid).map(({ email }) => email);
  // Theirs may have changed since Nexus was opened.
  useEffect(() => { void refreshSharedIntegrations(); }, [refreshSharedIntegrations]);
  if (others.length === 0) return <HouseholdPendingNote emails={waiting} />;
  const run = async (uid: string, work: () => Promise<unknown>) => {
    setBusy(uid);
    setError('');
    try { await work(); await refreshSharedIntegrations(); } catch (failure) { setError(messageOf(failure)); } finally { setBusy(''); }
  };
  return (
    <>
      <Panel title="Other people">
        {others.map((entry) => {
          const { member } = entry;
          const { status } = entry[provider];
          const isOn = status.status !== 'disconnected';
          return (
            <div key={member.uid} className={EACH}>
              <div className="min-w-0"><p className="break-words font-semibold">{member.label}</p><p className="text-sm text-mute">{isOn ? (status.status === 'connected' ? when(status.lastSyncAt) : 'Has to connect again') : 'Not connected'}</p></div>
              {isOn && currentUserRole === 'owner' && (
                <div className="flex flex-wrap gap-2">
                  {provider === 'splitwise' && <PlainButton disabled={busy !== ''} aria-label={`Refresh for ${member.label}`} onClick={() => void run(member.uid, () => refreshMemberIntegration(provider, member.uid))}>{busy === member.uid ? 'Wait…' : 'Refresh'}</PlainButton>}
                  <Disconnect of={`${provider === 'upstox' ? 'Upstox' : 'Splitwise'} for ${member.label}`} detail="Only they can connect it again." disabled={busy !== ''} onConfirm={() => void run(member.uid, () => disconnectMemberIntegration(provider, member.uid))} />
                </div>
              )}
            </div>
          );
        })}
      </Panel>
      {error && <Notice tone="warn" role="alert">{error}</Notice>}
      <HouseholdPendingNote emails={waiting} />
      <p className="text-sm text-mute">Each person connects from their own Nexus account.</p>
    </>
  );
}

function Amounts({ title, entries }: { key?: React.Key; title: string; entries: CurrencyAmount[] }) {
  const shown = entries.filter(({ amount }) => Math.abs(amount) >= 0.005);
  return <div className={EACH}><p>{title}</p><p className="text-right font-semibold tabular-nums">{shown.length === 0 ? 'Nothing' : shown.map(({ currency, amount }) => <span key={currency} className="block">{formatMoney(amount, currency)}</span>)}</p></div>;
}

function Splitwise({ onBack }: { onBack: () => void }) {
  const { primaryCurrency, rates } = usePortfolio();
  const { status, summary, loading, error, refresh, connect, disconnect } = useSplitwise();
  const isOn = status === 'connected';
  const converted = (summary?.balances.net ?? []).map(({ amount, currency }) => (currency === primaryCurrency ? amount : ['CAD', 'USD', 'INR'].includes(currency) ? convertAmount(amount, currency as 'CAD', primaryCurrency, rates) : NaN));
  const hasAll = converted.every(Number.isFinite);
  const groups = (summary?.groups ?? []).filter(({ balances }) => balances.some(({ amount }) => Math.abs(amount) >= 0.005));
  const expenses = (summary?.recentExpenses ?? []).filter(({ cost }) => Number(cost) !== 0);
  return (
    <Step back="Update" onBack={onBack} title="Splitwise" detail="What you owe others and what they owe you. Nexus can only read it.">
      <div className="flex flex-wrap items-center gap-3">
        {isOn
          ? <><MainButton disabled={loading} onClick={() => void refresh()}>{loading ? 'Reading…' : 'Refresh'}</MainButton><PlainButton disabled={loading} onClick={connect}>Connect again</PlainButton><Disconnect of="Splitwise" detail="Its balances leave Nexus." disabled={loading} onConfirm={() => void disconnect()} /></>
          : <MainButton disabled={loading || status === 'connecting'} onClick={connect}>{status === 'connecting' ? 'Opening Splitwise…' : status === 'disconnected' ? 'Connect Splitwise' : 'Connect again'}</MainButton>}
        {isOn && <span className="text-sm text-mute">{when(summary?.lastSyncAt)}</span>}
      </div>
      {error && <Notice tone="warn" role="alert">{error}</Notice>}
      {isOn && summary && (
        <>
          <Panel title="Balance">
            {summary.balances.net.length > 0 && <div className={EACH}><p>In {primaryCurrency}</p><p className="font-semibold tabular-nums">{hasAll ? formatMoney(converted.reduce((sum, value) => sum + value, 0), primaryCurrency) : 'No rate for one of the currencies'}</p></div>}
            <Amounts title="You are owed" entries={summary.balances.owed} />
            <Amounts title="You owe" entries={summary.balances.owes} />
            <Amounts title="Together" entries={summary.balances.net} />
          </Panel>
          {groups.length > 0 && <Panel title="Groups">{groups.map((group) => <Amounts key={group.id} title={`${group.name}, ${group.memberCount} ${group.memberCount === 1 ? 'person' : 'people'}`} entries={group.balances} />)}</Panel>}
          {expenses.length > 0 && (
            <Panel title="Recent expenses">
              {expenses.map((expense) => (
                <div key={expense.id} className={EACH}>
                  <div className="min-w-0"><p className="break-words">{expense.description}</p><p className="text-sm text-mute">{[describeDay(Date.parse(expense.date), Date.now()), expense.groupName, expense.createdBy && `added by ${expense.createdBy}`].filter(Boolean).join(', ')}</p></div>
                  <p className="font-semibold tabular-nums">{expense.cost} {expense.currencyCode}</p>
                </div>
              ))}
            </Panel>
          )}
        </>
      )}
      <OtherPeople provider="splitwise" />
    </Step>
  );
}

const RUN = { success: 'Read', partial: 'Partly read', failed: 'Not read' };

function Upstox({ onBack }: { onBack: () => void }) {
  const { upstox, loading, error, connectUpstox, disconnectUpstox } = useConnectedAccounts();
  const isOn = Boolean(upstox) && upstox!.status !== 'disconnected';
  const runs = upstox?.syncRuns ?? [];
  return (
    <Step back="Update" onBack={onBack} title="Upstox" detail="You sign in on Upstox’s own page. Nexus reads your holdings, signs out and keeps no key.">
      <div className="flex flex-wrap items-center gap-3">
        <MainButton disabled={loading || upstox?.status === 'connecting'} onClick={() => connectUpstox('sources')}>{isOn ? 'Sign in and refresh' : 'Sign in to Upstox'}</MainButton>
        {isOn && <Disconnect of="Upstox" detail="Its holdings leave Nexus." disabled={loading} onConfirm={() => void disconnectUpstox()} />}
        {isOn && <span className="text-sm text-mute">{when(upstox!.lastSyncAt)}</span>}
      </div>
      {error && <Notice tone="warn" role="alert">{error}</Notice>}
      {isOn && upstox!.accounts.length > 0 && <Panel title="Accounts">{upstox!.accounts.map((account) => <Amounts key={account.id} title={account.accountName} entries={[{ currency: account.currency, amount: account.marketValue ?? 0 }]} />)}</Panel>}
      {isOn && runs.length > 0 && (
        <Panel title="Recent updates">
          {runs.map((run) => (
            <div key={run.id} className={EACH}>
              <div className="min-w-0"><p>{describeDay(run.startedAt, Date.now())}</p>{run.errorSummary && <p className="break-words text-sm text-warn">{run.errorSummary}</p>}</div>
              <p className="text-sm text-mute">{RUN[run.status]}, {run.metrics.holdingsUpserted} holdings{run.metrics.holdingsDeactivated > 0 ? `, ${run.metrics.holdingsDeactivated} gone` : ''}</p>
            </div>
          ))}
        </Panel>
      )}
      <OtherPeople provider="upstox" />
    </Step>
  );
}

function GooglePrices({ onBack }: { onBack: () => void }) {
  const { priceSheet, isRefreshing, priceNote } = usePortfolio();
  const [wasOn, setWasOn] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const isOn = priceSheet.status === 'connected';
  useEffect(() => { if (priceSheet.status === 'off') preloadGoogleSignIn().catch(() => {}); }, [priceSheet.status]);
  const connect = async () => {
    setWasOn(false);
    setIsConnecting(true);
    try { await priceSheet.connect(); } finally { setIsConnecting(false); }
  };
  return (
    <Step back="Update" onBack={onBack} title="Prices from Google" detail="Free. Nexus keeps a sheet called Nexus Prices in your Google Drive and reads prices and exchange rates from it.">
      <div className="flex flex-wrap items-center gap-3">
        {isOn ? (
          <>
            <span className="font-semibold">{isRefreshing ? 'Connected. Reading prices…' : 'Connected'}</span>
            {priceSheet.url && <a href={priceSheet.url} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center font-medium text-link underline">Open the sheet</a>}
            <PlainButton onClick={() => { priceSheet.disconnect(); setWasOn(true); }}>Disconnect</PlainButton>
          </>
        ) : <MainButton disabled={isConnecting || isRefreshing} onClick={() => void connect()}>{isConnecting ? 'Connecting…' : 'Connect Google'}</MainButton>}
      </div>
      {priceNote && <Notice role="status">{priceNote}</Notice>}
      {wasOn && !isOn && <Notice role="status">Disconnected. The Nexus Prices sheet is still in your Google Drive. Delete it there if you no longer want it.</Notice>}
      <ul className="list-disc space-y-1 pl-5">
        <li>The sheet holds ticker symbols and price formulas. Your quantities, values, names and accounts are never written to it.</li>
        <li>Nexus can open only the files it created itself, not the rest of your Drive.</li>
        <li>For personal use only, under Google’s terms. Prices can be up to 20 minutes late.</li>
        <li>Only you see Google’s prices, on this device. Totals can differ slightly for other people.</li>
        <li>Google ends the session after about an hour. Tap refresh to use it again. Until then, Nexus uses its other price sources.</li>
      </ul>
    </Step>
  );
}

const STEPS = { splitwise: Splitwise, upstox: Upstox, google: GooglePrices };
export function ConnectionStep({ name, onBack }: { key?: React.Key; name: ConnectionName; onBack: () => void }) {
  const Shown = STEPS[name];
  return <Shown onBack={onBack} />;
}

/** What Nexus reads by itself, next to the places that hold the money. */
export function Connections({ onOpen }: { onOpen: (name: ConnectionName) => void }) {
  const { priceSheet, sharedIntegrationMembers } = usePortfolio();
  const { user } = useAuth();
  const { status, summary, error } = useSplitwise();
  const { upstox } = useConnectedAccounts();
  const others = (provider: 'splitwise' | 'upstox') => sharedIntegrationMembers.filter((entry) => entry.member.uid !== user?.uid && entry[provider].status.status !== 'disconnected').length;
  const shared = (provider: 'splitwise' | 'upstox') => (others(provider) > 0 ? `, and ${others(provider)} other ${others(provider) === 1 ? 'person' : 'people'}` : '');
  const splitwise = status === 'connected' ? when(summary?.lastSyncAt) : status === 'disconnected' ? 'Not connected' : status === 'connecting' ? 'Opening Splitwise…' : error ?? 'Has to connect again';
  const isUpstoxOn = Boolean(upstox) && upstox!.status !== 'disconnected';
  const rows: Array<{ name: ConnectionName; title: string; note: string }> = [
    { name: 'splitwise', title: 'Splitwise', note: splitwise + shared('splitwise') },
    ...(isUpstoxOn || others('upstox') > 0 ? [{ name: 'upstox' as const, title: 'Upstox', note: (isUpstoxOn ? when(upstox!.lastSyncAt) : 'Not connected') + shared('upstox') }] : []),
    ...(priceSheet.status !== 'unavailable' ? [{ name: 'google' as const, title: 'Prices from Google', note: priceSheet.status === 'connected' ? 'Connected' : 'Free, optional' }] : []),
  ];
  return (
    <Panel title="Connections">
      {rows.map(({ name, title, note }) => (
        <div key={name} className="flex items-center justify-between gap-4 px-4 py-3">
          <div className="min-w-0"><p className="font-semibold">{title}</p><p className="break-words text-sm text-mute">{note}</p></div>
          <PlainButton className="w-28 shrink-0 px-2" aria-label={`Open ${title}`} onClick={() => onOpen(name)}>Open</PlainButton>
        </div>
      ))}
    </Panel>
  );
}
