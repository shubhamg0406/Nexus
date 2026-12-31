import React, { useEffect, useRef, useState } from 'react';
import { applyBackup, readBackup } from '../../lib/backup';
import { buildExportPayload, downloadExportFile, getImportPreview } from '../../lib/dataPortability';
import type { ImportMode, NexusExportData } from '../../lib/dataPortability';
import { loadFromDrive, saveToDrive } from '../../lib/driveBackup';
import { downloadCsv, exportList } from '../../lib/holdingsCsv';
import type { ListCountry } from '../../lib/holdingsCsv';
import { getGoogleClientId, preloadGoogleSignIn } from '../../lib/priceSheetClient';
import { usePortfolio } from '../../store/PortfolioContext';
import { recordEvent } from '../../store/setupHistory';
import { Answers, MainButton, Notice, PlainButton } from '../sources/parts';
import { AskFirst, SettingsStep, useSaving } from './parts';

const count = (size: number, one: string, many = `${one}s`) => `${size} ${size === 1 ? one : many}`;
const nameDay = (day: string) => new Date(day).toLocaleDateString('en-CA', { month: 'long', day: 'numeric', year: 'numeric' });

export function BackupPage({ onBack }: { onBack: () => void }) {
  const { assets, savedAssets, assetClasses, baseCurrency, primaryCurrency, secondaryCurrency, householdFinance, dailyTotals, clearAllAssets } = usePortfolio();
  const { isBusy, run, setNote, message } = useSaving();
  const [found, setFound] = useState<{ data: NexusExportData; savedAt?: string } | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const hasDrive = Boolean(getGoogleClientId());
  useEffect(() => { if (hasDrive) void preloadGoogleSignIn().catch(() => undefined); }, [hasDrive]);
  // Never the connected holdings: they come back by themselves, and would count twice.
  const copy = () => buildExportPayload({ assets: savedAssets, assetClasses, baseCurrency, primaryCurrency, secondaryCurrency, householdFinance, dailyTotals });
  const open = (raw: unknown, savedAt?: string) => {
    const data = readBackup(raw);
    setFound({ data, savedAt: data.exportedAt || savedAt });
    window.scrollTo(0, 0);
  };
  const isEmpty = savedAssets.length === 0;

  if (found) return <RestoreStep {...found} onBack={() => setFound(null)} onDone={(text) => { setFound(null); setNote(text); }} />;

  const saveTable = (country: ListCountry) => {
    const size = assets.filter((asset) => asset.country === country).length;
    if (size === 0) return setNote(`There are no holdings in ${country}.`);
    downloadCsv(exportList(country, assets), `${country.toLowerCase()}_holdings_export.csv`);
    recordEvent('csv_export_run', `Exported ${size} ${country} holdings as CSV`, 'success');
  };

  return (
    <SettingsStep title="Backup" onBack={onBack}>
      {message}
      <Part title="A copy on this device" detail="Everything you entered: holdings, notes, contribution room and saved daily totals. It shows what you own, so keep it somewhere safe.">
        <MainButton disabled={isEmpty} onClick={() => void run(async () => downloadExportFile(copy()), 'The copy is in your downloads.')}>Save a copy</MainButton>
        <PlainButton disabled={isBusy} onClick={() => file.current?.click()}>Bring back a copy</PlainButton>
        <input
          ref={file} type="file" accept=".json,application/json" aria-label="Copy to bring back" className="hidden"
          onChange={(event) => {
            const chosen = event.target.files?.[0];
            event.target.value = '';
            if (chosen) void run(async () => { open(await chosen.text().then(JSON.parse).catch(() => null)); });
          }}
        />
      </Part>
      <Part title="A copy in your Google Drive" detail={hasDrive ? 'Google asks you to sign in. Nexus can open only files it made itself.' : 'Google sign-in for files is not set up in this Nexus.'}>
        {hasDrive && (
          <>
            <PlainButton disabled={isBusy || isEmpty} onClick={() => void run(() => saveToDrive(copy()), 'Saved in your Google Drive. It replaced the copy from before.')}>Save to Drive</PlainButton>
            <PlainButton disabled={isBusy} onClick={() => void run(async () => { const { raw, savedAt } = await loadFromDrive(); open(raw, savedAt); })}>Bring back from Drive</PlainButton>
          </>
        )}
      </Part>
      <Part title="Holdings as a table" detail="Opens in Excel or Google Sheets. Holdings from connections are included.">
        {(['Canada', 'India'] as const).map((country) => <PlainButton key={country} onClick={() => saveTable(country)}>{country} (CSV)</PlainButton>)}
      </Part>
      <section className="border-t border-line pt-6">
        <h2 className="font-semibold">Delete all holdings</h2>
        <p className="mb-3 mt-1 text-mute">Save a copy first. Without one, nobody can bring them back.</p>
        <AskFirst
          button="Delete all holdings" question={`Delete ${count(savedAssets.length, 'holding')}?`} yes="Yes, delete them all" no="Keep them" disabled={isBusy || isEmpty}
          detail="This cannot be undone. The totals saved for each day, which draw the chart on Home, stay." option={dailyTotals.length > 0 ? 'Delete the saved daily totals too' : undefined}
          onYes={(isOptionOn) => void run(() => clearAllAssets(isOptionOn), 'All holdings are deleted.')}
        />
      </section>
    </SettingsStep>
  );
}

function Part({ title, detail, children }: { title: string; detail: string; children: React.ReactNode }) {
  return <section><h2 className="font-semibold">{title}</h2><p className="mt-1 text-mute">{detail}</p><div className="mt-3 flex flex-wrap gap-3">{children}</div></section>;
}

function RestoreStep({ data, savedAt, onBack, onDone }: { data: NexusExportData; savedAt?: string; onBack: () => void; onDone: (text: string) => void }) {
  const { savedAssets, assetClasses, householdFinance, dailyTotals, replaceCloudPortfolio } = usePortfolio();
  const { isBusy, run, message } = useSaving();
  const [mode, setMode] = useState<ImportMode>('merge');
  const { savedDays } = getImportPreview(data);
  const size = data.portfolios[0].assets.length;
  const result = applyBackup(data, mode, { assets: savedAssets, assetClasses, householdFinance });
  const added = result.assets.length - savedAssets.length;

  const bringBack = () => void run(async () => {
    await replaceCloudPortfolio(result);
    if (data.preferences?.checklist) try { window.localStorage.setItem('nexus-checklist-state', JSON.stringify(data.preferences.checklist)); } catch { /* The checklist starts again. */ }
    onDone(mode === 'replace' ? `Your portfolio is now the copy, with ${count(size, 'holding')}.` : `Added ${count(added, 'holding')}.`);
  });

  return (
    <SettingsStep title="Bring back a copy" back="Backup" onBack={onBack} detail={`${count(size, 'holding')}${savedDays ? ` and the totals of ${count(savedDays, 'day')}` : ''}${savedAt ? `, saved on ${nameDay(savedAt)}` : ''}. Nothing has changed yet.`}>
      {message}
      <Answers label="What to do with it" options={[{ value: 'merge', label: 'Add what is missing here' }, { value: 'replace', label: 'Replace everything here' }]} value={mode} onChange={setMode} />
      {mode === 'merge' ? (
        <>
          <Notice>{added > 0 ? `${count(added, 'holding')} will be added. What you have now stays as it is.` : 'Everything in this copy is already here.'}</Notice>
          <MainButton disabled={isBusy || added === 0} onClick={bringBack}>Add {count(added, 'holding')}</MainButton>
        </>
      ) : (
        <AskFirst
          button="Replace everything" question={`Replace your ${count(savedAssets.length, 'holding')} with the ${size} in this copy?`} yes="Yes, replace" disabled={isBusy} onYes={bringBack}
          detail={`Changes since the copy are lost${savedDays && dailyTotals.length ? ', and so are the daily totals saved here' : ''}. This cannot be undone.`}
        />
      )}
    </SettingsStep>
  );
}
