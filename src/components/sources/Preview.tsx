import React, { useMemo, useState } from 'react';
import { usePortfolio } from '../../store/PortfolioContext';
import type { Asset } from '../../store/db';
import { describePlan, mayBeNewMoney, planUpdate } from '../../lib/holdingsUpdate';
import type { HoldingChange, UpdateAnswers, UpdatePlan } from '../../lib/holdingsUpdate';
import { fetchDayRates } from '../../lib/api';
import { findDayRates, hasDividendChange, withRates } from '../../lib/dividends';
import type { DividendChange } from '../../lib/dividends';
import { describeUpdate } from '../../lib/sources';
import { getPlatform } from '../../lib/platforms';
import type { HoldingsUndo, NewMoney, Person, SourceRecord } from '../../lib/sources';
import type { AccountKind, Statement } from '../../lib/statements/types';
import { cn } from '../../lib/utils';
import { hasDividendGuide, DividendGuide } from '../dividends/DividendGuide';
import { useDividendReview } from '../dividends/useDividendReview';
import { hasTradeChange } from '../../lib/trades';
import type { TradeChange } from '../../lib/trades';
import { useTradeReview } from '../tax/useTradeReview';
import { Answers, CanadianValue, formatMoney, formatQuantity, MainButton, messageOf, Notice, Panel, PlainButton, Step } from './parts';

const KIND_LABELS: Partial<Record<AccountKind, string>> = { NON_REGISTERED: 'Non-registered' };
const kindLabel = (kind: AccountKind) => KIND_LABELS[kind] ?? kind;

const symbolOf = (asset: Asset) => asset.ticker?.replace(/^AMFI:.*/, '').split(':').find((part) => part && !/^(TSE|CVE|NEOE|CNSX|NASDAQ|NYSE|AMEX|NYSEARCA|BATS|NSE|BOM|TO)$/.test(part));
const amount = (asset: Asset | null) => (asset ? asset.quantity * (asset.currentPrice ?? 0) : 0);

function ChangeRow({ change, isDone, children }: { key?: React.Key; change: HoldingChange; isDone?: boolean; children?: React.ReactNode }) {
  const { before, after, kind } = change;
  const asset = (after ?? before)!;
  const symbol = symbolOf(asset);
  const isMoney = kind === 'cash' || kind === 'price';
  const isCost = kind === 'details';
  const show = (item: Asset | null) => (isMoney ? formatMoney(amount(item), asset.currency) : formatQuantity(item?.quantity ?? 0));
  const isRemoval = kind === 'missing' && !children;
  const difference = !isMoney && before && after ? after.quantity - before.quantity : 0;
  return (
    <div className="px-4 py-3">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="font-semibold">{symbol ?? asset.name} <span className="font-normal text-mute">{change.accountLabel}</span></p>
          {symbol && symbol !== asset.name && <p className="text-sm text-mute">{asset.name}</p>}
        </div>
        <div className="max-w-[55%] shrink-0 text-right tabular-nums">
          <p className="font-semibold">{isCost ? null : kind === 'added' ? show(after) : isRemoval ? (isDone ? 'Removed' : 'Will be removed') : kind === 'missing' ? show(before) : <>{show(before)} <span aria-hidden>→</span><span className="sr-only">to</span> {show(after)}</>}</p>
          {isRemoval && <p className="text-sm text-mute">{isDone ? 'Was' : 'Now'} {show(before)}</p>}
          {difference !== 0 && <p className="text-sm text-mute">{difference > 0 ? '+' : '−'}{formatQuantity(Math.abs(difference))}</p>}
          {kind === 'added' && !isMoney && amount(after) > 0 && <p className="text-sm text-mute">{formatMoney(amount(after), asset.currency)}</p>}
          {change.detail && <p className={cn(isCost ? 'font-semibold' : 'text-sm text-mute')}>{change.detail}</p>}
          {(isMoney || kind === 'added') && <CanadianValue value={amount(after ?? before)} currency={asset.currency} />}
        </div>
      </div>
      {children}
    </div>
  );
}

/** The changes themselves, the question about new money, and Apply. Every method ends here. */
export function ReviewChanges({ changes, choices, onChoose, dividends, trades, isWaiting, source, otherSources, isSorting, notes = [], warning, children, onSaved, onCancel }: {
  changes: HoldingChange[];
  choices: Record<string, boolean>;
  onChoose: (id: string, remove: boolean) => void;
  dividends?: DividendChange;
  trades?: TradeChange;
  /** Something is still being looked up. */
  isWaiting?: boolean;
  source: SourceRecord;
  /** The other people in the same statement. */
  otherSources?: SourceRecord[];
  /** Nobody's holdings were compared, so no date moves. */
  isSorting?: boolean;
  notes?: string[];
  /** Something that speaks against saving. Apply then waits for a separate yes. */
  warning?: { title: string; reasons: string[]; accept: string };
  children?: React.ReactNode;
  onSaved: (undo: HoldingsUndo, applied: HoldingChange[]) => void;
  onCancel: () => void;
}) {
  const { applyHoldingsUpdate, dividends: savedDividends = [] } = usePortfolio();
  const [newMoney, setNewMoney] = useState<NewMoney>();
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');
  const [isAccepted, setIsAccepted] = useState(false);

  const isChosen = (change: HoldingChange) => choices[change.id] ?? change.selected === true;
  const chosen = changes.filter(isChosen);
  const count = chosen.filter((change) => change.kind !== 'matched').length + (dividends?.add?.length ?? 0) + (dividends?.replace?.length ?? 0) + (trades?.add?.length ?? 0) + (trades?.replace?.length ?? 0);
  const hasNothing = count === 0 && !hasDividendChange(dividends) && !hasTradeChange(trades);
  const changed = changes.filter((change) => ['quantity', 'cash', 'price', 'details'].includes(change.kind));
  const added = changes.filter((change) => change.kind === 'added');
  const missing = changes.filter((change) => change.kind === 'missing');
  const undecided = missing.filter((change) => choices[change.id] === undefined && change.selected === null).length;
  const asksMoney = mayBeNewMoney(chosen);

  const apply = async () => {
    setIsSaving(true);
    setError('');
    try {
      // Without the rate of its day a payment is saved all the same, and the page says that the rate is missing.
      const rates = dividends?.add?.length ? await findDayRates(dividends.add, savedDividends, fetchDayRates).catch(() => null) : null;
      const paid = dividends && rates ? { ...dividends, add: withRates(dividends.add!, rates) } : dividends;
      onSaved(await applyHoldingsUpdate({ changes: chosen, ...(hasDividendChange(paid) ? { dividends: paid } : {}), ...(hasTradeChange(trades) ? { trades } : {}), source, ...(otherSources?.length ? { otherSources } : {}), ...(isSorting ? { isSorting } : {}), ...(asksMoney ? { newMoney: newMoney ?? 'unsure' } : {}) }), chosen);
    } catch (failure) {
      setError(messageOf(failure));
      setIsSaving(false);
    }
  };

  return (
    <>
      <p className="text-lg font-semibold">{describeUpdate(changes, dividends, trades)}</p>
      {changed.length > 0 && <Panel title="Changed">{changed.map((change) => <ChangeRow key={change.id} change={change} />)}</Panel>}
      {added.length > 0 && <Panel title="New">{added.map((change) => <ChangeRow key={change.id} change={change} />)}</Panel>}
      {missing.length > 0 && (
        <Panel title="No longer there">
          {missing.map((change) => (
            <ChangeRow key={change.id} change={change}>
              {change.selected === null && (
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm text-mute">Not in this update. Remove it from Nexus?</span>
                  <Answers
                    label={`Remove or keep ${change.name}`} value={choices[change.id] === undefined ? undefined : choices[change.id] ? 'remove' : 'keep'}
                    options={[{ value: 'remove', label: 'Remove' }, { value: 'keep', label: 'Keep' }]} onChange={(answer) => onChoose(change.id, answer === 'remove')}
                  />
                </div>
              )}
            </ChangeRow>
          ))}
        </Panel>
      )}
      {children}
      {asksMoney && (
        <section>
          <h3 className="font-semibold">Did new money go in?</h3>
          <p className="mb-2 text-sm text-mute">This keeps deposits apart from growth. It changes nothing else.</p>
          <Answers label="Did new money go in?" value={newMoney} onChange={setNewMoney} options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No, from money already there' }, { value: 'unsure', label: 'Not sure' }]} />
        </section>
      )}
      {notes.length > 0 && <Notice tone="warn"><ul className="space-y-1">{notes.map((note) => <li key={note}>{note}</li>)}</ul></Notice>}
      {warning && (
        <Notice tone="warn">
          <p className="font-semibold">{warning.title}</p>
          <ul className="mt-1 space-y-1">{warning.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
          <label className="mt-2 flex min-h-11 items-center gap-3 font-semibold">
            <input type="checkbox" className="h-5 w-5 shrink-0 accent-action" checked={isAccepted} onChange={(event) => setIsAccepted(event.target.checked)} />{warning.accept}
          </label>
        </Notice>
      )}
      {error && <Notice tone="warn" role="alert">{error}</Notice>}
      <div className="flex flex-wrap items-center gap-3">
        <MainButton onClick={() => void apply()} disabled={isSaving || isWaiting || (isSorting && hasNothing) || (warning !== undefined && !isAccepted)}>
          {isSaving ? 'Saving…' : isSorting && hasNothing ? 'Nothing to save' : isSorting && count === 0 ? 'Save' : count === 0 ? 'Mark as up to date' : `Apply ${count} ${count === 1 ? 'change' : 'changes'}`}
        </MainButton>
        <PlainButton onClick={onCancel} disabled={isSaving}>Cancel</PlainButton>
        <span className="text-sm text-mute">{undecided > 0 ? `${undecided} unanswered ${undecided === 1 ? 'holding stays' : 'holdings stay'}.` : count > 0 ? 'You can undo this for up to 30 days.' : ''}</span>
      </div>
    </>
  );
}

/** Compares a file or report with this person's saved holdings, and asks only what Nexus cannot tell. */
export function StatementPreview({ statement: given, person, platformName, source, back, onBack, onSaved, onCancel }: {
  statement: Statement;
  person: Person;
  platformName: string;
  source: SourceRecord;
  back: string;
  onBack: () => void;
  onSaved: (undo: HoldingsUndo, applied: HoldingChange[]) => void;
  onCancel: () => void;
}) {
  const { assets, savedAssets, sources = [] } = usePortfolio();
  const [answers, setAnswers] = useState<UpdateAnswers>({});
  const [accountKinds, setAccountKinds] = useState<Record<string, AccountKind>>({});
  const [useAccounts, setUseAccounts] = useState<Record<string, boolean>>({});
  const [choices, setChoices] = useState<Record<string, boolean>>({});
  const [usesOld, setUsesOld] = useState(false);
  // A file of an earlier year brings its trades and dividends. It must not turn the holdings back.
  const asOfNow = sources.find((record) => record.platformId === source.platformId && person.aliases.includes(record.owner))?.asOf;
  // After the holdings of this place were deleted, there is nothing to turn back.
  const hasSome = savedAssets.some((asset) => person.aliases.includes(asset.owner.trim()) && getPlatform(asset.holdingPlatform ?? '').id === source.platformId);
  const isOld = Boolean(hasSome && given.asOf && asOfNow && given.asOf < asOfNow && (given.trades || given.dividends));
  const statement = useMemo((): Statement => (isOld && !usesOld ? { ...given, hasNoHoldings: true } : given), [given, isOld, usesOld]);

  const plan = useMemo((): UpdatePlan => (statement.hasNoHoldings ? { platform: statement.platform, asOf: null, changes: [], questions: [], unknownAccounts: [], doubleAccounts: [], unchanged: 0, notes: statement.warnings } : planUpdate({
    // Prices only this device knows must not be saved, so the saved rows are compared. Live connections only warn.
    assets: [...savedAssets, ...assets.filter((asset) => asset.sourceManaged)],
    statement,
    owner: person,
    answers,
    accountKinds,
    useAccounts,
    isHere: (asset) => getPlatform(asset.holdingPlatform ?? '').id === source.platformId,
  })), [savedAssets, assets, statement, person, answers, accountKinds, useAccounts, source.platformId]);

  const hasAnswers = [answers, accountKinds, useAccounts].some((given) => Object.keys(given).length > 0);
  const day = statement.asOf ? `As of ${new Date(statement.asOf).toLocaleDateString('en-CA', { day: 'numeric', month: 'long', year: 'numeric' })}. ` : '';
  const added = useMemo(() => plan.changes.flatMap(({ kind, after }) => (kind === 'added' && after ? [after] : [])), [plan.changes]);
  const paid = useDividendReview({ statement, person, source, added });
  const chosen = useMemo(() => plan.changes.filter((change) => choices[change.id] ?? change.selected === true), [plan.changes, choices]);
  const traded = useTradeReview({ statement, person, source, accountKinds, changes: chosen });
  const open = plan.questions.length + plan.unknownAccounts.length + plan.doubleAccounts.length;

  return (
    <Step back={back} onBack={onBack} title={`${platformName}, ${person.name}`} detail={isOld && !usesOld ? `${day}That is older than what Nexus has, so your holdings stay as they are. Nexus reads the dividends, purchases and sales in it.` : statement.hasNoHoldings ? 'A list of activity. Nexus reads the dividends, purchases and sales in it, and your holdings stay as they are.' : `${day}${statement.accounts.map((account) => account.label).join(', ')}.`}>
      {open > 0 && (
        <Panel title="Nexus needs to know">
          {plan.doubleAccounts.map((account) => (
            <div key={account.key} className="space-y-2 px-4 py-3">
              <p>{account.count} {account.count === 1 ? 'holding' : 'holdings'} in {account.label} already {account.count === 1 ? 'comes' : 'come'} from {account.connectedTo}. Adding {account.count === 1 ? 'it' : 'them'} again would count {account.count === 1 ? 'it' : 'them'} twice.</p>
              <Answers label={`Source for ${account.label}`} value={undefined} onChange={(answer: 'skip' | 'use') => setUseAccounts((given) => ({ ...given, [account.key]: answer === 'use' }))}
                options={[{ value: 'skip', label: `Keep ${account.connectedTo}` }, { value: 'use', label: 'It is a different account, add it' }]} />
            </div>
          ))}
          {plan.unknownAccounts.map((account) => (
            <div key={account.key} className="space-y-2 px-4 py-3">
              <p>Which account is <strong>{account.label}</strong>?</p>
              <Answers label={`Account type of ${account.label}`} value={undefined} options={account.options.map((kind) => ({ value: kind, label: kindLabel(kind) }))} onChange={(kind) => setAccountKinds((given) => ({ ...given, [account.key]: kind }))} />
            </div>
          ))}
          {plan.questions.map((question) => (
            <div key={question.id} className="space-y-2 px-4 py-3">
              {question.reason === 'single_amount' ? (
                <p><strong>{question.candidates[0]?.name}</strong> is saved as one amount, but the platform reports {formatQuantity(question.holding.quantity)} units. Nexus leaves it as it is; edit it in Holdings.</p>
              ) : (
                <>
                  <p>Is <strong>{question.holding.name}</strong> ({formatQuantity(question.holding.quantity)}, {question.accountLabel}) one of these?</p>
                  <Answers label={`Match for ${question.holding.name}`} value={undefined} onChange={(id) => setAnswers((given) => ({ ...given, [question.id]: id }))}
                    options={[...question.candidates.map((asset) => ({ value: asset.id, label: `${asset.name} (${formatQuantity(asset.quantity)}, ${asset.assetClass})` })), { value: 'new', label: 'No, it is new' }]} />
                </>
              )}
            </div>
          ))}
        </Panel>
      )}
      {hasAnswers && <button type="button" className="min-h-11 text-sm font-medium underline" onClick={() => { setAnswers({}); setAccountKinds({}); setUseAccounts({}); }}>Change my answers</button>}
      <ReviewChanges
        dividends={paid.change} trades={traded.change} isWaiting={traded.isWaiting} isSorting={statement.hasNoHoldings}
        changes={plan.changes} choices={choices} onChoose={(id, remove) => setChoices((given) => ({ ...given, [id]: remove }))}
        source={{ ...source, ...(statement.asOf ? { asOf: statement.asOf } : {}) }} notes={plan.notes} onSaved={onSaved} onCancel={onCancel}
      >
        {paid.view}
        {traded.view}
        {isOld && !usesOld && <PlainButton onClick={() => setUsesOld(true)}>Compare the holdings with this older file too</PlainButton>}
        {(!statement.dividends || !statement.trades) && hasDividendGuide(source.platformId) && <div><p className="text-mute">This file has no {[!statement.dividends && 'dividends', !statement.trades && 'purchases or sales'].filter(Boolean).join(', ').replace(', ', ' and no ')} in it.</p><DividendGuide platformId={source.platformId} method={source.method} /></div>}
      </ReviewChanges>
    </Step>
  );
}

/** What was saved, with Undo in the same place. */
export function Saved({ undo, applied, title, onDone, children }: { undo: HoldingsUndo; applied: HoldingChange[]; title: string; onDone: () => void; children?: React.ReactNode }) {
  const { undoHoldingsUpdate } = usePortfolio();
  const [state, setState] = useState<'saved' | 'undoing' | 'undone'>('saved');
  const [kept, setKept] = useState(0);
  const [error, setError] = useState('');
  const visible = applied.filter((change) => change.kind !== 'matched');
  const paid = { add: undo.addedDividends?.length ?? 0, other: undo.replacedDividends?.length ?? 0 };
  const hasPaid = paid.add + paid.other > 0;
  const tradeCount = undo.addedTrades?.length ?? 0;
  const tradeText = tradeCount > 0 ? `${tradeCount} ${tradeCount === 1 ? 'trade' : 'trades'} added for the average cost for tax` : undo.replacedTrades ? 'The average cost for tax is updated' : '';
  const dividendText = paid.add > 0 ? `${paid.add} ${paid.add === 1 ? 'payment' : 'payments'} added to your dividends` : paid.other > 0 ? 'Your dividends are updated' : '';
  const parts = [(visible.length > 0 || (!hasPaid && !tradeText)) && 'holdings', hasPaid && 'dividends', tradeText && 'purchases and sales'].filter(Boolean);
  const back = `Your ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0]}`;

  const takeBack = async () => {
    setState('undoing');
    setError('');
    try {
      setKept(await undoHoldingsUpdate(undo));
      setState('undone');
    } catch (failure) {
      setError(messageOf(failure));
      setState('saved');
    }
  };

  return (
    <Step back="Update" onBack={onDone} title={state === 'undone' ? 'Undone' : 'Saved'} detail={title}>
      <p role="status" className="text-lg font-semibold">
        {state === 'undone'
          ? kept > 0 ? `${back} are back as they were, except ${kept} you edited since.` : `${back} are back as they were.`
          : [visible.length > 0 && describePlan(visible), dividendText, tradeText].filter(Boolean).join('. ') || 'Nothing had changed. Marked as up to date.'}
      </p>
      {state !== 'undone' && visible.length > 0 && <Panel>{visible.map((change) => <ChangeRow key={change.id} change={change} isDone />)}</Panel>}
      {state === 'saved' && children}
      {error && <Notice tone="warn" role="alert">{error}</Notice>}
      <div className="flex flex-wrap gap-3">
        <MainButton onClick={onDone}>Done</MainButton>
        {state !== 'undone' && <PlainButton onClick={() => void takeBack()} disabled={state === 'undoing'}>{state === 'undoing' ? 'Undoing…' : 'Undo'}</PlainButton>}
      </div>
    </Step>
  );
}
