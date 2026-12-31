import React, { useState } from 'react';
import type { PriceProvider } from '../../lib/api';
import { usePortfolio } from '../../store/PortfolioContext';
import { recordEvent } from '../../store/setupHistory';
import { Field, FIELD, MainButton } from '../sources/parts';
import { SettingsStep, useSaving } from './parts';

const SOURCES: Array<{ value: PriceProvider; label: string }> = [{ value: 'yahoo', label: 'Yahoo Finance' }, { value: 'alphavantage', label: 'Alpha Vantage' }, { value: 'finnhub', label: 'Finnhub' }];
const SAME = 'app-default';
const BOX = 'grid gap-4 rounded-control border border-line bg-card p-4 sm:grid-cols-2';

/** Where prices come from: the order for everyone, and own keys on this device. */
export function PriceSourcesPage({ onBack }: { onBack: () => void }) {
  const { sharedPriceProviderSettings, updatePriceProviderSettings, userProviderOverrides, updateUserProviderOverrides } = usePortfolio();
  const { isBusy, run, message } = useSaving();
  const [shared, setShared] = useState(sharedPriceProviderSettings);
  const [own, setOwn] = useState(userProviderOverrides);
  const pick = (value: string, onChange: (value: string) => void, isOwn = false) => (
    <select className={FIELD} value={value} onChange={(event) => onChange(event.target.value)}>
      {isOwn && <option value={SAME}>Same as everyone</option>}
      {SOURCES.map((source) => <option key={source.value} value={source.value}>{source.label}</option>)}
    </select>
  );

  return (
    <SettingsStep title="Where prices come from" back="Advanced" onBack={onBack} detail="Nexus picks the best source for each kind of holding. Indian mutual funds use the official daily list. This is only for when the usual source has no price.">
      {message}
      <section>
        <h2 className="mb-2 font-semibold">For everyone in this portfolio</h2>
        <form
          className={BOX}
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await updatePriceProviderSettings(shared);
              recordEvent('provider_preference_changed', 'Price sources saved', 'info', `First: ${shared.primaryProvider}, then: ${shared.secondaryProvider}`);
            }, 'Saved for everyone.');
          }}
        >
          <Field label="Try first">{pick(shared.primaryProvider, (value) => setShared({ ...shared, primaryProvider: value as PriceProvider }))}</Field>
          <Field label="Then">{pick(shared.secondaryProvider, (value) => setShared({ ...shared, secondaryProvider: value as PriceProvider }))}</Field>
          <div className="sm:col-span-2"><MainButton type="submit" disabled={isBusy}>Save for everyone</MainButton></div>
        </form>
      </section>
      <section>
        <h2 className="mb-2 font-semibold">Your own keys</h2>
        <form
          className={BOX}
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await updateUserProviderOverrides(own);
              recordEvent('provider_preference_changed', own.enabled ? 'Own price keys saved' : 'Own price keys turned off', 'info');
            }, 'Saved on this device.');
          }}
        >
          <label className="flex min-h-11 items-center gap-3 sm:col-span-2"><input type="checkbox" className="h-5 w-5" checked={own.enabled} onChange={(event) => setOwn({ ...own, enabled: event.target.checked })} />Use my own keys on this device</label>
          {own.enabled && (
            <>
              <Field label="Alpha Vantage key"><input type="password" autoComplete="off" className={FIELD} value={own.alphaVantageApiKey} onChange={(event) => setOwn({ ...own, alphaVantageApiKey: event.target.value.trim() })} /></Field>
              <Field label="Finnhub key"><input type="password" autoComplete="off" className={FIELD} value={own.finnhubApiKey} onChange={(event) => setOwn({ ...own, finnhubApiKey: event.target.value.trim() })} /></Field>
              <Field label="Try first">{pick(own.primaryProviderOverride, (value) => setOwn({ ...own, primaryProviderOverride: value as typeof own.primaryProviderOverride }), true)}</Field>
              <Field label="Then">{pick(own.secondaryProviderOverride, (value) => setOwn({ ...own, secondaryProviderOverride: value as typeof own.secondaryProviderOverride }), true)}</Field>
            </>
          )}
          <div className="sm:col-span-2"><MainButton type="submit" disabled={isBusy || (!own.enabled && !userProviderOverrides.enabled)}>Save on this device</MainButton></div>
        </form>
      </section>
    </SettingsStep>
  );
}
