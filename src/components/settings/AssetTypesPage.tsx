import React, { useRef, useState } from 'react';
import Papa from 'papaparse';
import { AssetClassLogo } from '../../lib/assetClassBranding';
import { downloadCsv } from '../../lib/holdingsCsv';
import { SYSTEM_ASSET_CLASSES } from '../../lib/systemAssetClasses';
import type { AssetClassDef } from '../../store/db';
import { usePortfolio } from '../../store/PortfolioContext';
import { recordEvent } from '../../store/setupHistory';
import { AddAssetClassModal } from '../AddAssetClassModal';
import { MainButton, Panel, PlainButton } from '../sources/parts';
import { AskFirst, EACH, SettingsStep, useSaving } from './parts';

const COLUMNS = ['Country', 'Asset Class Name', 'Image URL'];
const plain = (text: string) => text.trim().toLowerCase();
const count = (size: number) => `${size} ${size === 1 ? 'holding' : 'holdings'}`;

export function AssetTypesPage({ onBack }: { onBack: () => void }) {
  const { savedAssets, assetClasses, importAssetClasses, removeAssetClass, clearAllAssetClasses } = usePortfolio();
  const { isBusy, run, message } = useSaving();
  const [isOpen, setIsOpen] = useState(false);
  const [editing, setEditing] = useState<AssetClassDef | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const uses = ({ name, country }: AssetClassDef) => savedAssets.filter((asset) => plain(asset.assetClass) === plain(name) && asset.country === country).length;
  const all = [...SYSTEM_ASSET_CLASSES, ...assetClasses];
  const known = new Set(all.map(({ country, name }) => `${country} ${plain(name)}`));
  // Holdings can use a type that nobody has added here.
  const unlisted = [...new Map(savedAssets.filter((asset) => asset.assetClass && !known.has(`${asset.country} ${plain(asset.assetClass)}`))
    .map((asset) => [`${asset.country} ${plain(asset.assetClass)}`, { id: '', country: asset.country, name: asset.assetClass } as AssetClassDef])).values()];
  const countries = [...new Set([...all, ...unlisted].map(({ country }) => country))].sort();
  const custom = new Set(assetClasses.map(({ country, name }) => `${country} ${plain(name)}`));
  const using = savedAssets.filter((asset) => custom.has(`${asset.country} ${plain(asset.assetClass)}`)).length;
  const edit = (each: AssetClassDef | null) => { setEditing(each); setIsOpen(true); };

  const saveList = () => downloadCsv(Papa.unparse({
    fields: COLUMNS,
    data: [...all, ...unlisted].sort((left, right) => left.country.localeCompare(right.country) || left.name.localeCompare(right.name)).map(({ country, name, image }) => [country, name, image ?? '']),
  }), 'asset_classes_template.csv');

  const addFromFile = async (chosen: File) => {
    const { data } = Papa.parse<Record<string, string>>(await chosen.text(), { header: true, skipEmptyLines: true });
    const rows = data.map((row) => ({ country: row.Country?.trim() || 'India', name: (row['Asset Class Name'] || row.Name || '').trim(), image: (row['Image URL'] || row.Image || '').trim() }))
      .filter(({ name }) => name && !['asset class name', 'name'].includes(plain(name)));
    const fresh = [...new Map(rows.map((row) => [`${row.country} ${plain(row.name)}`, row])).entries()].filter(([key]) => !known.has(key)).map(([, row]) => ({ ...row, id: crypto.randomUUID() }));
    if (rows.length === 0) throw new Error('No asset types found. The file needs the columns Country and Asset Class Name.');
    if (fresh.length === 0) throw new Error('Every asset type in this file is already here.');
    await importAssetClasses([...assetClasses, ...fresh]);
    recordEvent('csv_import_run', `Imported ${fresh.length} asset classes from CSV`, 'success');
  };

  return (
    <SettingsStep title="Asset types" back="Advanced" onBack={onBack} detail="The kinds of holdings you can choose from, such as stocks or cash.">
      {message}
      <div className="flex flex-wrap gap-3">
        <MainButton onClick={() => edit(null)}>Add a type</MainButton>
        <PlainButton onClick={saveList}>Save as a table</PlainButton>
        <PlainButton disabled={isBusy} onClick={() => file.current?.click()}>Add from a table</PlainButton>
        <input ref={file} type="file" accept=".csv,.tsv" aria-label="Table with asset types" className="hidden" onChange={(event) => { const chosen = event.target.files?.[0]; event.target.value = ''; if (chosen) void run(() => addFromFile(chosen), 'The new types are added.'); }} />
      </div>
      {countries.map((country) => (
        <Panel key={country} title={country}>
          {[...all, ...unlisted].filter((each) => each.country === country).map((each) => {
            const isOwn = assetClasses.includes(each);
            return (
              <div key={each.id || each.name} className={EACH}>
                <div className="flex min-w-0 items-center gap-3">
                  <AssetClassLogo name={each.name} image={each.image} className="h-9 w-9 shrink-0" />
                  <div className="min-w-0"><p className="break-words font-semibold">{each.name}</p><p className="text-[15px] text-mute">{isOwn ? count(uses(each)) : each.id ? `${count(uses(each))}, always there` : `${count(uses(each))}, not in your list`}</p></div>
                </div>
                {isOwn && (
                  <div className="flex flex-wrap gap-3">
                    <PlainButton aria-label={`Change ${each.name}`} onClick={() => edit(each)}>Change</PlainButton>
                    <AskFirst
                      button="Delete" spoken={`Delete ${each.name}`} question={`Delete ${each.name}?`} yes="Yes, delete" no="Keep" disabled={isBusy}
                      detail={uses(each) ? `${count(uses(each))} in ${country} use it and keep the name.` : 'No holding uses it.'} onYes={() => void run(() => removeAssetClass(each.id), `${each.name} is deleted.`)}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </Panel>
      ))}
      {assetClasses.length > 0 && (
        <section className="border-t border-line pt-6">
          <AskFirst
            button="Delete all asset types" question={`Delete the ${assetClasses.length} ${assetClasses.length === 1 ? 'type' : 'types'} you added?`} yes="Yes, delete them all" no="Keep them" disabled={isBusy}
            detail={`${using === 0 ? 'No holding uses them' : `${count(using)} ${using === 1 ? 'uses' : 'use'} them and ${using === 1 ? 'keeps' : 'keep'} the name`}. This cannot be undone.`} onYes={() => void run(clearAllAssetClasses, 'The types you added are deleted.')}
          />
        </section>
      )}
      <AddAssetClassModal open={isOpen} onOpenChange={setIsOpen} classToEdit={editing} />
    </SettingsStep>
  );
}
