import React, { useState } from 'react';
import { usePortfolio } from '../../store/PortfolioContext';
import { Answers, MainButton, Notice } from '../sources/parts';
import { Choice } from '../view/controls';
import { RowList, SettingsStep, useSaving } from './parts';

const CURRENCIES = [{ value: 'CAD', label: 'Canadian dollar (CAD)' }, { value: 'USD', label: 'U.S. dollar (USD)' }, { value: 'INR', label: 'Indian rupee (INR)' }] as const;

export function CurrencyPage({ onBack }: { onBack: () => void }) {
  const { primaryCurrency, secondaryCurrency, setPortfolioCurrencies, currentUserRole } = usePortfolio();
  const { isBusy, run, message } = useSaving();
  const [currency, setCurrency] = useState(primaryCurrency);
  const isOwner = currentUserRole === 'owner';
  return (
    <SettingsStep title="Currency" detail="The totals on Home and Holdings start in this currency, for everyone who uses this portfolio. Each holding keeps its own." onBack={onBack}>
      {message}
      {isOwner ? (
        <>
          <Answers label="Currency for totals" options={[...CURRENCIES]} value={currency} onChange={setCurrency} />
          <MainButton
            disabled={isBusy || currency === primaryCurrency}
            onClick={() => void run(() => setPortfolioCurrencies(currency, secondaryCurrency === currency ? (currency === 'USD' ? 'CAD' : 'USD') : secondaryCurrency), 'Saved.')}
          >Save</MainButton>
        </>
      ) : <Notice>Totals are in {CURRENCIES.find(({ value }) => value === primaryCurrency)?.label}. Only an owner of this portfolio can change that.</Notice>}
    </SettingsStep>
  );
}

export function AppearancePage({ isDark, onDark, onBack }: { isDark: boolean; onDark: (isDark: boolean) => void; onBack: () => void }) {
  return (
    <SettingsStep title="Appearance" detail="On this device only." onBack={onBack}>
      <Choice label="Appearance" options={[{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} value={isDark ? 'dark' : 'light'} onChange={(value) => onDark(value === 'dark')} />
    </SettingsStep>
  );
}

export function HelpPage({ onOpenDocs, onOpenChecklist, onBack }: { onOpenDocs: () => void; onOpenChecklist?: () => void; onBack: () => void }) {
  return (
    <SettingsStep title="Help" onBack={onBack}>
      <RowList label="Help" rows={[
        { id: 'docs', label: 'How Nexus works', detail: 'Guides for every part', onPress: onOpenDocs },
        ...(onOpenChecklist ? [{ id: 'checklist', label: 'Setup checklist', detail: 'What is left to set up', onPress: onOpenChecklist }] : []),
      ]} />
    </SettingsStep>
  );
}
