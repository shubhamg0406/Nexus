import { daysApart } from './dividends';
import { accountCode, code } from './dividendPlan';
import type { AccountKind, Statement } from './statements/types';
import { agreedOn, isPurchase, isTypedTrade, securityKey, tradeIds } from './trades';
import type { Trade, TradePeriod } from './trades';

/** The same one? A file's trade beside a saved one it looks like. */
export interface TradeQuestion { incoming: Trade; saved: Trade }

export interface TradePlan {
  /** New for certain. */
  fresh: Trade[];
  questions: TradeQuestion[];
  /** Saved ones for which this file knows the settlement date or the kind of account. */
  better: Trade[];
  /** In the file and here already. */
  known: number;
  periods: TradePeriod[];
  /** Accounts that do not say what they are. Their trades are saved, and count for nothing until somebody says. */
  unnamed: Array<{ key: string; label: string }>;
}

/** A typed date is often a few days off. */
const TYPED_DAYS = 5;
const NEAR_DAYS = 3;
const sameUnits = (left = 0, right = 0) => Math.abs(left - right) < 1e-4;
const sameMoney = (left = 0, right = 0) => Math.abs(left - right) < 0.015;
const sideOf = (trade: Trade) => (isPurchase(trade) ? 'in' : trade.kind);
const round = (value: number) => Math.round(value * 1e8) / 1e8;

export function planTrades({ statement, saved, periods: savedPeriods, owner, platformId, accountKinds = {} }: {
  statement: Statement;
  saved: Trade[];
  periods: TradePeriod[];
  owner: { label: string; aliases: string[] };
  platformId: string;
  /** Answers, by the account's own key. */
  accountKinds?: Record<string, AccountKind>;
}): TradePlan {
  const { trades = [], periods = [] } = statement.trades ?? {};
  const labels = new Set([owner.label, ...owner.aliases].map((label) => label.trim().toLowerCase()));
  const isTheirs = (label: string) => labels.has(label.trim().toLowerCase());
  const mine = saved.filter((trade) => isTheirs(trade.owner));
  const keys = [...new Set([...trades, ...periods].map(({ accountKey }) => accountKey))];
  const kinds = new Map(keys.map((key) => [key, accountKinds[key] ?? [...trades, ...periods].find((line) => line.accountKey === key && line.accountKind)?.accountKind ?? statement.accounts.find((account) => account.key === key)?.kind
    ?? savedPeriods.find((period) => period.platformId === platformId && period.account === accountCode(key) && period.kind)?.kind ?? mine.find((trade) => trade.account && trade.id.startsWith(`${platformId}:${accountCode(key)}:`))?.account]));

  // One symbol with two ISINs is two securities, or one that got a new number. Kept apart until somebody says.
  const isins = new Map<string, string>();
  for (const { security, isin } of mine) if (isin && !security.includes('#')) isins.set(security, isin);
  const lines = new Map<string, Trade>();
  const seen = new Map<string, number>();
  for (const trade of trades) {
    const kind = kinds.get(trade.accountKey);
    const isRegistered = Boolean(kind && kind !== 'NON_REGISTERED');
    // Indian securities have no average cost here. In a registered account only purchases matter, for a loss elsewhere.
    if (trade.currency === 'INR' || (isRegistered && trade.kind !== 'buy' && trade.kind !== 'drip')) continue;
    const plainKey = securityKey(trade);
    if (trade.isin && !isins.has(plainKey)) isins.set(plainKey, trade.isin);
    const security = trade.isin && isins.get(plainKey) !== trade.isin ? plainKey.replace(/ (\w+)$/, `#${trade.isin} $1`) : plainKey;
    const account = accountCode(trade.accountKey);
    const day = trade.settled && trade.settled >= trade.day ? trade.settled : trade.day;
    const isTrade = trade.amount !== undefined;
    let key = [account, trade.kind, trade.day, isTrade ? day : trade.note, security].join('|');
    if (!isTrade) { seen.set(key, (seen.get(key) ?? 0) + 1); key = `${key}|${seen.get(key)}`; }
    const same = lines.get(key);
    // Purchases of one day are one purchase for the average, and take less room.
    if (same) Object.assign(same, { units: round(same.units! + trade.units), amount: round(same.amount! + trade.amount!), ...(same.fee || trade.fee ? { fee: round((same.fee ?? 0) + (trade.fee ?? 0)) } : {}) });
    else {
      lines.set(key, {
        id: `${platformId}:${account}:`, security, name: trade.name || trade.symbol || security, ...(trade.isin ? { isin: trade.isin } : {}), owner: owner.label, ...(kind ? { account: kind } : {}), kind: trade.kind, day,
        ...(day !== trade.day ? { tradeDay: trade.day } : {}), ...(isTrade && !trade.settled ? { isTradeDay: true } : {}), units: trade.units, currency: trade.currency, ...(isTrade ? { amount: trade.amount } : {}), ...(trade.fee ? { fee: trade.fee } : {}), ...(trade.note ? { note: trade.note } : {}),
      });
    }
  }
  const made = [...lines].map(([key, trade]) => ({
    ...trade, ...(trade.fee === 0 ? { fee: undefined } : {}),
    // From the trade date, so that a file with settlement dates and one without agree.
    id: `${trade.id}${code([agreedOn(trade), trade.kind, trade.security, trade.units!.toFixed(4), trade.amount?.toFixed(2) ?? key].join('|'))}`,
  })).map(({ fee, ...trade }): Trade => (fee ? { ...trade, fee } : trade));

  const known = new Map(saved.flatMap((trade) => tradeIds(trade).map((id) => [id, trade] as const)));
  const inFile = new Set(made.map(({ id }) => id));
  const asked = new Set<string>();
  const plan: TradePlan = {
    fresh: [], questions: [], better: [], known: 0,
    periods: periods.map(({ accountKey, from, to }) => { const kind = kinds.get(accountKey); return { platformId, owner: owner.label, account: accountCode(accountKey), from, to, ...(kind ? { kind } : {}) }; }),
    unnamed: keys.filter((key) => !kinds.get(key) && trades.some((trade) => trade.accountKey === key && trade.currency !== 'INR')).map((key) => ({ key, label: statement.accounts.find((account) => account.key === key)?.label ?? `Account ending ${key.slice(-4)}` })),
  };
  for (const trade of made) {
    const here = known.get(trade.id);
    if (here) {
      plan.known += 1;
      const settles = here.isTradeDay && !trade.isTradeDay && trade.amount !== undefined;
      if (settles || (!here.account && trade.account)) plan.better.push(settles ? settle(here, trade) : { ...here, account: trade.account });
      continue;
    }
    const twin = mine.find((other) => !asked.has(other.id) && !tradeIds(other).some((id) => inFile.has(id)) && isLikelyTrade(trade, other));
    if (twin) {
      asked.add(twin.id);
      plan.questions.push({ incoming: trade, saved: twin });
    } else plan.fresh.push(trade);
  }
  return plan;
}

/** The settlement date is known now. The rate belongs to the day, so it is looked up again. */
export function settle(saved: Trade, { day, tradeDay, account }: Pick<Trade, 'day' | 'tradeDay' | 'account'>): Trade {
  const { isTradeDay: _old, rate, rateDay, isRateTyped, tradeDay: _before, ...rest } = saved;
  return { ...rest, ...(account ? { account } : {}), day, ...(tradeDay ? { tradeDay } : {}), ...(rate && day === saved.day ? { rate, ...(rateDay ? { rateDay } : {}), ...(isRateTyped ? { isRateTyped } : {}) } : {}) };
}

export function isLikelyTrade(trade: Trade, other: Trade) {
  if (trade.currency !== other.currency || sideOf(trade) !== sideOf(other) || !(trade.security === other.security || (trade.isin && trade.isin === other.isin))) return false;
  if (trade.account && other.account && trade.account !== other.account) return false;
  const apart = Math.min(daysApart(agreedOn(trade), agreedOn(other)), daysApart(trade.day, other.day));
  if (isTypedTrade(trade) || isTypedTrade(other)) return apart <= TYPED_DAYS && (sameUnits(trade.units, other.units) || sameMoney(trade.amount, other.amount));
  const [here, there] = [trade, other].map(({ id }) => id.split(':').slice(0, 2).join(':'));
  if (here !== there) return false;
  return (agreedOn(trade) === agreedOn(other) && trade.kind === other.kind) || (apart <= NEAR_DAYS && sameUnits(trade.units, other.units) && sameMoney(trade.amount, other.amount));
}

/** One trade, known from two places. The file's amounts count, and what somebody said about it stays. */
export function joinSameTrade({ incoming, saved }: TradeQuestion): { add?: Trade; replace?: Trade; remove?: string } {
  const otherIds = [...new Set([...(incoming.otherIds ?? []), ...tradeIds(saved).filter((id) => !id.startsWith('hand:'))])];
  // Only the saved one knows when it was settled.
  if (incoming.isTradeDay && !saved.isTradeDay && !isTypedTrade(saved) && sameUnits(incoming.units, saved.units)) return { replace: { ...saved, otherIds: [...new Set([...(saved.otherIds ?? []), incoming.id])] } };
  return { add: { ...incoming, ...(!incoming.account && saved.account ? { account: saved.account } : {}), ...(saved.answer ? { answer: saved.answer } : {}), ...(saved.isChecked ? { isChecked: true } : {}), ...(otherIds.length ? { otherIds } : {}) }, remove: saved.id };
}
