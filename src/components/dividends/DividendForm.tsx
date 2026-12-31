import React, { useState } from 'react';
import { usePortfolio } from '../../store/PortfolioContext';
import { dayOf } from '../../lib/dailyTotals';
import { isLikely } from '../../lib/dividendPlan';
import { netOf } from '../../lib/dividends';
import type { Dividend } from '../../lib/dividends';
import { isCash } from '../../lib/holdingsUpdate';
import { getPlatform } from '../../lib/platforms';
import type { HoldingsUndo } from '../../lib/sources';
import { readNumber } from '../../lib/statements/types';
import { Answers, Field, FIELD, formatMoney, MainButton, Notice, Step } from '../sources/parts';
import { ReviewChanges } from '../sources/Preview';
import type { Household } from '../view/useHousehold';
import { MoneyNote, nameDay } from './useDividendReview';

const CURRENCIES = ['CAD', 'USD', 'INR'] as const;

/** One dividend by hand. It is checked against what is here before anything is saved. */
export function DividendForm({ household, onBack, onSaved }: { household: Household; onBack: () => void; onSaved: (undo: HoldingsUndo, text: string) => void }) {
  const { dividends = [], primaryCurrency } = usePortfolio();
  const today = dayOf(Date.now(), primaryCurrency ?? 'CAD');
  const choices = household.mine.filter(({ asset }) => asset.connectedProvider !== 'splitwise' && !isCash(asset) && !/credit card/i.test(asset.assetClass))
    .map(({ asset, person }) => ({ asset, label: `${asset.name}, ${person}${asset.holdingPlatform ? `, ${asset.holdingPlatform}` : ''}` })).sort((left, right) => left.label.localeCompare(right.label));
  const [holdingId, setHoldingId] = useState('');
  const [day, setDay] = useState('');
  const [amount, setAmount] = useState('');
  const [tax, setTax] = useState('');
  const [picked, setPicked] = useState('');
  const [isReinvested, setIsReinvested] = useState(false);
  const [error, setError] = useState('');
  const [record, setRecord] = useState<Dividend | null>(null);
  const [answer, setAnswer] = useState<'same' | 'new'>();
  const asset = choices.find((choice) => choice.asset.id === holdingId)?.asset;
  const currency = (picked || asset?.currency || primaryCurrency || 'CAD') as Dividend['currency'];

  const check = () => {
    const [gross, withheld] = [readNumber(amount), tax.trim() ? readNumber(tax) : 0];
    if (!asset) return setError('Choose the holding that paid it.');
    if (!day || day > today) return setError('Choose the day it was paid. It cannot be in the future.');
    if (!gross || gross < 0) return setError('Check the amount.');
    if (withheld === null || withheld < 0 || withheld > gross) return setError('Check the tax. It cannot be more than the dividend.');
    setError('');
    setAnswer(undefined);
    setRecord({
      id: `hand:${crypto.randomUUID().slice(0, 13)}`, holdingId: asset.id, name: asset.name, owner: household.personFor(asset.owner).label, day, currency,
      amount: Math.round(gross * 100) / 100, ...(withheld ? { tax: Math.round(withheld * 100) / 100 } : {}), ...(isReinvested ? { reinvested: true } : {}),
    });
  };

  if (record && asset) {
    const twin = dividends.find((other) => household.personFor(other.owner).name === household.personFor(record.owner).name && isLikely(record, other));
    const platform = getPlatform(asset.holdingPlatform ?? '');
    const source = { platformId: platform.id, platformName: platform.id ? platform.name : '', owner: record.owner, method: 'hand' as const };
    const change = { add: twin && answer !== 'new' ? [] : [record] };
    return (
      <Step back="Back to the values" onBack={() => setRecord(null)} title="Add a dividend" detail={`${record.name}, ${household.personFor(record.owner).name}`}>
        {twin && (
          <section className="space-y-2">
            <p>Nexus already has {formatMoney(netOf(twin), twin.currency)} for {twin.name} on {nameDay(twin.day)}. Is it the same dividend?</p>
            <Answers label="Is it the same dividend?" value={answer} onChange={setAnswer} options={[{ value: 'same', label: 'The same, add nothing' }, { value: 'new', label: 'No, add this one too' }]} />
          </section>
        )}
        <ReviewChanges changes={[]} choices={{}} onChoose={() => {}} dividends={change} source={source} isSorting onCancel={onBack} onSaved={(undo) => onSaved(undo, `${record.name}, ${nameDay(record.day)}, is added.`)}>
          <dl className="divide-y divide-line rounded-control border border-line bg-card">
            {[['Paid on', nameDay(record.day)], ['Dividend', formatMoney(record.amount, currency)], ...(record.tax ? [['Tax withheld', formatMoney(record.tax, currency)], ['After tax', formatMoney(netOf(record), currency)]] : []), ...(record.reinvested ? [['Reinvested', 'Yes']] : [])]
              .map(([word, value]) => <div key={word} className="flex justify-between gap-4 px-4 py-2.5"><dt>{word}</dt><dd className="font-semibold">{value}</dd></div>)}
          </dl>
          <MoneyNote place={source} change={change} />
        </ReviewChanges>
      </Step>
    );
  }

  return (
    <Step back="Dividends" onBack={onBack} title="Add a dividend">
      <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); check(); }}>
        <Field label="Holding">
          <select className={FIELD} value={holdingId} onChange={(event) => { setHoldingId(event.target.value); setPicked(''); }}>
            <option value="">Choose…</option>
            {choices.map((choice) => <option key={choice.asset.id} value={choice.asset.id}>{choice.label}</option>)}
          </select>
        </Field>
        <Field label="Day it was paid"><input type="date" className={FIELD} max={today} value={day} onChange={(event) => setDay(event.target.value)} /></Field>
        <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-4">
          <Field label="Amount before tax"><input inputMode="decimal" className={FIELD} value={amount} onChange={(event) => setAmount(event.target.value)} /></Field>
          <Field label="Currency"><select className={FIELD} value={currency} onChange={(event) => setPicked(event.target.value)}>{CURRENCIES.map((code) => <option key={code}>{code}</option>)}</select></Field>
        </div>
        <Field label="Tax withheld (optional)"><input inputMode="decimal" className={FIELD} value={tax} onChange={(event) => setTax(event.target.value)} /></Field>
        <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="h-5 w-5 shrink-0 accent-action" checked={isReinvested} onChange={(event) => setIsReinvested(event.target.checked)} />It bought more units by itself (reinvested)</label>
        {error && <Notice tone="warn" role="alert">{error}</Notice>}
        <MainButton type="submit">Continue</MainButton>
      </form>
    </Step>
  );
}
