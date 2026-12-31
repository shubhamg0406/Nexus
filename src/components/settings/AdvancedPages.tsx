import React, { useEffect, useState } from 'react';
import type { PriceProviderSettings } from '../../lib/api';
import type { SettingsPage } from '../../lib/appNavigation';
import { useAuth } from '../../store/AuthContext';
import { getAllAssetClasses, getAllAssets, getSetting } from '../../store/db';
import type { Asset, AssetClassDef } from '../../store/db';
import { usePortfolio } from '../../store/PortfolioContext';
import type { PortfolioBaseCurrency, PortfolioCurrency } from '../../store/portfolioHelpers';
import { clearSetupHistory, getSetupHistory, recordEvent } from '../../store/setupHistory';
import type { BrokerConnectionConfig, UserBrokerConnections } from '../../store/userPreferences';
import { getWorkspaceOwnership, resetWorkspaceOwnership } from '../../store/workspaceOwnership';
import { AiSettingsCard } from '../AiSettingsCard';
import { ProviderCapabilityMatrix } from '../ProviderCapabilityMatrix';
import { ProviderCredentialsSection } from '../ProviderCredentialsSection';
import { SetupHealthCard } from '../SetupHealthCard';
import { SetupHistoryPanel } from '../SetupHistoryPanel';
import { Answers, Field, FIELD, MainButton, Notice, PlainButton } from '../sources/parts';
import { AskFirst, RowList, SettingsStep, useSaving } from './parts';

interface PageProps { onBack: () => void }
const isThisDevice = () => ['localhost', '127.0.0.1'].includes(window.location.hostname);

export function AdvancedPage({ onPage, onStartSetupWizard, onBack }: PageProps & { onPage: (page: SettingsPage) => void; onStartSetupWizard: () => void }) {
  const row = (id: SettingsPage, label: string, detail: string) => ({ id, label, detail, onPress: () => onPage(id) });
  return (
    <SettingsStep title="Advanced" detail="Most people never need these." onBack={onBack}>
      <RowList label="Advanced" rows={[
        row('estimate', 'Estimate: why your total changed', 'What you paid, prices and exchange rates'),
        row('asset-types', 'Asset types', 'The kinds of holdings you can choose from'),
        row('price-sources', 'Where prices come from', 'The order, and your own keys'),
        row('keys', 'Key for reading screenshots', 'For adding holdings from a picture'),
        row('storage', 'Where your data is kept', 'Look it up or choose again'),
        row('checks', 'Check the connections', 'What is set up in this Nexus, and what is not'),
        row('history', 'Setup history', 'What was changed on this device'),
        { id: 'wizard', label: 'Guided setup', detail: 'For whoever runs this Nexus', onPress: onStartSetupWizard },
        ...(isThisDevice() ? [row('this-device', 'Data on this device', 'Move an old copy to your account')] : []),
        row('unused', 'Not used by Nexus', 'Saved entries that change nothing'),
      ]} />
    </SettingsStep>
  );
}

export function KeysPage({ onBack }: PageProps) {
  return <SettingsStep title="Key for reading screenshots" back="Advanced" onBack={onBack}><AiSettingsCard /></SettingsStep>;
}

export function ChecksPage({ onBack }: PageProps) {
  return <SettingsStep isWide title="Check the connections" back="Advanced" detail="For whoever runs this Nexus." onBack={onBack}><SetupHealthCard /><ProviderCapabilityMatrix /></SettingsStep>;
}

export function HistoryPage({ onBack }: PageProps) {
  const [events, setEvents] = useState(getSetupHistory);
  return <SettingsStep title="Setup history" back="Advanced" onBack={onBack}><SetupHistoryPanel events={events} onClear={() => { clearSetupHistory(); setEvents(getSetupHistory()); }} /></SettingsStep>;
}

export function StoragePage({ onBack }: PageProps) {
  const { user } = useAuth();
  const [mode, setMode] = useState(() => getWorkspaceOwnership(user?.uid)?.mode ?? null);
  const { run, message } = useSaving();
  return (
    <SettingsStep title="Where your data is kept" back="Advanced" onBack={onBack}>
      {message}
      <p>{mode === 'selfOwned' ? 'You chose to keep it in a Google Cloud project of your own. That needs extra setup.' : mode === 'hosted' ? 'In the database of this Nexus.' : 'You have not chosen on this device. Nexus asks when you open it next.'}</p>
      {mode && (
        <AskFirst
          button="Choose again" question="Choose again where your data is kept?" yes="Yes, ask me again" detail="Nexus asks the next time you open it. Your holdings stay where they are."
          onYes={() => void run(async () => { resetWorkspaceOwnership(user?.uid); setMode(null); })}
        />
      )}
    </SettingsStep>
  );
}

interface OldCopy { assets: Asset[]; assetClasses: AssetClassDef[]; baseCurrency?: PortfolioBaseCurrency; primaryCurrency?: PortfolioCurrency; secondaryCurrency?: PortfolioCurrency; priceProviderSettings?: PriceProviderSettings }

/** Only where Nexus runs on this computer: a copy from before holdings were kept in the account. */
export function ThisDevicePage({ onBack }: PageProps) {
  const { savedAssets, assetClasses, baseCurrency, primaryCurrency, secondaryCurrency, sharedPriceProviderSettings, householdFinance, replaceCloudPortfolio } = usePortfolio();
  const { isBusy, run, message } = useSaving();
  const [old, setOld] = useState<OldCopy | null>(null);
  const [from, setFrom] = useState<'screen' | 'device'>('screen');
  const read = async () => {
    const [assets, classes, base, primary, secondary, prices] = await Promise.all([
      getAllAssets(), getAllAssetClasses(), getSetting<PortfolioBaseCurrency>('baseCurrency'), getSetting<PortfolioCurrency>('primaryCurrency'), getSetting<PortfolioCurrency>('secondaryCurrency'), getSetting<PriceProviderSettings>('priceProviderSettings'),
    ]);
    setOld({ assets, assetClasses: classes, baseCurrency: base ?? undefined, primaryCurrency: primary ?? undefined, secondaryCurrency: secondary ?? undefined, priceProviderSettings: prices ?? undefined });
  };
  useEffect(() => { void run(read); }, []);
  if (!isThisDevice()) return <SettingsStep title="Data on this device" back="Advanced" onBack={onBack}><p>This works only where Nexus runs on your own computer.</p></SettingsStep>;
  const source = from === 'device' ? old : { assets: savedAssets, assetClasses, baseCurrency, primaryCurrency, secondaryCurrency, priceProviderSettings: sharedPriceProviderSettings, householdFinance };
  const size = source?.assets.length ?? 0;
  return (
    <SettingsStep title="Data on this device" back="Advanced" onBack={onBack} detail="Replaces the holdings in your account with a copy from here. People who can sign in stay.">
      {message}
      <Answers label="Which copy" options={[{ value: 'screen', label: `What you see now, ${savedAssets.length} holdings` }, { value: 'device', label: old ? `Old copy in this browser, ${old.assets.length} holdings` : 'Old copy in this browser' }]} value={from} onChange={setFrom} />
      <PlainButton disabled={isBusy} onClick={() => void run(read)}>Read the old copy again</PlainButton>
      {size === 0 ? <Notice>There are no holdings in this copy.</Notice> : (
        <AskFirst
          key={from} button="Replace what is in my account" question={`Replace the ${savedAssets.length} holdings in your account with these ${size}?`} yes="Yes, replace" typed="REPLACE" disabled={isBusy}
          detail="Holdings, asset types, currency and price sources are overwritten. This cannot be undone." onYes={() => void run(() => replaceCloudPortfolio(source!), `Your account now has these ${size} holdings.`)}
        />
      )}
    </SettingsStep>
  );
}

const BROKER_FIELDS = [['accountLabel', 'Account name'], ['clientId', 'Client ID'], ['clientSecret', 'Client secret'], ['redirectUri', 'Return address'], ['accessToken', 'Access key']] as const satisfies ReadonlyArray<readonly [keyof BrokerConnectionConfig, string]>;

/** Entries that are saved and that no part of Nexus reads. They stay until the owner decides. */
export function UnusedPage({ onBack }: PageProps) {
  const { userBrokerConnections, updateUserBrokerConnections, workspacePreferences, updateWorkspacePreferences } = usePortfolio();
  const { isBusy, run, message } = useSaving();
  const [name, setName] = useState(workspacePreferences?.workspaceName ?? '');
  const [brokers, setBrokers] = useState<UserBrokerConnections>(userBrokerConnections);
  const change = (broker: keyof UserBrokerConnections, values: Partial<BrokerConnectionConfig>) => setBrokers({ ...brokers, [broker]: { ...brokers[broker], ...values } });
  return (
    <SettingsStep title="Not used by Nexus" back="Advanced" onBack={onBack} detail="These can be saved on this device, but nothing in Nexus reads them. There is no reason to enter a key here.">
      {message}
      <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void run(() => updateWorkspacePreferences({ ...workspacePreferences, workspaceName: name.trim() }), 'Saved.'); }}>
        <Field label="Name of this portfolio" hint="Leave it empty for the usual name."><input className={FIELD} value={name} onChange={(event) => setName(event.target.value)} /></Field>
        <PlainButton type="submit" disabled={isBusy}>Save the name</PlainButton>
      </form>
      <form className="space-y-6" onSubmit={(event) => { event.preventDefault(); void run(async () => { await updateUserBrokerConnections(brokers); recordEvent('key_saved', 'Broker credentials saved', 'info'); }, 'Saved on this device.'); }}>
        {([['upstox', 'Upstox'], ['groww', 'Groww']] as const).map(([broker, label]) => (
          <fieldset key={broker} className="space-y-4 rounded-control border border-line bg-card p-4">
            <legend className="sr-only">{label}</legend>
            <label className="flex min-h-11 items-center gap-3 font-semibold"><input type="checkbox" className="h-5 w-5" checked={brokers[broker].enabled} onChange={(event) => change(broker, { enabled: event.target.checked })} />{label} keys for prices of Indian stocks</label>
            {brokers[broker].enabled && BROKER_FIELDS.map(([field, title]) => (
              <Field key={field} label={title}><input type={field === 'clientSecret' || field === 'accessToken' ? 'password' : 'text'} autoComplete="off" className={FIELD} value={brokers[broker][field]} onChange={(event) => change(broker, { [field]: event.target.value })} /></Field>
            ))}
          </fieldset>
        ))}
        <MainButton type="submit" disabled={isBusy}>Save the broker keys</MainButton>
      </form>
      <ProviderCredentialsSection />
    </SettingsStep>
  );
}
