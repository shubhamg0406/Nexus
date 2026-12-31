import React, { useEffect, useMemo, useState } from 'react';
import { useConnectedAccounts } from '../../store/ConnectedAccountsContext';
import { usePortfolio } from '../../store/PortfolioContext';
import { findIndianSymbols } from '../../lib/connectedAccountsApi';
import { findPerson } from '../../lib/sources';
import type { Person } from '../../lib/sources';
import { findOwnSymbols, listMissingSymbols, planSymbols, readSymbol } from '../../lib/symbols';
import type { KnownSymbol } from '../../lib/symbols';
import { FIELD, MainButton, messageOf, Notice, Panel, PlainButton, Step } from './parts';

export const SYMBOLS_ID = 'symbols';

/** Stocks without a symbol, and a button to do something about it. Nothing when there are none. */
export function MissingSymbols({ onFind }: { onFind: () => void }) {
  const { savedAssets } = usePortfolio();
  const { length } = useMemo(() => listMissingSymbols(savedAssets), [savedAssets]);
  if (length === 0) return null;
  return (
    <Panel>
      <div className="flex items-center justify-between gap-4 px-4 py-3">
        <div><p className="font-semibold">{length} {length === 1 ? 'stock has' : 'stocks have'} no symbol</p><p className="text-sm text-mute">{length === 1 ? 'Its price does' : 'Their prices do'} not refresh.</p></div>
        <PlainButton className="shrink-0 px-3" onClick={onFind}>Find symbols</PlainButton>
      </div>
    </Panel>
  );
}

const show = (ticker: string) => ticker.replace(/^BOM:/, 'BSE:').replace(':', ' ');

/** Suggests a symbol for each stock that has only an ISIN. Nothing is saved before the user has seen and confirmed them. */
export function SymbolsStep({ people, back, onBack, onSaved }: { people: Person[]; back: string; onBack: () => void; onSaved: (note: string) => void }) {
  const { savedAssets, sharedIntegrationMembers, applyHoldingsUpdate } = usePortfolio();
  const { upstox } = useConnectedAccounts();
  const missing = useMemo(() => listMissingSymbols(savedAssets), [savedAssets]);
  const own = useMemo(() => findOwnSymbols(missing, savedAssets, sharedIntegrationMembers.flatMap((member) => member.upstox.holdings)), [missing, savedAssets, sharedIntegrationMembers]);
  const isConnected = Boolean(upstox?.connectedAt) && !['disconnected', 'revoked', 'connecting'].includes(upstox!.status);
  const [listed, setListed] = useState<Map<string, KnownSymbol>>(new Map());
  const [isLooking, setIsLooking] = useState(false);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [skipped, setSkipped] = useState<Record<string, boolean>>({});
  const [copied, setCopied] = useState('');
  const [error, setError] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  // Opened by "Find symbols", so this is the moment to ask.
  const open = isConnected ? missing.filter(({ isin }) => !own.has(isin)).map(({ isin }) => isin).join(',') : '';
  useEffect(() => {
    if (!open) return undefined;
    let isGone = false;
    setIsLooking(true);
    findIndianSymbols(open.split(','))
      .then((symbols) => { if (!isGone) setListed(new Map(symbols.map((symbol) => [symbol.isin, symbol]))); })
      .catch((failure) => { if (!isGone) setError(messageOf(failure)); })
      .finally(() => { if (!isGone) setIsLooking(false); });
    return () => { isGone = true; };
  }, [open]);

  const lines = missing.map((line) => ({ ...line, suggestion: own.get(line.isin) ?? listed.get(line.isin), isOwn: own.has(line.isin) }));
  const chosen = Object.fromEntries(lines.flatMap(({ isin, suggestion }) => {
    const ticker = suggestion ? (skipped[isin] ? null : suggestion.ticker) : readSymbol(typed[isin] ?? '');
    return ticker ? [[isin, ticker]] : [];
  }));
  const count = Object.keys(chosen).length;
  const wrong = lines.some(({ isin, suggestion }) => !suggestion && typed[isin]?.trim() && !chosen[isin]);

  const copy = async (isin: string) => {
    try {
      await navigator.clipboard.writeText(isin);
      setCopied(isin);
    } catch {
      setCopied('');
    }
  };
  const save = async () => {
    setIsSaving(true);
    setError('');
    const summary = `${count} ${count === 1 ? 'symbol' : 'symbols'} added`;
    const owners = [...new Set(lines.filter(({ isin }) => chosen[isin]).flatMap(({ holdings }) => holdings.map(({ owner }) => findPerson(people, owner)?.label ?? owner)))];
    const [source, ...otherSources] = owners.map((owner) => ({ platformId: SYMBOLS_ID, platformName: 'Symbols', owner, method: 'hand' as const }));
    try {
      await applyHoldingsUpdate({ changes: planSymbols(missing, chosen), source, ...(otherSources.length > 0 ? { otherSources } : {}), summary, isSorting: true });
      onSaved(`${summary}. The next price refresh includes ${count === 1 ? 'it' : 'them'}. You can undo this below.`);
    } catch (failure) {
      setError(messageOf(failure));
      setIsSaving(false);
    }
  };

  const suggested = lines.filter(({ suggestion }) => suggestion);
  const unknown = lines.filter(({ suggestion }) => !suggestion);
  return (
    <Step back={back} onBack={onBack} title="Find symbols" detail="A price can only be looked up with the symbol of the stock.">
      {missing.length === 0 && <p>Every stock has a symbol.</p>}
      {isLooking && <p role="status" className="text-mute">Looking for symbols…</p>}
      {suggested.length > 0 && (
        <Panel title="Check that these are the same companies">
          {suggested.map(({ isin, name, suggestion, isOwn }) => (
            <label key={isin} className="flex min-h-11 cursor-pointer items-center gap-3 px-4 py-3">
              <input type="checkbox" className="h-5 w-5 shrink-0 accent-action" checked={!skipped[isin]} onChange={(event) => setSkipped((given) => ({ ...given, [isin]: !event.target.checked }))} />
              <span className="min-w-0 flex-1"><span className="block break-words font-semibold">{name}</span><span className="block break-words text-sm text-mute">{isOwn ? 'Same ISIN as' : 'Listed as'} {suggestion!.name}, {isin}</span></span>
              <span className="max-w-[45%] shrink-0 break-all text-right font-semibold">{show(suggestion!.ticker)}</span>
            </label>
          ))}
        </Panel>
      )}
      {!isLooking && unknown.length > 0 && (
        <Panel title={suggested.length > 0 ? 'Not found, type these' : 'Type the symbols'}>
          {unknown.map(({ isin, name }) => {
            const isWrong = Boolean(typed[isin]?.trim()) && !chosen[isin];
            return (
              <div key={isin} className="grid gap-2 px-4 py-3 sm:grid-cols-[1fr_12rem] sm:items-center">
                <div className="min-w-0">
                  <p className="break-words font-semibold">{name}</p>
                  <button type="button" onClick={() => void copy(isin)} aria-label={`Copy ISIN ${isin}`} className="min-h-11 text-left text-sm text-link hover:underline">{copied === isin ? 'Copied' : 'Copy ISIN'} {isin}</button>
                </div>
                <div>
                  <input className={FIELD} aria-label={`Symbol of ${name}`} aria-invalid={isWrong} placeholder="Symbol" autoCapitalize="characters" autoComplete="off" spellCheck={false} value={typed[isin] ?? ''} onChange={(event) => setTyped((given) => ({ ...given, [isin]: event.target.value }))} />
                  {isWrong && <p className="mt-1 text-sm text-warn">Use an NSE symbol or a six-digit BSE number.</p>}
                </div>
              </div>
            );
          })}
        </Panel>
      )}
      {!isLooking && unknown.length > 0 && <p className="text-sm text-mute">Search the web for the ISIN to find the symbol on NSE, or the six-digit number on BSE. Leave one empty to skip it.</p>}
      {error && <Notice tone="warn" role="alert">{error}</Notice>}
      <div className="flex flex-wrap gap-3">
        <MainButton disabled={count === 0 || wrong || isSaving || isLooking} onClick={() => void save()}>{isSaving ? 'Saving…' : count === 0 ? 'Save' : `Save ${count} ${count === 1 ? 'symbol' : 'symbols'}`}</MainButton>
        <PlainButton disabled={isSaving} onClick={onBack}>Not now</PlainButton>
      </div>
    </Step>
  );
}
