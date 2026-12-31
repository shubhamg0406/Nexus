import React, { useEffect, useRef, useState } from 'react';
import { countChanges, readBackup, withoutConnected } from '../../lib/backup';
import type { FoundBackup } from '../../lib/backup';
import { buildExportPayload, downloadExportFile, getImportPreview } from '../../lib/dataPortability';
import type { ImportMode } from '../../lib/dataPortability';
import { missingDividends } from '../../lib/dividends';
import { missingTrades } from '../../lib/trades';
import { loadFromDrive, saveToDrive } from '../../lib/driveBackup';
import { downloadCsv, exportList } from '../../lib/holdingsCsv';
import type { ListCountry } from '../../lib/holdingsCsv';
import { getGoogleClientId, preloadGoogleSignIn } from '../../lib/priceSheetClient';
import { RESTORE_DAYS, UndoTooLargeError } from '../../lib/sources';
import { usePortfolio } from '../../store/PortfolioContext';
import { recordEvent } from '../../store/setupHistory';
import { Answers, MainButton, Notice, PlainButton } from '../sources/parts';
import { AskFirst, SettingsStep, useSaving } from './parts';

const count = (size: number, one: string, many = `${one}s`) => `${size} ${size === 1 ? one : many}`;
const nameDay = (day: string) => new Date(day).toLocaleDateString('en-CA', { month: 'long', day: 'numeric', year: 'numeric' });

export function BackupPage({ onBack }: { onBack: () => void }) {
  const { assets, savedAssets, assetClasses, baseCurrency, primaryCurrency, secondaryCurrency, householdFinance, dailyTotals, changeMonths, changeBase, dividends = [], dividendPeriods = [], trades = [], tradePeriods = [], taxPools = [], rightNumbers = [], portfolios, activePortfolioId, clearAllAssets } = usePortfolio();
  const { isBusy, run, setNote, message } = useSaving();
  const [found, setFound] = useState<Found | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const hasDrive = Boolean(getGoogleClientId());
  useEffect(() => { if (hasDrive) void preloadGoogleSignIn().catch(() => undefined); }, [hasDrive]);
  // Never the connected holdings: they come back by themselves, and would count twice.
  const copy = () => buildExportPayload({ portfolioName: portfolios.find(({ id }) => id === activePortfolioId)?.name, assets: withoutConnected(savedAssets), assetClasses, baseCurrency, primaryCurrency, secondaryCurrency, householdFinance, dailyTotals, changeMonths, changeBase, dividends, dividendPeriods, trades, tradePeriods, taxPools, rightNumbers });
  const open = (raw: unknown, savedAt?: string, onOlder?: () => void) => {
    const backup = readBackup(raw);
    setFound({ ...backup, savedAt: backup.data.exportedAt || savedAt, onOlder });
    window.scrollTo(0, 0);
  };
  const openDrive = (isOlder = false) => void run(async () => {
    const { raw, savedAt, hasOlder } = await loadFromDrive(isOlder);
    open(raw, savedAt, hasOlder ? () => openDrive(true) : undefined);
  });
  const isEmpty = savedAssets.length === 0;

  if (found) return <RestoreStep key={found.savedAt} {...found} onBack={() => setFound(null)} onDone={(text) => { setFound(null); setNote(text); }} />;

  const saveTable = (country: ListCountry) => {
    const size = assets.filter((asset) => asset.country === country).length;
    if (size === 0) return setNote(`There are no holdings in ${country}.`);
    downloadCsv(exportList(country, assets), `${country.toLowerCase()}_holdings_export.csv`);
    recordEvent('csv_export_run', `Exported ${size} ${country} holdings as CSV`, 'success');
  };

  return (
    <SettingsStep title="Backup" onBack={onBack}>
      {message}
      <Part title="A copy on this device" detail="Everything you entered: holdings, notes, contribution room, dividends, purchases and sales, and saved daily totals. It shows what you own, so keep it somewhere safe.">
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
            <PlainButton disabled={isBusy || isEmpty} onClick={() => void run(() => saveToDrive(copy()), 'Saved in your Google Drive as nexus-backup.json.')}>Save to Drive</PlainButton>
            <PlainButton disabled={isBusy} onClick={() => openDrive()}>Bring back from Drive</PlainButton>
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
          detail="This cannot be undone. The totals saved for each day, which draw the chart on Home, stay, and so do dividends." option={dividends.length > 0 ? 'Delete the saved daily totals and dividends too' : dailyTotals.length > 0 ? 'Delete the saved daily totals too' : undefined}
          onYes={(isOptionOn) => void run(() => clearAllAssets(isOptionOn), 'All holdings are deleted.')}
        />
      </section>
    </SettingsStep>
  );
}

function Part({ title, detail, children }: { title: string; detail: string; children: React.ReactNode }) {
  return <section><h2 className="font-semibold">{title}</h2><p className="mt-1 text-mute">{detail}</p><div className="mt-3 flex flex-wrap gap-3">{children}</div></section>;
}

interface Found extends FoundBackup { savedAt?: string; /** From Google Drive, where an older one is kept too. */ onOlder?: () => void }

function RestoreStep({ data, isOld, leftOut, savedAt, onOlder, onBack, onDone }: Found & { key?: React.Key; onBack: () => void; onDone: (text: string) => void }) {
  const { savedAssets, restoreBackup, dividends = [], trades = [], tradePeriods = [], taxPools = [] } = usePortfolio();
  const newDividends = missingDividends(dividends, data.portfolios[0].dividends).length;
  const newTrades = missingTrades({ trades, tradePeriods, taxPools }, data.portfolios[0]).add!.length;
  const { isBusy, run, message } = useSaving();
  const [mode, setMode] = useState<ImportMode>('merge');
  const [isTooLarge, setIsTooLarge] = useState(false);
  const { savedDays } = getImportPreview(data);
  const size = data.portfolios[0].assets.length;
  const expected = countChanges(savedAssets, data, mode);
  const { added, changed, removed } = expected;

  const toAdd = [(added > 0 || newDividends + newTrades === 0) && count(added, 'holding'), newDividends > 0 && count(newDividends, 'dividend'), newTrades > 0 && count(newTrades, 'purchase or sale', 'purchases and sales')].filter(Boolean).join(', ').replace(/, ([^,]*)$/, ' and $1');

  const bringBack = (withoutUndo = false) => void run(async () => {
    try {
      await restoreBackup({ data, mode, expected, withoutUndo });
    } catch (failure) {
      if (failure instanceof UndoTooLargeError) setIsTooLarge(true);
      throw failure;
    }
    if (data.preferences?.checklist) try { window.localStorage.setItem('nexus-checklist-state', JSON.stringify(data.preferences.checklist)); } catch { /* The checklist starts again. */ }
    onDone(`Done: ${added} added, ${changed} changed, ${removed} removed${newDividends > 0 ? `, ${count(newDividends, 'dividend')} added` : ''}${newTrades > 0 ? `, ${count(newTrades, 'purchase or sale', 'purchases and sales')} added` : ''}.${withoutUndo ? '' : ` You can undo this for ${RESTORE_DAYS} days in Update, under Recent updates.`}`);
  });

  return (
    <SettingsStep title="Bring back a copy" back="Backup" onBack={onBack} detail={`${count(size, 'holding')}${savedDays ? ` and the totals of ${count(savedDays, 'day')}` : ''}, ${savedAt ? `saved on ${nameDay(savedAt)}` : 'without a date'}. Nothing has changed yet.`}>
      {message}
      {isOld && <Notice tone="warn">An earlier version of Nexus made this copy. It may be out of date, or miss holdings. Compare it with what you have before you use it.</Notice>}
      {leftOut > 0 && <Notice>{count(leftOut, 'holding')} from Upstox or Splitwise {leftOut === 1 ? 'is' : 'are'} left out. The connection brings {leftOut === 1 ? 'it' : 'them'} in.</Notice>}
      <details className="rounded-box border border-line bg-card px-4">
        <summary className="min-h-11 cursor-pointer py-2.5 font-medium text-link">Show what is in it</summary>
        <ul className="max-h-80 overflow-y-auto pb-3">{data.portfolios[0].assets.map(({ id, name, owner }) => <li key={id} className="break-words py-1">{name}{owner && <span className="text-mute">, {owner}</span>}</li>)}</ul>
      </details>
      <Answers label="What to do with it" options={[{ value: 'merge', label: 'Add what is missing here' }, { value: 'replace', label: 'Replace everything here' }]} value={mode} onChange={(next) => { setMode(next); setIsTooLarge(false); }} />
      <dl aria-label="What will change" className="divide-y divide-line rounded-box border border-line bg-card">
        {([['Added', added], ['Changed', changed], ['Removed', removed], ...(newDividends > 0 ? [['Dividends added', newDividends] as const] : []), ...(newTrades > 0 ? [['Purchases and sales added', newTrades] as const] : [])] as const).map(([word, amount]) => <div key={word} className="flex justify-between px-4 py-2.5"><dt>{word}</dt><dd className="font-semibold">{amount}</dd></div>)}
      </dl>
      {isTooLarge ? (
        <AskFirst
          key="large" button="Go ahead without Undo" question="Bring it back without a way to undo it?" yes="Yes, without Undo" disabled={isBusy} onYes={() => bringBack(true)}
          detail="Save a copy of what you have now first, under Backup."
        />
      ) : (
        <AskFirst
          key={mode} button={mode === 'merge' ? `Add ${toAdd}` : 'Replace everything'} disabled={isBusy || (mode === 'merge' && added === 0 && newDividends + newTrades === 0)} onYes={() => bringBack()}
          question={mode === 'merge' ? `Add ${toAdd} to what you have?` : `Replace your ${count(savedAssets.length, 'holding')} with the ${size} in this copy?`} yes={mode === 'merge' ? 'Yes, add' : 'Yes, replace'}
          detail={`${mode === 'merge' ? 'What you have now stays as it is.' : 'Asset types, currencies and contribution room come from the copy too, if it has them. Daily totals, dividends, purchases and sales saved here stay.'} You can undo this for ${RESTORE_DAYS} days.`}
        />
      )}
      {onOlder && <PlainButton disabled={isBusy} onClick={onOlder}>Look at the older copy in Drive</PlainButton>}
    </SettingsStep>
  );
}
