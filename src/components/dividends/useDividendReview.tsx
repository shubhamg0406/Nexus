import React, { useMemo, useState } from 'react';
import type { Asset } from '../../store/db';
import { usePortfolio } from '../../store/PortfolioContext';
import { joinSame, planDividends } from '../../lib/dividendPlan';
import type { DividendPlan } from '../../lib/dividendPlan';
import { describeRoom, isDay, isTyped, mergePeriods, netOf, reinvestedMoney } from '../../lib/dividends';
import type { Dividend, DividendChange } from '../../lib/dividends';
import { sumPaid } from '../../lib/dividendTotals';
import { isSame } from '../../lib/holdingsUpdate';
import { getPlatform } from '../../lib/platforms';
import type { Person, SourceRecord } from '../../lib/sources';
import type { Statement } from '../../lib/statements/types';
import { Answers, Field, FIELD, formatMoney, Notice, Panel, PlainButton } from '../sources/parts';

const FIRST = 6;
const NONE: Dividend[] = [];
export const nameDay = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString('en-CA', { day: 'numeric', month: 'short', year: 'numeric' });
const sums = (dividends: Dividend[]) => sumPaid(dividends).map(([currency, amount]) => formatMoney(amount, currency)).join(' and ');

const nameReinvested = (items: Dividend[]) => {
  const count = items.filter((item) => item.reinvested).length;
  return count === 0 ? '' : count === items.length ? ', reinvested' : `, ${count} of them reinvested`;
};

/** What a reinvested dividend changes elsewhere. Said before anything is saved. */
export function MoneyNote({ place, change }: { place: { platformId: string; owner: string }; change: DividendChange }) {
  const { holdingsUpdates = [], dividends = NONE } = usePortfolio();
  const money = reinvestedMoney({ holdingsUpdates }, place, change.add ?? []);
  const back = reinvestedMoney({ holdingsUpdates }, place, dividends.filter(({ id }) => change.remove?.includes(id)));
  const text = (Object.entries(money) as Array<[Asset['currency'], number]>).map(([currency, amount]) => [currency, amount - (back[currency] ?? 0)] as const).filter(([, amount]) => amount > 0.004).map(([currency, amount]) => formatMoney(amount, currency)).join(' and ');
  return text ? <Notice>{text} was reinvested. Nexus takes it off “Money added”, because it came from your holdings and not from you.</Notice> : null;
}

/** The dividends of a file: what is new, what needs an answer, and the change to save. */
export function useDividendReview({ statement, person, source, added }: { statement: Statement; person: Person; source: SourceRecord; added: Asset[] }): { change: DividendChange | undefined; view: React.ReactNode } {
  const { assets, savedAssets, dividends: saved = NONE, dividendPeriods = [], dividendRoom = Infinity } = usePortfolio();
  const [answers, setAnswers] = useState<Record<string, 'same' | 'new'>>({});
  const [reinvested, setReinvested] = useState<Record<string, boolean>>({});
  const [start, setStart] = useState('');
  const [isAll, setIsAll] = useState(false);

  const plan = useMemo((): DividendPlan | null => (statement.dividends ? planDividends({
    statement, saved, assets: [...savedAssets, ...assets.filter((asset) => asset.sourceManaged), ...added], owner: person, platformId: source.platformId,
    isHere: (asset) => getPlatform(asset.holdingPlatform ?? '').id === source.platformId,
  }) : null), [statement, saved, savedAssets, assets, added, person, source.platformId]);

  const change = useMemo((): DividendChange | undefined => {
    if (!plan) return undefined;
    const answered = plan.questions.flatMap((question) => {
      const answer = answers[question.incoming.id];
      return answer === 'same' ? [joinSame(question)] : answer === 'new' ? [{ add: question.incoming, replace: undefined, remove: undefined }] : [];
    });
    const add = [...plan.fresh, ...answered.flatMap((each) => each.add ?? [])].map((dividend) => (reinvested[dividend.name] && dividend.amount > 0 ? { ...dividend, reinvested: true } : dividend));
    const isOpen = plan.questions.some(({ incoming }) => !answers[incoming.id]);
    // An open question means that a payment of these days may still be missing.
    const own = isOpen ? [] : plan.periods.map((period) => (isDay(start) && start <= period.to ? { ...period, from: start } : period));
    const isNews = own.length > 0 && !isSame(mergePeriods(dividendPeriods), mergePeriods([...dividendPeriods, ...own]));
    return { add, replace: answered.flatMap((each) => each.replace ?? []), remove: answered.flatMap((each) => each.remove ?? []), periods: isNews ? own : [] };
  }, [plan, answers, reinvested, start, dividendPeriods]);

  if (!plan || !change) return { change: undefined, view: null };

  const add = change.add ?? [];
  const lines = [...new Set<string>(add.map(({ name }) => name))].map((name): [string, Dividend[]] => [name, add.filter((dividend) => dividend.name === name)]);
  const byFile = new Set([...plan.fresh, ...plan.questions.map(({ incoming }) => incoming)].filter((dividend) => dividend.reinvested).map(({ name }) => name));
  const room = describeRoom(dividendRoom, saved, add);
  const [period] = plan.periods;
  const view = (
    <>
      {plan.questions.length > 0 && (
        <Panel title="Is it the same dividend?">
          {plan.questions.length > 1 && (
            <div className="px-4 py-3">
              <PlainButton onClick={() => setAnswers(Object.fromEntries(plan.questions.map(({ incoming }) => [incoming.id, 'same' as const])))}>All {plan.questions.length} are the same</PlainButton>
            </div>
          )}
          {plan.questions.map(({ incoming, saved: other }) => (
            <div key={incoming.id} className="space-y-2 px-4 py-3">
              <p><strong>{incoming.name}</strong>: the file has {formatMoney(netOf(incoming), incoming.currency)} on {nameDay(incoming.day)}. Nexus has {formatMoney(netOf(other), other.currency)} on {nameDay(other.day)}{isTyped(other) ? ', entered by hand' : ''}.</p>
              <Answers label={`${incoming.name}, ${nameDay(incoming.day)}`} value={answers[incoming.id]} onChange={(answer) => setAnswers((given) => ({ ...given, [incoming.id]: answer }))} options={[{ value: 'same', label: 'The same, count it once' }, { value: 'new', label: 'Two dividends' }]} />
              {!answers[incoming.id] && <p className="text-sm text-mute">Without an answer it is not added.</p>}
            </div>
          ))}
        </Panel>
      )}
      <Panel title="Dividends">
        <div className="px-4 py-3">
          <p>{add.length > 0 ? <><span className="font-semibold">{sums(add)}</span> after tax, not in Nexus yet.</> : plan.questions.some(({ incoming }) => !answers[incoming.id]) ? 'Nothing is added until you answer above.' : plan.known + plan.questions.length > 0 ? 'Nothing new.' : 'This file lists no dividends for these days.'}{plan.known > 0 && ` ${plan.known} ${plan.known === 1 ? 'is' : 'are'} here already.`}</p>
        </div>
        {(isAll || lines.length <= FIRST + 1 ? lines : lines.slice(0, FIRST)).map(([name, items]) => (
          <div key={name} className="flex items-start justify-between gap-4 px-4 py-3">
            <div className="min-w-0"><p className="break-words font-semibold">{name}</p><p className="text-sm text-mute">{items.length === 1 ? nameDay(items[0].day) : `${items.length} payments`}{!items[0].holdingId && ', not one of your holdings now'}{nameReinvested(items)}</p></div>
            <p className="shrink-0 text-right font-semibold tabular-nums">{sums(items)}</p>
          </div>
        ))}
        {!isAll && lines.length > FIRST + 1 && <button type="button" onClick={() => setIsAll(true)} className="min-h-11 w-full px-4 text-left text-[15px] font-medium text-link hover:underline">Show all {lines.length}</button>}
      </Panel>
      {lines.some(([name]) => !byFile.has(name)) && (
        <details className="rounded-control border border-line bg-card px-4">
          <summary className="min-h-11 cursor-pointer py-2.5 font-medium text-link">Were any reinvested?</summary>
          <p className="pb-1 text-sm text-mute">Tick a holding whose dividends bought more units by themselves.</p>
          <ul className="pb-2">
            {lines.filter(([name]) => !byFile.has(name)).map(([name]) => (
              <li key={name}><label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="h-5 w-5 shrink-0 accent-action" checked={reinvested[name] ?? false} onChange={(event) => setReinvested((given) => ({ ...given, [name]: event.target.checked }))} />{name}</label></li>
            ))}
          </ul>
        </details>
      )}
      <MoneyNote place={source} change={change} />
      {statement.dividends?.isStartUnknown && period && (
        <Field label="First day you chose for this file" hint="The file does not say. It is only used to compare with last year.">
          <input type="date" className={FIELD} value={start || period.from} max={period.from} onChange={(event) => setStart(event.target.value)} />
        </Field>
      )}
      {room && <Notice tone="warn">{room}</Notice>}
    </>
  );
  return { change, view };
}
