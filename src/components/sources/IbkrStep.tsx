import React, { useState } from 'react';
import { connectIbkr, disconnectIbkr, refreshIbkr } from '../../lib/ibkrApi';
import type { IbkrReport } from '../../lib/ibkrApi';
import type { Person } from '../../lib/sources';
import { readIbkrFlex } from '../../lib/statements/ibkr';
import type { Statement } from '../../lib/statements/types';
import { DividendGuide } from '../dividends/DividendGuide';
import { Field, FIELD, MainButton, messageOf, Notice, PlainButton, Step, Steps } from './parts';

const STEPS = [
  'On a computer, log in to the **Client Portal** and open **Reporting**, then **Flex Queries**.',
  'Create an **Activity Flex Query** called Nexus. Add the sections **Account Information**, **Open Positions** and **Cash Report**, with every field ticked.',
  'Choose **XML** as the format and **Last Business Day** as the period, then save. Copy its **Query ID**.',
  'On the same page open **Flex Web Service Configuration** and switch it on.',
  'Generate a new token that lasts **1 year** and leave the internet address empty. Copy the **Current Token**.',
];

/** Connects, renews or refreshes the signed-in person's own Interactive Brokers reports. */
export function IbkrStep({ person, isConnected, isEnding, back, onBack, onRead, onDisconnected, onUseFile }: {
  person: Person;
  isConnected: boolean;
  /** The key is about to end, so a new one is needed. */
  isEnding: boolean;
  back: string;
  onBack: () => void;
  onRead: (statement: Statement, accessEndsAt: number | null) => void;
  onDisconnected: () => Promise<void>;
  onUseFile: () => void;
}) {
  const [showsForm, setShowsForm] = useState(!isConnected || isEnding);
  const [token, setToken] = useState('');
  const [queryId, setQueryId] = useState('');
  const [days, setDays] = useState(365);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState('');

  const run = async (request: () => Promise<IbkrReport>) => {
    setIsBusy(true);
    setError('');
    try {
      const { report, accessEndsAt } = await request();
      setToken('');
      onRead(readIbkrFlex(report), accessEndsAt);
    } catch (failure) {
      setError(messageOf(failure));
      setIsBusy(false);
    }
  };

  const disconnect = async () => {
    setIsBusy(true);
    setError('');
    try {
      await disconnectIbkr();
      await onDisconnected();
    } catch (failure) {
      setError(messageOf(failure));
      setIsBusy(false);
    }
  };

  const waiting = 'Interactive Brokers is preparing the report. This can take half a minute.';

  if (!showsForm) {
    return (
      <Step back={back} onBack={onBack} title={`Interactive Brokers, ${person.name}`} detail="Nexus asks for today’s report, then shows you every change.">
        {error && <Notice tone="warn" role="alert">{error}</Notice>}
        {isBusy && <Notice role="status">{waiting}</Notice>}
        <div className="flex flex-wrap gap-3">
          <MainButton disabled={isBusy} onClick={() => void run(refreshIbkr)}>{isBusy ? 'Please wait…' : 'Refresh now'}</MainButton>
          <PlainButton disabled={isBusy} onClick={() => setShowsForm(true)}>Use a new key</PlainButton>
          <PlainButton disabled={isBusy} onClick={() => void disconnect()}>Disconnect</PlainButton>
        </div>
        <DividendGuide platformId="ibkr" method="direct" />
        <p className="text-sm text-mute">Disconnecting deletes the key from Nexus and keeps your holdings. To end the key itself, switch off Flex Web Service in the Client Portal.</p>
      </Step>
    );
  }

  return (
    <Step back={back} onBack={onBack} title={`${isConnected ? 'Renew' : 'Connect'} Interactive Brokers, ${person.name}`} detail="About 10 minutes, once a year. After that, one tap.">
      <Steps steps={STEPS} />
      <DividendGuide platformId="ibkr" method="direct" />
      <p className="text-sm text-mute">Some option names may differ slightly in your account. This key hands out reports; it is not your password and it cannot place orders.</p>
      <form className="space-y-4" autoComplete="off" onSubmit={(event) => { event.preventDefault(); void run(() => connectIbkr({ token, queryId, days })); }}>
        <Field label="Query ID"><input required inputMode="numeric" className={FIELD} value={queryId} onChange={(event) => setQueryId(event.target.value)} /></Field>
        <Field label="Current Token" hint="Kept encrypted on the Nexus server. It is never shown again."><input required type="password" autoComplete="off" className={FIELD} value={token} onChange={(event) => setToken(event.target.value)} /></Field>
        <Field label="How long it lasts" hint="Nexus reminds you two weeks before it ends.">
          <select className={FIELD} value={days} onChange={(event) => setDays(Number(event.target.value))}>
            <option value={365}>1 year</option><option value={180}>6 months</option><option value={90}>3 months</option><option value={30}>1 month</option><option value={7}>1 week</option>
          </select>
        </Field>
        {error && <Notice tone="warn" role="alert">{error}</Notice>}
        {isBusy && <Notice role="status">{waiting}</Notice>}
        <div className="flex flex-wrap gap-3">
          <MainButton type="submit" disabled={isBusy}>{isBusy ? 'Please wait…' : 'Connect'}</MainButton>
          {isConnected && <PlainButton type="button" disabled={isBusy} onClick={() => setShowsForm(false)}>Use the current key</PlainButton>}
          <PlainButton type="button" disabled={isBusy} onClick={onUseFile}>Upload a file instead</PlainButton>
        </div>
      </form>
    </Step>
  );
}
