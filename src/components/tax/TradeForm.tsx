import React, { useState } from 'react';
import { usePortfolio } from '../../store/PortfolioContext';
import { nameDate } from '../../lib/averageCost';
import type { Input, Pool } from '../../lib/averageCost';
import type { AccountKind } from '../../lib/statements/types';
import { readNumber } from '../../lib/statements/types';
import { isLikelyTrade } from '../../lib/tradePlan';
import { securityKey } from '../../lib/trades';
import type { Trade, TradeKind } from '../../lib/trades';
import { Answers, Field, FIELD, formatMoney, MainButton, Notice, Step } from '../sources/parts';
import { ReviewTax } from './TaxChanges';
import type { OnSaved } from './FixForm';
import { ACCOUNT_CHOICES, nameTrade } from './useTradeReview';

type Typed = Exclude<TradeKind, 'event'>;
const KINDS: Array<{ value: Typed; label: string }> = [
  { value: 'buy', label: 'Bought' }, { value: 'sell', label: 'Sold' }, { value: 'drip', label: 'Bought with a dividend' }, { value: 'capital', label: 'Return of capital' },
  { value: 'split', label: 'Split or consolidation' }, { value: 'move', label: 'Moved in or out' }, { value: 'cost', label: 'Other change of the cost' },
];
const OTHER = 'other';
const newId = () => `hand:${crypto.randomUUID().slice(0, 13)}`;
const labelOf = (kind: Typed) => KINDS.find(({ value }) => value === kind)!.label;

/** One purchase, sale or change of cost by hand. */
export function TradeForm({ input, pools, people, onBack, onSaved }: { input: Input; pools: Pool[]; people: Array<{ name: string; label: string }>; onBack: () => void; onSaved: OnSaved }) {
  const { trades: saved = [] } = usePortfolio();
  const [kind, setKind] = useState<Typed>();
  const [poolKey, setPoolKey] = useState('');
  const [person, setPerson] = useState(people.length === 1 ? people[0].name : '');
  const [name, setName] = useState('');
  const [symbol, setSymbol] = useState('');
  const [picked, setPicked] = useState('');
  const [account, setAccount] = useState<AccountKind>();
  const [day, setDay] = useState('');
  const [isTradeDay, setIsTradeDay] = useState(false);
  const [units, setUnits] = useState('');
  const [amount, setAmount] = useState('');
  const [fee, setFee] = useState('');
  const [note, setNote] = useState('');
  const [isOut, setIsOut] = useState<'in' | 'out'>();
  const [error, setError] = useState('');
  const [record, setRecord] = useState<Trade | null>(null);
  const [answer, setAnswer] = useState<'same' | 'new'>();

  const pool = pools.find(({ key }) => key === poolKey);
  const isDeal = kind === 'buy' || kind === 'sell' || kind === 'drip';
  const currency = (isDeal ? picked || pool?.security.split(' ').pop() || 'CAD' : 'CAD') as Trade['currency'];

  const check = () => {
    const [size, sum, cost] = [readNumber(units), readNumber(amount), fee.trim() ? readNumber(fee) : 0];
    const whose = pool ? pool.owner : people.find((one) => one.name === person)?.label;
    if (!kind) return setError('Choose what happened.');
    if (!pool && poolKey !== OTHER) return setError('Choose the stock or fund.');
    if (!pool && !name.trim()) return setError('Enter the name.');
    if (whose === undefined) return setError('Choose whose it is.');
    if (isDeal && !account) return setError('Choose the kind of account.');
    if (!day || day > input.today) return setError('Choose the day. It cannot be in the future.');
    if ((isDeal || kind === 'move') && !(size && size > 0)) return setError('Check the number of units.');
    if (kind === 'split' && !(size && size > 0 && size !== 1)) return setError('Enter how many new units there are for each old one.');
    if (isDeal && (sum === null || sum < 0)) return setError('Check the amount.');
    if (isDeal && (cost === null || cost < 0)) return setError('Check the fee.');
    if (kind === 'capital' && !(sum && sum > 0)) return setError('Check the amount.');
    if (kind === 'cost' && !sum) return setError('Check the amount.');
    if (kind === 'cost' && !note.trim()) return setError('Write what the change is, so that the working makes sense later.');
    if (kind === 'move' && !isOut) return setError('Choose whether the units came in or went out.');
    setError('');
    setAnswer(undefined);
    setRecord({
      id: record?.id ?? newId(), security: pool?.security ?? securityKey({ symbol, name, currency: picked || 'CAD' }), name: pool?.name ?? name.trim(), owner: whose, account: isDeal ? account! : 'NON_REGISTERED', kind, day,
      ...(isDeal && isTradeDay ? { isTradeDay } : {}), ...(isDeal ? { units: size! } : kind === 'move' ? { units: isOut === 'out' ? -size! : size! } : {}), currency,
      ...(isDeal || kind === 'capital' || kind === 'cost' ? { amount: sum! } : {}), ...(isDeal && cost ? { fee: cost } : {}), ...(kind === 'split' ? { ratio: size! } : {}), ...(note.trim() ? { note: note.trim() } : {}),
    });
  };

  const twin = record && saved.find((other) => input.personOf(other.owner) === input.personOf(record.owner) && isLikelyTrade(record, other));
  return (
    <>
      {record && (
        <ReviewTax
          title={labelOf(record.kind as Typed)} detail={`${record.name}, ${input.personOf(record.owner)}, ${nameDate(record.day)}`} owner={record.owner} change={{ add: twin && answer !== 'new' ? [] : [record] }}
          onBack={() => setRecord(null)} onSaved={(undo) => onSaved(undo, `${record.name}, ${nameDate(record.day)}, is added.`)}
        >
          {twin && (
            <section className="space-y-2">
              <p>Nexus already has {nameTrade(twin)} for {twin.name}. Is it the same trade?</p>
              <Answers label="Is it the same trade?" value={answer} onChange={setAnswer} options={[{ value: 'same', label: 'The same, add nothing' }, { value: 'new', label: 'No, add this one too' }]} />
            </section>
          )}
          {record.amount !== undefined && <p>{record.units ? nameTrade(record) : formatMoney(record.amount, record.currency)}{record.fee ? `, with a fee of ${formatMoney(record.fee, record.currency)}` : ''}</p>}
        </ReviewTax>
      )}
      <div hidden={Boolean(record)}>
        <Step back="Average cost for tax" onBack={onBack} title="Add a purchase, sale or change">
          <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); check(); }}>
            <section className="space-y-2"><p className="text-sm text-mute">What happened</p><Answers<Typed> label="What happened" value={kind} options={KINDS} onChange={setKind} /></section>
            <Field label="Stock or fund">
              <select className={FIELD} value={poolKey} onChange={(event) => { setPoolKey(event.target.value); setPicked(''); }}>
                <option value="">Choose…</option>
                {pools.map((one) => <option key={one.key} value={one.key}>{one.name}, {one.person}</option>)}
                <option value={OTHER}>Another one</option>
              </select>
            </Field>
            {poolKey === OTHER && (
              <>
                <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-4">
                  <Field label="Name"><input className={FIELD} value={name} onChange={(event) => setName(event.target.value)} /></Field>
                  <Field label="Symbol"><input className={FIELD} value={symbol} onChange={(event) => setSymbol(event.target.value)} /></Field>
                </div>
                <Field label="Person"><select className={FIELD} value={person} onChange={(event) => setPerson(event.target.value)}><option value="">Choose…</option>{people.map((one) => <option key={one.name}>{one.name}</option>)}</select></Field>
              </>
            )}
            {isDeal && <Field label="Account"><select className={FIELD} value={account ?? ''} onChange={(event) => setAccount(event.target.value as AccountKind)}><option value="">Choose…</option>{ACCOUNT_CHOICES.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}</select></Field>}
            <Field label={isDeal ? 'Settlement date' : 'Day'} hint={kind === 'capital' ? 'December 31, unless you sold units during that year.' : undefined}><input type="date" className={FIELD} max={input.today} value={day} onChange={(event) => setDay(event.target.value)} /></Field>
            {isDeal && <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="h-5 w-5 shrink-0 accent-action" checked={isTradeDay} onChange={(event) => setIsTradeDay(event.target.checked)} />This is the trade date. I don’t know the settlement date.</label>}
            {kind === 'move' && <Answers<'in' | 'out'> label="In or out" value={isOut} options={[{ value: 'in', label: 'Came in' }, { value: 'out', label: 'Went out' }]} onChange={setIsOut} />}
            {(isDeal || kind === 'move' || kind === 'split') && <Field label={kind === 'split' ? 'New units for each old one' : 'Units'}><input inputMode="decimal" className={FIELD} value={units} onChange={(event) => setUnits(event.target.value)} /></Field>}
            {isDeal && (
              <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,6rem)_5.5rem] gap-3">
                <Field label="Amount without fee"><input inputMode="decimal" className={FIELD} value={amount} onChange={(event) => setAmount(event.target.value)} /></Field>
                <Field label="Fee"><input inputMode="decimal" className={FIELD} value={fee} onChange={(event) => setFee(event.target.value)} /></Field>
                <Field label="Currency"><select className={FIELD} value={currency} onChange={(event) => setPicked(event.target.value)}><option>CAD</option><option>USD</option></select></Field>
              </div>
            )}
            {(kind === 'capital' || kind === 'cost') && <Field label="Amount in Canadian dollars" hint={kind === 'cost' ? 'With a minus if the cost goes down.' : 'Box 42 of the T3 slip.'}><input inputMode="text" className={FIELD} value={amount} onChange={(event) => setAmount(event.target.value)} /></Field>}
            {(kind === 'cost' || kind === 'move') && <Field label={kind === 'cost' ? 'Note' : 'Note (optional)'}><input className={FIELD} value={note} onChange={(event) => setNote(event.target.value)} /></Field>}
            {error && <Notice tone="warn" role="alert">{error}</Notice>}
            <MainButton type="submit">Continue</MainButton>
          </form>
        </Step>
      </div>
    </>
  );
}
