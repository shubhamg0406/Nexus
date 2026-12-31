import React, { useState } from 'react';
import { nameAccount, nameDate } from '../../lib/averageCost';
import type { Fix, Gain, Input, Pool, Suggestion } from '../../lib/averageCost';
import { getPlatform } from '../../lib/platforms';
import type { HoldingsUndo } from '../../lib/sources';
import type { AccountKind } from '../../lib/statements/types';
import { readNumber } from '../../lib/statements/types';
import { settle } from '../../lib/tradePlan';
import type { TaxPool, Trade, TradeAnswer, TradeChange } from '../../lib/trades';
import { Answers, Field, FIELD, formatMoney, formatQuantity, MainButton, Notice, PlainButton, Step } from '../sources/parts';
import { Amount } from '../view/controls';
import { RULES } from './rules';
import { ReviewTax, Words } from './TaxChanges';
import { ACCOUNT_CHOICES, nameTrade } from './useTradeReview';

export type OnSaved = (undo: HoldingsUndo, text: string) => void;
/** What is being settled. Each ends in the same review, with what it does to every year. */
export type Task =
  | { do: 'opening' | 'capital'; pool: Pool } | { do: 'join'; suggestion: Suggestion } | { do: 'remove'; trade: Trade }
  | { do: 'answer'; trade: Trade; gain?: Gain } | Extract<Fix, { do: 'day' | 'check' | 'rate' | 'account' | 'nothing-then' }>;

interface Draft { change: TradeChange; owner: string; title: string; detail?: string; done: string }
interface FormProps { onBack: () => void; onDraft: (draft: Draft) => void; input: Input }

const BACK = 'Average cost for tax';

/** What is saved about this security, under whichever name of the person. */
const settingsOf = (input: Input, pool: Pool): TaxPool => input.pools.find((one) => one.security === pool.security && input.personOf(one.owner) === pool.person) ?? { owner: pool.owner, security: pool.security };

const withoutOpening = ({ opening: _gone, ...rest }: TaxPool): TaxPool => rest;

export function FixForm({ task, input, onBack, onSaved }: { task: Task; input: Input; onBack: () => void; onSaved: OnSaved }) {
  const [draft, setDraft] = useState<Draft | null>(() => draftOf(task, input));
  const props = { input, onBack, onDraft: setDraft };
  // These ask nothing first.
  const isDirect = task.do === 'join' || task.do === 'remove' || task.do === 'check' || task.do === 'nothing-then';
  return (
    <>
      {draft && <ReviewTax title={draft.title} detail={draft.detail} change={draft.change} owner={draft.owner} onBack={() => (isDirect ? onBack() : setDraft(null))} onSaved={(undo) => onSaved(undo, draft.done)} />}
      {/* Kept, so that going back finds what was typed. */}
      <div hidden={Boolean(draft)}>
        {task.do === 'opening' && <OpeningForm {...props} pool={task.pool} />}
        {task.do === 'capital' && <CapitalForm {...props} pool={task.pool} />}
        {task.do === 'answer' && (task.gain && task.gain.trade.kind === 'sell' ? <LossForm {...props} gain={task.gain} /> : <MoveForm {...props} trade={task.trade} gain={task.gain} />)}
        {task.do === 'day' && <DayForm {...props} trade={task.trade} />}
        {task.do === 'rate' && <RateForm {...props} trade={task.trade} />}
        {task.do === 'account' && <AccountForm {...props} trade={task.trade} />}
      </div>
    </>
  );
}

function draftOf(task: Task, input: Input): Draft | null {
  if (task.do === 'join') {
    const { from, to, owner, name } = task.suggestion;
    const known = input.pools.find((pool) => pool.security === from && input.personOf(pool.owner) === task.suggestion.person);
    return { change: { pools: [{ ...(known ?? { owner, security: from }), joinedTo: to }] }, owner, title: 'Count them as one', detail: `${from} and ${to} become one security with one average, ${name}.`, done: `${from} counts as ${to} now.` };
  }
  if (task.do === 'remove') return { change: { remove: [task.trade.id] }, owner: task.trade.owner, title: 'Remove it', detail: `${task.trade.name}, ${nameDate(task.trade.day)}.${task.trade.id.startsWith('hand:') ? '' : ' It comes back if you load its file again.'}`, done: `${task.trade.name}, ${nameDate(task.trade.day)}, is removed.` };
  if (task.do === 'check') return { change: { replace: [{ ...task.trade, isChecked: true }] }, owner: task.trade.owner, title: 'Mark as checked', detail: `${task.trade.name}, sale of ${nameDate(task.trade.day)}. The numbers stay as they are.`, done: 'Marked as checked.' };
  if (task.do === 'nothing-then') {
    const [{ from, to, owner, platformId }] = task.periods;
    return { change: { periods: task.periods }, owner, title: 'No trades then', detail: `Nothing was bought or sold in this account at ${getPlatform(platformId).name} from ${nameDate(from)} to ${nameDate(to)}. If something was, load the file of those days instead.`, done: 'Those days are settled.' };
  }
  return null;
}

/** The error and the button every form ends with. */
function Form({ title, detail, onBack, onCheck, action = 'Continue', extra, children }: { title: string; detail?: React.ReactNode; onBack: () => void; /** Says what is wrong, or goes on. */ onCheck: () => string | void; action?: string; extra?: React.ReactNode; children: React.ReactNode }) {
  const [error, setError] = useState('');
  return (
    <Step back={BACK} onBack={onBack} title={title} detail={detail}>
      <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); setError(onCheck() || ''); }}>
        {children}
        {error && <Notice tone="warn" role="alert">{error}</Notice>}
        <div className="flex flex-wrap gap-3"><MainButton type="submit">{action}</MainButton>{extra}</div>
      </form>
    </Step>
  );
}

function OpeningForm({ pool, input, onBack, onDraft }: FormProps & { pool: Pool }) {
  const saved = settingsOf(input, pool);
  const [day, setDay] = useState(saved.opening?.day ?? '');
  const [units, setUnits] = useState(saved.opening ? String(saved.opening.units) : '');
  const [cost, setCost] = useState(saved.opening ? String(saved.opening.cost) : '');
  const owned = input.assets.filter(({ id }) => pool.assetIds.includes(id));
  const paid = owned.reduce((sum, { costBasis }) => sum + costBasis, 0);
  const check = () => {
    const [size, sum] = [readNumber(units), readNumber(cost)];
    if (!day || day > input.today) return 'Choose the day. It cannot be in the future.';
    if (size === null || size < 0) return 'Check the number of units.';
    if (sum === null || sum < 0) return 'Check the cost.';
    onDraft({ change: { pools: [{ ...saved, opening: { day, units: size, cost: sum } }] }, owner: saved.owner, title: 'Opening balance', detail: `At the end of ${nameDate(day)}: ${formatQuantity(size)} units of ${pool.name} that cost ${formatMoney(sum, 'CAD')}.`, done: `The opening balance of ${pool.name} is saved.` });
  };
  return (
    <Form
      title="Opening balance" detail={`${pool.name}, ${pool.person}. For purchases that no file lists. Everything up to that day is part of it, and older trades are not counted.`} onBack={onBack} onCheck={check}
      extra={saved.opening && <PlainButton onClick={() => onDraft({ change: { pools: [withoutOpening(saved)] }, owner: saved.owner, title: 'Remove the opening balance', detail: `${pool.name}, ${pool.person}.`, done: `The opening balance of ${pool.name} is removed.` })}>Remove it</PlainButton>}
    >
      <Field label="Day" hint="At the end of this day, for example the day before your first file begins."><input type="date" className={FIELD} max={input.today} value={day} onChange={(event) => setDay(event.target.value)} /></Field>
      <Field label="Units held then, in all non-registered accounts"><input inputMode="decimal" className={FIELD} value={units} onChange={(event) => setUnits(event.target.value)} /></Field>
      <Field label="What they cost in total, in Canadian dollars" hint="With fees, each purchase at the exchange rate of its day, less any return of capital."><input inputMode="decimal" className={FIELD} value={cost} onChange={(event) => setCost(event.target.value)} /></Field>
      {paid > 0 && <Notice>For comparison: Nexus has <Amount value={paid} currency={owned[0].currency} digits={2} /> for the <Words>{`${formatQuantity(pool.held)} units`}</Words> you hold now. That is the cost behind your gain on Home. It can differ from the cost for tax.</Notice>}
    </Form>
  );
}

function CapitalForm({ pool, input, onBack, onDraft }: FormProps & { pool: Pool }) {
  const saved = settingsOf(input, pool);
  const years = [...new Set(pool.reasons.flatMap(({ fix }) => (fix.do === 'capital' ? [fix.year] : [])))];
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [none, setNone] = useState<Record<string, boolean>>({});
  const [days, setDays] = useState<Record<string, string>>({});
  const lastDay = (year: string) => (`${year}-12-31` < input.today ? `${year}-12-31` : input.today);
  const save = (chosen: Record<string, boolean>) => {
    const add: Trade[] = [];
    for (const year of years) {
      if (chosen[year] || !amounts[year]?.trim()) continue;
      const amount = readNumber(amounts[year]);
      const day = days[year] || lastDay(year);
      if (amount === null || amount <= 0) return `Check the amount for ${year}, or choose “None”.`;
      if (!day.startsWith(year)) return `The day must be in ${year}.`;
      add.push({ id: `hand:${crypto.randomUUID().slice(0, 13)}`, security: pool.security, name: pool.name, owner: pool.owner, account: 'NON_REGISTERED', kind: 'capital', day, currency: 'CAD', amount });
    }
    const without = years.filter((year) => chosen[year]);
    if (add.length + without.length === 0) return 'Enter an amount, or choose “None” for at least one year.';
    onDraft({
      change: { add, pools: without.length ? [{ ...saved, noCapital: [...new Set([...(saved.noCapital ?? []), ...without])].sort() }] : [] }, owner: pool.owner, title: 'Return of capital',
      detail: `${pool.name}, ${pool.person}. ${[...add.map(({ day, amount }) => `${day.slice(0, 4)}: ${formatMoney(amount!, 'CAD')}`), ...without.map((year) => `${year}: none`)].sort().join(', ')}.`, done: `The return of capital of ${pool.name} is saved.`,
    });
  };
  return (
    <Form title="Return of capital" detail={`${pool.name}, ${pool.person}. It is in box 42 of the T3 slip and lowers the cost. A year you leave empty stays open.`} onBack={onBack} onCheck={() => save(none)} extra={years.length > 1 && <PlainButton onClick={() => void save(Object.fromEntries(years.map((year) => [year, true])))}>None in all {years.length} years</PlainButton>}>
      {years.map((year) => {
        const wasSold = pool.steps.some(({ day, units = 0 }) => units < 0 && day.startsWith(year));
        return (
          <div key={year} className="space-y-2">
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-4">
              <Field label={`Box 42 for ${year}, in Canadian dollars`}><input inputMode="decimal" className={FIELD} disabled={none[year]} value={none[year] ? '' : amounts[year] ?? ''} onChange={(event) => setAmounts({ ...amounts, [year]: event.target.value })} /></Field>
              <label className="flex min-h-11 items-center gap-2"><input type="checkbox" aria-label={`None in ${year}`} className="h-5 w-5 accent-action" checked={none[year] ?? false} onChange={(event) => setNone({ ...none, [year]: event.target.checked })} />None</label>
            </div>
            {/* A sale during the year uses the cost of that day. */}
            {wasSold && !none[year] && amounts[year] && <Field label={`Counts from, in ${year}`} hint="You sold units that year. A sale before this day does not use the lower cost."><input type="date" className={FIELD} min={`${year}-01-01`} max={lastDay(year)} value={days[year] ?? lastDay(year)} onChange={(event) => setDays({ ...days, [year]: event.target.value })} /></Field>}
          </div>
        );
      })}
    </Form>
  );
}

/** A loss with a purchase elsewhere in the 30 days. The pages of the tax agency leave it open, so nothing is suggested. */
function LossForm({ gain, onBack, onDraft }: FormProps & { gain: Gain }) {
  const { trade } = gain;
  const before = trade.answer;
  const [is, setIs] = useState<'allowed' | 'denied' | 'part' | undefined>(before?.is === 'allowed' || before?.is === 'denied' || before?.is === 'part' ? before.is : undefined);
  const [amount, setAmount] = useState(before?.is === 'part' ? String(before.amount) : '');
  const [note, setNote] = useState(before?.is === 'part' ? before.note : '');
  const reason = gain.reasons.find(({ fix }) => fix.do === 'answer');
  const check = () => {
    const part = readNumber(amount);
    if (!is) return 'Choose an answer.';
    if (is === 'part' && (part === null || part < 0 || Math.round(part * 100) > Math.abs(gain.money!.before))) return 'Check the amount. It cannot be more than the loss.';
    if (is === 'part' && !note.trim()) return 'Write where the amount comes from.';
    const seen = gain.elsewhere ? { seen: gain.elsewhere } : {};
    const answer: TradeAnswer = is === 'part' ? { is, amount: part!, note: note.trim(), ...seen } : { is, ...seen };
    onDraft({ change: { replace: [{ ...trade, answer }] }, owner: trade.owner, title: 'Your answer', detail: `${gain.name}, sale of ${nameDate(gain.day)}: ${is === 'allowed' ? 'the loss counts' : is === 'denied' ? 'the loss does not count' : `${formatMoney(part!, 'CAD')} of the loss does not count`}.`, done: 'Your answer is saved. You can change it any time.' });
  };
  return (
    <Form title="Does this loss count?" detail={`${gain.name}, ${gain.person}, sale of ${nameDate(gain.day)}`} onBack={onBack} onCheck={check}>
      {reason && <p><Words>{reason.text}</Words></p>}
      <p className="text-mute">The tax agency describes this rule for you, your spouse or partner, and companies and trusts you control. Nexus found no page that settles purchases in a registered account. <a className="font-medium text-link underline" href={RULES.losses} target="_blank" rel="noreferrer">Read the rule on canada.ca</a>, or ask whoever does your taxes.</p>
      <Answers<'allowed' | 'denied' | 'part'> label="Does this loss count?" value={is} onChange={setIs} options={[{ value: 'allowed', label: 'It counts' }, { value: 'denied', label: 'It does not count' }, { value: 'part', label: 'A part does not count' }]} />
      {is === 'part' && (
        <>
          <Field label="The part that does not count, in Canadian dollars"><input inputMode="decimal" className={FIELD} value={amount} onChange={(event) => setAmount(event.target.value)} /></Field>
          <Field label="Note" hint="For example who worked it out."><input className={FIELD} value={note} onChange={(event) => setNote(event.target.value)} /></Field>
        </>
      )}
      <p className="text-sm text-mute">A loss that does not count is usually added to the cost of whoever bought. If that was in another non-registered account, enter it there as “Other change of the cost”.</p>
    </Form>
  );
}

type Moved = 'nothing' | 'tfsa' | 'fhsa' | 'split';
function MoveForm({ trade, gain, onBack, onDraft }: FormProps & { trade: Trade; gain?: Gain }) {
  const before = trade.answer;
  const [is, setIs] = useState<Moved | undefined>(before && ['nothing', 'tfsa', 'fhsa', 'split'].includes(before.is) ? before.is as Moved : undefined);
  const [amount, setAmount] = useState(before && 'amount' in before ? String(before.amount) : '');
  const [ratio, setRatio] = useState(before?.is === 'split' ? String(before.ratio) : '');
  const [counts, setCounts] = useState<'yes' | 'no' | undefined>(before?.is === 'fhsa' && before.isDenied !== undefined ? (before.isDenied ? 'no' : 'yes') : undefined);
  const isOut = trade.kind === 'move' && (trade.units ?? 0) < 0;
  const isLoss = Boolean(gain?.money && gain.money.before < 0);
  const options: Array<{ value: Moved; label: string }> = [
    { value: 'nothing', label: trade.kind === 'move' ? 'To or from another non-registered account of the same person' : 'It changes nothing, or I enter it by hand' },
    ...(isOut ? [{ value: 'tfsa' as const, label: 'Into a TFSA' }, { value: 'fhsa' as const, label: 'Into an FHSA' }] : []), ...(trade.kind === 'event' ? [{ value: 'split' as const, label: 'A split or consolidation' }] : []),
  ];
  const check = () => {
    const [value, times] = [readNumber(amount), readNumber(ratio)];
    if (!is) return 'Choose an answer.';
    if ((is === 'tfsa' || is === 'fhsa') && !(value && value > 0)) return 'Check the value.';
    if (is === 'split' && !(times && times > 0)) return 'Enter how many new units there are for each old one.';
    const answer: TradeAnswer = is === 'tfsa' ? { is, amount: value! } : is === 'fhsa' ? { is, amount: value!, ...(isLoss && counts ? { isDenied: counts === 'no' } : {}) } : is === 'split' ? { is, ratio: times! } : { is };
    onDraft({ change: { replace: [{ ...trade, answer }] }, owner: trade.owner, title: 'Your answer', detail: `${trade.name}, ${nameDate(trade.day)}: ${is === 'split' ? `${formatQuantity(times!)} new units for each old one` : is === 'nothing' ? 'nothing changes' : `into ${is === 'tfsa' ? 'a TFSA' : 'an FHSA'}, worth ${formatMoney(value!, 'CAD')}`}.`, done: 'Your answer is saved. You can change it any time.' });
  };
  return (
    <Form title={trade.kind === 'move' ? `Where did they ${isOut ? 'go' : 'come from'}?` : 'What was it?'} detail={<Words>{`${trade.name}, ${nameDate(trade.day)}${trade.units ? `, ${formatQuantity(Math.abs(trade.units))} units` : ''}${trade.note ? `. The file says: ${trade.note}` : ''}`}</Words>} onBack={onBack} onCheck={check}>
      <Answers<Moved> label="What happened" value={is} options={options} onChange={setIs} />
      {(is === 'tfsa' || is === 'fhsa') && <Field label="What they were worth that day, in Canadian dollars" hint={`Units that go into ${is === 'tfsa' ? 'a TFSA' : 'an FHSA'} count as sold at this value.${is === 'tfsa' ? ' A loss does not count.' : ''}`}><input inputMode="decimal" className={FIELD} value={amount} onChange={(event) => setAmount(event.target.value)} /></Field>}
      {is === 'fhsa' && isLoss && <section className="space-y-2"><p>Does the loss count? Nexus found no page of the tax agency that says so.</p><Answers<'yes' | 'no'> label="Does the loss count?" value={counts} options={[{ value: 'yes', label: 'It counts' }, { value: 'no', label: 'It does not count' }]} onChange={setCounts} /></section>}
      {is === 'split' && <Field label="New units for each old one" hint="2 for a 2-for-1 split, 0.1 for a 1-for-10 consolidation."><input inputMode="decimal" className={FIELD} value={ratio} onChange={(event) => setRatio(event.target.value)} /></Field>}
      {trade.kind === 'move' && <p className="text-sm text-mute">{isOut ? 'Did they go to an RRSP, to somebody else, or anywhere else? Then choose the first answer, remove this line, and enter what your slip says as a sale by hand.' : 'Did they come from a registered account or from somebody else? Nexus found no page that says what they cost then. Remove this line and enter a purchase by hand, with the cost your slip or adviser gives you.'}</p>}
    </Form>
  );
}

function DayForm({ trade, input, onBack, onDraft }: FormProps & { trade: Trade }) {
  const [day, setDay] = useState('');
  const check = () => {
    if (!day || day < trade.day) return 'Choose the settlement date. It cannot be before the trade date.';
    if (day > input.today) return 'It cannot be in the future.';
    onDraft({ change: { replace: [settle(trade, { day, tradeDay: day === trade.day ? undefined : trade.day })] }, owner: trade.owner, title: 'Settlement date', detail: `${trade.name}, traded ${nameDate(trade.day)}, settled ${nameDate(day)}.`, done: 'The settlement date is saved.' });
  };
  return (
    <Form title="When did it settle?" detail={`${trade.name}, traded ${nameDate(trade.day)}. Your statement or T5008 slip has the date.`} onBack={onBack} onCheck={check}>
      <Field label="Settlement date"><input type="date" className={FIELD} min={trade.day} max={input.today} value={day} onChange={(event) => setDay(event.target.value)} /></Field>
    </Form>
  );
}

function RateForm({ trade, onBack, onDraft }: FormProps & { trade: Trade }) {
  const [rate, setRate] = useState(trade.rate ? String(trade.rate) : '');
  const check = () => {
    const value = readNumber(rate);
    if (!value || value <= 0 || value > 10) return `Check the rate. It is what one ${trade.currency} was worth in Canadian dollars.`;
    const { rateDay: _day, ...rest } = trade;
    onDraft({ change: { replace: [{ ...rest, rate: value, isRateTyped: true }] }, owner: trade.owner, title: 'Exchange rate', detail: `${trade.name}, ${nameDate(trade.day)}: 1 ${trade.currency} was ${value} CAD.`, done: 'The exchange rate is saved.' });
  };
  return (
    <Form title="Exchange rate" detail={`${trade.name}, ${nameDate(trade.day)}. The Bank of Canada’s daily rates in Nexus start in 2017, so an older one is typed.`} onBack={onBack} onCheck={check}>
      <Field label={`Canadian dollars for 1 ${trade.currency}`}><input inputMode="decimal" className={FIELD} value={rate} onChange={(event) => setRate(event.target.value)} /></Field>
    </Form>
  );
}

function AccountForm({ trade, input, onBack, onDraft }: FormProps & { trade: Trade }) {
  const [kind, setKind] = useState<AccountKind>();
  const [platformId, account] = trade.id.split(':');
  const isTyped = platformId === 'hand';
  const same = isTyped ? [trade] : input.trades.filter((other) => !other.account && other.id.startsWith(`${platformId}:${account}:`));
  const check = () => {
    if (!kind) return 'Choose the kind of account.';
    // In a registered account only purchases matter, for a loss elsewhere.
    const [kept, gone] = [same.filter((other) => kind === 'NON_REGISTERED' || other.kind === 'buy' || other.kind === 'drip'), same.filter((other) => kind !== 'NON_REGISTERED' && other.kind !== 'buy' && other.kind !== 'drip')];
    const periods = isTyped ? [] : input.periods.filter((period) => period.platformId === platformId && period.account === account).map((period) => ({ ...period, kind }));
    onDraft({ change: { replace: kept.map((other) => ({ ...other, account: kind })), remove: gone.map(({ id }) => id), periods }, owner: trade.owner, title: 'Kind of account', detail: `${same.length} ${same.length === 1 ? 'trade is' : 'trades are'} in a ${nameAccount(kind)}.`, done: 'The kind of account is saved.' });
  };
  return (
    <Form title="Which kind of account is it?" detail={<Words>{`${trade.name}, ${nameTrade(trade)}${same.length > 1 ? `, and ${same.length - 1} more of the same account` : ''}.`}</Words>} onBack={onBack} onCheck={check}>
      <Answers label="Kind of account" value={kind} options={ACCOUNT_CHOICES} onChange={setKind} />
    </Form>
  );
}
