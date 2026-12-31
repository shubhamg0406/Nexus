import React, { useState } from 'react';
import {
  calculateRoomSummary, FINANCIAL_ACCOUNT_TYPE_BY_CODE, getDefaultPeriodKey, getRoomPrograms,
} from '../../lib/householdFinance';
import type { ContributionEventType, ContributionRoomRecord, FinancialAccountTypeCode, FinancialAccountTypeDefinition, HouseholdFinanceState, PersonProfile } from '../../lib/householdFinance';
import type { DisplayCurrency } from '../../lib/portfolioMetrics';
import { deadlineOf } from '../../lib/roomReminders';
import { usePortfolio } from '../../store/PortfolioContext';
import { Amount, Choice } from '../view/controls';
import { Field, FIELD, MainButton, Panel, PlainButton } from '../sources/parts';
import { RowList, SettingsStep, useSaving } from './parts';

/** Shown before anybody has entered something for them. The rest wait behind a button. */
const COMMON = new Set<FinancialAccountTypeCode>(['CA_TFSA', 'CA_RRSP', 'CA_FHSA', 'CA_RESP', 'IN_PPF', 'IN_EPF', 'IN_NPS_T1']);
const ACTIVITY: Record<ContributionEventType, string> = {
  contribution: 'Paid in', employer_contribution: 'Paid in by an employer', withdrawal: 'Taken out', transfer_in: 'Moved in from another account', transfer_out: 'Moved to another account', correction: 'Correction',
};
const today = () => { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`; };
const nameDay = (day: string | Date) => (typeof day === 'string' ? new Date(`${day}T12:00:00`) : day).toLocaleDateString('en-CA', { month: 'long', day: 'numeric', year: 'numeric' });
const currencyOf = ({ jurisdiction }: FinancialAccountTypeDefinition): 'CAD' | 'INR' => (jurisdiction === 'IN' ? 'INR' : 'CAD');
const Money = ({ value, currency }: { value: number; currency: string }) => <Amount value={value} currency={currency as DisplayCurrency} />;

const plansOf = (person: PersonProfile) => person.jurisdictions.flatMap((code) => (code === 'US' ? [] : getRoomPrograms(code)));

/** How much each person can still pay in, and what was paid in so far. */
export function ContributionRoomPage({ onBack }: { onBack: () => void }) {
  const { householdFinance, householdFinancePreview } = usePortfolio();
  // The preview also knows people whose first holding was added since the room was last saved.
  const finance = householdFinancePreview;
  const people = finance.people.filter((person) => plansOf(person).length > 0);
  const [personId, setPersonId] = useState('');
  const [planCode, setPlanCode] = useState<FinancialAccountTypeCode | null>(null);
  const [isAll, setIsAll] = useState(false);
  const person = people.find(({ id }) => id === personId) ?? people[0];
  const plan = planCode && FINANCIAL_ACCOUNT_TYPE_BY_CODE.get(planCode);

  if (!person) {
    return <SettingsStep title="Contribution room" onBack={onBack}><p className="text-mute">Add a holding with an owner first. Then the plans of their country appear here.</p></SettingsStep>;
  }
  if (plan) return <PlanStep key={`${person.id} ${plan.code}`} person={person} plan={plan} finance={finance} onBack={() => setPlanCode(null)} />;

  const plans = plansOf(person);
  const isUsed = (code: FinancialAccountTypeCode) => finance.roomRecords.some((record) => record.personId === person.id && record.programCode === code)
    || [...finance.accounts, ...(householdFinance?.accounts ?? [])].some((account) => account.ownerPersonId === person.id && account.accountType === code);
  const first = plans.filter(({ code }) => COMMON.has(code) || isUsed(code));
  return (
    <SettingsStep title="Contribution room" detail="How much each person can still pay in. Home reminds you when room is about to run out." onBack={onBack}>
      {people.length > 1 && (
        people.length > 3
          ? <Field label="Whose room"><select className={FIELD} value={person.id} onChange={(event) => setPersonId(event.target.value)}>{people.map(({ id, displayName }) => <option key={id} value={id}>{displayName}</option>)}</select></Field>
          : <Choice label="Whose room" options={people.map(({ id, displayName }) => ({ value: id, label: displayName }))} value={person.id} onChange={setPersonId} />
      )}
      {(['CA', 'IN'] as const).filter((code) => person.jurisdictions.includes(code)).map((code) => (
        <section key={code}>
          <h2 className="mb-2 font-semibold">{code === 'CA' ? 'Canada' : 'India'}, {getDefaultPeriodKey(code)}</h2>
          <RowList
            label={`Plans in ${code === 'CA' ? 'Canada' : 'India'}`}
            rows={(isAll ? plans : first).filter(({ jurisdiction }) => jurisdiction === code).map((each) => ({
              id: each.code, label: each.label, detail: <PlanLine person={person} plan={each} finance={finance} />, onPress: () => { setPlanCode(each.code); window.scrollTo(0, 0); },
            }))}
          />
        </section>
      ))}
      {plans.length > first.length && <PlainButton onClick={() => setIsAll(!isAll)}>{isAll ? 'Show fewer plans' : `Show ${plans.length - first.length} more plans`}</PlainButton>}
    </SettingsStep>
  );
}

function PlanLine({ person, plan, finance }: { person: PersonProfile; plan: FinancialAccountTypeDefinition; finance: HouseholdFinanceState }) {
  const record = finance.roomRecords.find((each) => each.personId === person.id && each.programCode === plan.code && each.periodKey === getDefaultPeriodKey(plan.jurisdiction));
  const left = calculateRoomSummary(record, finance.contributionEvents)?.remaining;
  if (!record || left === undefined) return <>Not entered yet</>;
  return left < 0 ? <span className="text-loss"><Money value={-left} currency={record.currency} /> too much paid in</span> : <><Money value={left} currency={record.currency} /> left</>;
}

function PlanStep({ person, plan, finance, onBack }: { key?: React.Key; person: PersonProfile; plan: FinancialAccountTypeDefinition; finance: HouseholdFinanceState; onBack: () => void }) {
  const { upsertContributionRoom, recordContributionEvent } = usePortfolio();
  const { isBusy, run, setError, message } = useSaving();
  const [period, setPeriod] = useState(getDefaultPeriodKey(plan.jurisdiction));
  const currency = currencyOf(plan);
  const record = finance.roomRecords.find((each) => each.personId === person.id && each.programCode === plan.code && each.periodKey === period.trim());
  const summary = calculateRoomSummary(record, finance.contributionEvents);
  const deadline = deadlineOf({ programCode: plan.code, periodKey: period.trim() });
  const events = finance.contributionEvents.filter((event) => event.personId === person.id && event.programCode === plan.code && event.periodKey === period.trim())
    .sort((left, right) => right.occurredOn.localeCompare(left.occurredOn));

  return (
    <SettingsStep title={`${plan.label}, ${person.displayName}`} back="Contribution room" onBack={onBack} detail={plan.sourceUrl && <a href={plan.sourceUrl} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center text-link underline">What the government says about it</a>}>
      {message}
      <Field label={plan.jurisdiction === 'IN' ? 'Financial year, such as 2026-27' : 'Year'}><input className={FIELD} value={period} onChange={(event) => setPeriod(event.target.value)} /></Field>
      {record && summary && (
        <dl className="divide-y divide-line rounded-control border border-line bg-card">
          {([['Room at the start', record.openingRoom + record.adjustments], ['Paid in', summary.contributed], [summary.remaining < 0 ? 'Too much paid in' : 'Left', Math.abs(summary.remaining)]] as const).map(([label, value], index) => (
            <div key={label} className="flex justify-between gap-4 px-4 py-3"><dt className={index === 2 ? 'font-semibold' : 'text-mute'}>{label}</dt><dd className={`font-semibold ${index === 2 && summary.remaining < 0 ? 'text-loss' : ''}`}><Money value={value} currency={record.currency} /></dd></div>
          ))}
          {deadline && <div className="flex justify-between gap-4 px-4 py-3"><dt className="text-mute">Last day</dt><dd>{nameDay(deadline)}</dd></div>}
        </dl>
      )}
      <RoomForm
        key={`${period.trim()} ${record?.updatedAt ?? ''}`} record={record} currency={currency} isBusy={isBusy} onProblem={setError}
        onSave={(values) => void run(() => upsertContributionRoom({ personId: person.id, programCode: plan.code, periodKey: period.trim(), currency, ...values }), 'Saved.')}
        isDisabled={!period.trim()}
      />
      <ActivityForm
        currency={currency} isBusy={isBusy} isDisabled={!period.trim()} onProblem={setError}
        accounts={finance.accounts.filter((account) => account.ownerPersonId === person.id && account.accountType === plan.code).map(({ id, institutionName }) => ({ id, name: institutionName === 'Unspecified' ? 'No place named' : institutionName }))}
        onSave={({ type, amount, ...values }) => run(() => recordContributionEvent({
          personId: person.id, programCode: plan.code, periodKey: period.trim(), currency, eventType: type, amount, ...values,
          roomImpactAmount: type === 'contribution' || type === 'employer_contribution' ? amount : 0,
        }), 'Added.')}
      />
      {events.length > 0 && (
        <Panel title={`Activity in ${period.trim()}`}>
          {events.map((event) => {
            const place = finance.accounts.find(({ id }) => id === event.accountId)?.institutionName;
            return (
              <div key={event.id} className="flex justify-between gap-4 px-4 py-3">
                <div className="min-w-0"><p className="font-semibold">{ACTIVITY[event.eventType]}</p><p className="break-words text-[15px] text-mute">{[nameDay(event.occurredOn), place && place !== 'Unspecified' ? place : '', event.notes].filter(Boolean).join(', ')}</p></div>
                <p className="shrink-0 font-semibold"><Money value={event.amount} currency={event.currency} /></p>
              </div>
            );
          })}
        </Panel>
      )}
    </SettingsStep>
  );
}

type RoomValues = Pick<ContributionRoomRecord, 'openingRoom' | 'adjustments' | 'asOfDate' | 'source'>;

function RoomForm({ record, currency, isBusy, isDisabled, onProblem, onSave }: { key?: React.Key; record?: ContributionRoomRecord; currency: string; isBusy: boolean; isDisabled: boolean; onProblem: (text: string) => void; onSave: (values: RoomValues) => void }) {
  const [opening, setOpening] = useState(record ? String(record.openingRoom) : '');
  const [adjustments, setAdjustments] = useState(record ? String(record.adjustments) : '');
  const [asOfDate, setAsOfDate] = useState(record?.asOfDate || today());
  const [source, setSource] = useState<RoomValues['source']>(record?.source ?? 'government_record');
  const save = (event: React.FormEvent) => {
    event.preventDefault();
    const [openingRoom, adjusted] = [Number(opening), Number(adjustments || 0)];
    if (!Number.isFinite(openingRoom) || openingRoom < 0 || !Number.isFinite(adjusted)) return onProblem('Enter the room as a number that is not below zero.');
    onSave({ openingRoom, adjustments: adjusted, asOfDate, source });
  };
  return (
    <section>
      <h2 className="mb-2 font-semibold">{record ? 'Change the room' : 'Enter the room'}</h2>
      <form onSubmit={save} className="grid gap-4 rounded-control border border-line bg-card p-4 sm:grid-cols-2">
        <Field label={`Room at the start (${currency})`}><input className={FIELD} type="number" inputMode="decimal" min="0" step="0.01" required value={opening} onChange={(event) => setOpening(event.target.value)} /></Field>
        <Field label="Added or taken off since"><input className={FIELD} type="number" step="0.01" placeholder="0" value={adjustments} onChange={(event) => setAdjustments(event.target.value)} /></Field>
        <Field label="Where the number is from">
          <select className={FIELD} value={source} onChange={(event) => setSource(event.target.value as typeof source)}><option value="government_record">The government’s record</option><option value="institution_statement">A statement from the bank or broker</option><option value="user_entered">My own count</option></select>
        </Field>
        <Field label="On which day"><input className={FIELD} type="date" value={asOfDate} onChange={(event) => setAsOfDate(event.target.value)} /></Field>
        <div className="sm:col-span-2"><MainButton type="submit" disabled={isBusy || isDisabled || !opening}>Save the room</MainButton></div>
      </form>
    </section>
  );
}

interface ActivityValues { type: ContributionEventType; amount: number; occurredOn: string; accountId?: string; notes?: string }

function ActivityForm({ currency, isBusy, isDisabled, accounts, onProblem, onSave }: { currency: string; isBusy: boolean; isDisabled: boolean; accounts: Array<{ id: string; name: string }>; onProblem: (text: string) => void; onSave: (values: ActivityValues) => Promise<boolean> }) {
  const [type, setType] = useState<ContributionEventType>('contribution');
  const [amount, setAmount] = useState('');
  const [occurredOn, setOccurredOn] = useState(today());
  const [accountId, setAccountId] = useState('');
  const [notes, setNotes] = useState('');
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) return onProblem('Enter an amount above zero.');
    if (await onSave({ type, amount: value, occurredOn, accountId: accountId || undefined, notes: notes.trim() || undefined })) { setAmount(''); setNotes(''); }
  };
  return (
    <section>
      <h2 className="mb-2 font-semibold">Add what was paid in or moved</h2>
      <form onSubmit={(event) => void save(event)} className="grid gap-4 rounded-control border border-line bg-card p-4 sm:grid-cols-2">
        <Field label="What happened" hint="Money taken out or moved is listed, and does not change the room of this year.">
          <select className={FIELD} value={type} onChange={(event) => setType(event.target.value as ContributionEventType)}>{Object.entries(ACTIVITY).filter(([value]) => value !== 'correction').map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
        </Field>
        <Field label={`Amount (${currency})`}><input className={FIELD} type="number" inputMode="decimal" min="0" step="0.01" required value={amount} onChange={(event) => setAmount(event.target.value)} /></Field>
        <Field label="Date"><input className={FIELD} type="date" required value={occurredOn} onChange={(event) => setOccurredOn(event.target.value)} /></Field>
        {accounts.length > 0 && <Field label="Account"><select className={FIELD} value={accountId} onChange={(event) => setAccountId(event.target.value)}><option value="">Not named</option>{accounts.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></Field>}
        <div className="sm:col-span-2"><Field label="Note"><input className={FIELD} value={notes} onChange={(event) => setNotes(event.target.value)} /></Field></div>
        <div className="sm:col-span-2"><PlainButton type="submit" disabled={isBusy || isDisabled || !amount}>Add it</PlainButton></div>
      </form>
    </section>
  );
}
