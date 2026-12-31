import React, { useMemo, useState } from 'react';
import type { Asset } from '../../store/db';
import { usePortfolio } from '../../store/PortfolioContext';
import { nameDate } from '../../lib/averageCost';
import { mergePeriods } from '../../lib/dividends';
import { applyUpdate, isSame } from '../../lib/holdingsUpdate';
import type { HoldingChange } from '../../lib/holdingsUpdate';
import type { Person, SourceRecord } from '../../lib/sources';
import type { AccountKind, Statement } from '../../lib/statements/types';
import { joinSameTrade, planTrades } from '../../lib/tradePlan';
import type { TradePlan } from '../../lib/tradePlan';
import { agreedOn, describeTradeRoom, describeTrades, isTypedTrade } from '../../lib/trades';
import type { Trade, TradeChange } from '../../lib/trades';
import { Answers, formatMoney, formatQuantity, Notice, Panel, PlainButton } from '../sources/parts';
import { RateNote, TaxChanges } from './TaxChanges';
import { inputAfter, useBankRates, useTaxInput } from './useAverageCost';

export const ACCOUNT_CHOICES: Array<{ value: AccountKind; label: string }> = [
  { value: 'NON_REGISTERED', label: 'Non-registered' }, ...(['TFSA', 'RRSP', 'FHSA', 'RESP', 'RRIF', 'LIRA', 'RDSP'] as const).map((value) => ({ value, label: value })),
];
const NONE: Trade[] = [];
export const nameTrade = (trade: Trade) => `${formatQuantity(Math.abs(trade.units ?? 0))} units${trade.amount === undefined ? '' : ` for ${formatMoney(trade.amount, trade.currency)}`} on ${nameDate(agreedOn(trade))}`;

/** The purchases and sales of a file: what is new, what needs an answer, and what they do to the average cost. */
export function useTradeReview({ statement, person, source, accountKinds, changes }: { statement: Statement; person: Person; source: SourceRecord; accountKinds: Record<string, AccountKind>; changes: HoldingChange[] }): { change: TradeChange | undefined; isWaiting: boolean; view: React.ReactNode } {
  const { trades: saved = NONE, tradePeriods = [], tradeRoom = Infinity, savedAssets } = usePortfolio();
  const input = useTaxInput();
  const [answers, setAnswers] = useState<Record<string, 'same' | 'new'>>({});
  const [kinds, setKinds] = useState<Record<string, AccountKind>>({});

  const plan = useMemo((): TradePlan | null => (statement.trades ? planTrades({ statement, saved, periods: tradePeriods, owner: person, platformId: source.platformId, accountKinds: { ...accountKinds, ...kinds } }) : null), [statement, saved, tradePeriods, person, source.platformId, accountKinds, kinds]);
  const asked = useMemo((): TradeChange | undefined => {
    if (!plan) return undefined;
    const answered = plan.questions.flatMap((question) => {
      const answer = answers[question.incoming.id];
      return answer === 'same' ? [joinSameTrade(question)] : answer === 'new' ? [{ add: question.incoming, replace: undefined, remove: undefined }] : [];
    });
    // An open question means that a trade of these days may still be missing.
    const own = plan.questions.some(({ incoming }) => !answers[incoming.id]) ? [] : plan.periods;
    const isNews = own.length > 0 && !isSame(mergePeriods(tradePeriods), mergePeriods([...tradePeriods, ...own]));
    return { add: [...plan.fresh, ...answered.flatMap(({ add }) => add ?? [])], replace: [...plan.better, ...answered.flatMap(({ replace }) => replace ?? [])], remove: answered.flatMap(({ remove }) => remove ?? []), periods: isNews ? own : [] };
  }, [plan, answers, tradePeriods]);
  const { change, state } = useBankRates(asked);
  const after = useMemo(() => {
    if (!change) return input;
    let assets: Asset[] = savedAssets;
    try { ({ assets } = applyUpdate(savedAssets, changes)); } catch { /* Saving says it. */ }
    return inputAfter(input, change, assets);
  }, [input, change, changes, savedAssets]);

  if (!plan || !change) return { change: undefined, isWaiting: false, view: null };
  const add = change.add ?? [];
  const isOpen = plan.questions.some(({ incoming }) => !answers[incoming.id]);
  const room = describeTradeRoom(tradeRoom, saved, add);
  const view = (
    <>
      {(plan.unnamed.length > 0 || Object.keys(kinds).length > 0) && (
        <Panel title="Which kind of account is it?">
          {(statement.trades!.periods.map(({ accountKey }) => accountKey)).filter((key) => kinds[key] || plan.unnamed.some((account) => account.key === key)).map((key) => {
            const label = plan.unnamed.find((account) => account.key === key)?.label ?? statement.accounts.find((account) => account.key === key)?.label ?? `Account ending ${key.slice(-4)}`;
            return (
              <div key={key} className="space-y-2 px-4 py-3">
                <p><strong>{label}</strong> does not say. Only a non-registered account has an average cost for tax.</p>
                <Answers label={`Kind of ${label}`} value={kinds[key]} options={ACCOUNT_CHOICES} onChange={(kind) => setKinds((given) => ({ ...given, [key]: kind }))} />
              </div>
            );
          })}
        </Panel>
      )}
      {plan.questions.length > 0 && (
        <Panel title="Is it the same trade?">
          {plan.questions.length > 1 && <div className="px-4 py-3"><PlainButton onClick={() => setAnswers(Object.fromEntries(plan.questions.map(({ incoming }) => [incoming.id, 'same' as const])))}>All {plan.questions.length} are the same</PlainButton></div>}
          {plan.questions.map(({ incoming, saved: other }) => (
            <div key={incoming.id} className="space-y-2 px-4 py-3">
              <p><strong>{incoming.name}</strong>, {incoming.kind === 'sell' ? 'sold' : 'bought'}: the file has {nameTrade(incoming)}. Nexus has {nameTrade(other)}{isTypedTrade(other) ? ', entered by hand' : ''}.</p>
              <Answers label={`${incoming.name}, ${nameDate(incoming.day)}`} value={answers[incoming.id]} onChange={(answer) => setAnswers((given) => ({ ...given, [incoming.id]: answer }))} options={[{ value: 'same', label: 'The same, keep the file’s' }, { value: 'new', label: 'Two trades' }]} />
              {!answers[incoming.id] && <p className="text-sm text-mute">Without an answer it is not added.</p>}
            </div>
          ))}
        </Panel>
      )}
      <section className="space-y-3">
        <h3 className="font-semibold">Average cost for tax</h3>
        <p>{add.length + plan.better.length > 0 ? `${describeTrades(change).replace(/^./, (letter) => letter.toUpperCase())}.` : isOpen ? 'Nothing is added until you answer above.' : plan.known + plan.questions.length > 0 ? 'No new purchases or sales.' : 'This file lists no purchases or sales for these days.'}{plan.known > 0 && ` ${plan.known} ${plan.known === 1 ? 'is' : 'are'} here already.`}</p>
        <RateNote state={state} />
        {state !== 'looking' && (add.length > 0 || change.replace!.length > 0 || (change.periods?.length ?? 0) > 0) && <TaxChanges before={input} after={after} />}
      </section>
      {room && <Notice tone="warn">{room}</Notice>}
    </>
  );
  return { change, isWaiting: state === 'looking', view };
}
