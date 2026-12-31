import React, { useState } from 'react';
import { ChevronLeft } from 'lucide-react';
import type { Asset } from '../../store/db';
import { usePortfolio } from '../../store/PortfolioContext';
import { addUp } from '../../lib/figures';
import { markOf } from '../../lib/numberChecks';
import type { NumberCheck } from '../../lib/numberChecks';
import { HoldingDetails, Units } from '../holdings/HoldingPanel';
import { MainButton, messageOf, PlainButton } from '../sources/parts';
import { TickerRepairModal } from '../TickerRepairModal';
import { Amount, CARD, LINK } from '../view/controls';
import { HoldingLogo } from '../view/HoldingLogo';
import { PageTop } from '../view/PageTop';
import type { PageChoices } from '../view/PageTop';
import { useHousehold } from '../view/useHousehold';
import { useNumberChecks } from './useNumberChecks';

interface Props extends PageChoices { onBack: () => void; onEditAsset: (asset: Asset) => void; onOpenUpdate: () => void }

/** The numbers that are probably wrong, each with what settles it. */
export function NumbersPage({ onBack, onEditAsset, onOpenUpdate, ...choices }: Props) {
  const { assets, sayNumberIsRight } = usePortfolio();
  const household = useHousehold(choices.currency, choices.person);
  const { open, right } = useNumberChecks(household);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [repairId, setRepairId] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; undo?: NumberCheck } | null>(null);

  const say = async (check: NumberCheck, isRight: boolean) => {
    setIsBusy(true);
    try {
      await sayNumberIsRight(markOf(check), isRight);
      setNote(isRight ? { text: `${check.holding.asset.name} is off the list until this number changes.`, undo: check } : { text: `${check.holding.asset.name} is on the list again.` });
    } catch (failure) {
      setNote({ text: messageOf(failure) });
    } finally {
      setIsBusy(false);
    }
  };
  const settle = ({ fix, holding: { asset } }: NumberCheck) => {
    if (fix.do === 'edit') onEditAsset(asset);
    else if (fix.do === 'repair') setRepairId(asset.id);
    else setOpenKey(asset.id);
  };
  const describe = ({ holding: { asset, person, platform } }: NumberCheck) => [person, platform, asset.accountType?.trim()].filter(Boolean).join(', ');

  return (
    <div>
      <button type="button" onClick={onBack} className="-ml-1 flex min-h-11 items-center gap-1 text-sm font-medium text-link hover:underline"><ChevronLeft aria-hidden className="h-4 w-4" />Home</button>
      <PageTop title="Numbers to check" household={household} choices={choices} />
      {note && (
        <div role="status" className="mb-4 flex flex-wrap items-center gap-x-4 rounded-control border border-line bg-card px-4 py-1">
          <span className="py-2">{note.text}</span>
          {note.undo && <button type="button" className={LINK} disabled={isBusy} onClick={() => void say(note.undo!, false)}>Undo</button>}
        </div>
      )}
      <p className="mb-4 text-mute">{open.length === 0 ? 'Nothing looks wrong.' : 'These look wrong, but may be right.'}</p>
      {open.length > 0 && (
        <ul className="grid gap-3 lg:grid-cols-[repeat(2,minmax(0,1fr))]">
          {open.map((check) => (
            <li key={check.key} className={`${CARD} flex flex-col p-4`}>
              <div className="flex items-center gap-3">
                <HoldingLogo asset={check.holding.asset} />
                <div className="min-w-0"><h2 className="break-words font-semibold">{check.holding.asset.name}</h2><p className="text-[15px] text-mute">{describe(check)}</p></div>
              </div>
              <p className="mt-3 font-semibold">{check.title}</p>
              <p className="mt-0.5"><Text check={check} /></p>
              <div className="mt-auto flex flex-wrap gap-2.5 pt-4">
                <MainButton aria-label={`${check.fix.label}, ${check.holding.asset.name}`} onClick={() => settle(check)}>{check.fix.label}</MainButton>
                <PlainButton aria-label={`This is right, ${check.holding.asset.name}`} disabled={isBusy} onClick={() => void say(check, true)}>This is right</PlainButton>
              </div>
            </li>
          ))}
        </ul>
      )}
      {right.length > 0 && (
        <section aria-labelledby="said-right" className="mt-7">
          <h2 id="said-right" className="mb-2 text-[17px] font-title">You said these are right</h2>
          <ul className={`${CARD} divide-y divide-line`}>
            {right.map((check) => (
              <li key={check.key} className="flex items-center justify-between gap-4 px-4 py-2">
                <span className="min-w-0"><span className="block break-words">{check.holding.asset.name}</span><span className="block text-[15px] text-mute">{check.title}</span></span>
                <button type="button" className={`${LINK} shrink-0`} aria-label={`Check again, ${check.holding.asset.name}`} disabled={isBusy} onClick={() => void say(check, false)}>Check again</button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <HoldingDetails openKey={openKey} onKey={setOpenKey} household={household} holdings={household.counted} total={addUp(household.counted).assets} currency={choices.currency} onEdit={onEditAsset} onOpenUpdate={onOpenUpdate} />
      <TickerRepairModal asset={assets.find(({ id }) => id === repairId)} open={repairId !== null} onOpenChange={(isOpen) => { if (!isOpen) setRepairId(null); }} />
    </div>
  );
}

function Text({ check }: { check: NumberCheck }) {
  return <>{check.text.map((part, index) => <React.Fragment key={index}>{typeof part === 'string' ? part : 'units' in part ? <Units quantity={part.units} /> : <Amount value={part.amount} currency={part.currency} digits={2} />}</React.Fragment>)}</>;
}
