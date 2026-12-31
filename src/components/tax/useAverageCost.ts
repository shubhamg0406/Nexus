import { useEffect, useMemo, useState } from 'react';
import type { Asset } from '../../store/db';
import { usePortfolio } from '../../store/PortfolioContext';
import { fetchBankRates } from '../../lib/api';
import { workOut } from '../../lib/averageCost';
import type { Input } from '../../lib/averageCost';
import { dayOf } from '../../lib/dailyTotals';
import { changeTrades, findBankRates, needsRate } from '../../lib/trades';
import type { TaxPool, Trade, TradeChange, TradePeriod } from '../../lib/trades';
import { useSources } from '../sources/useSources';

const NO_TRADES: Trade[] = [];
const NO_PERIODS: TradePeriod[] = [];
const NO_POOLS: TaxPool[] = [];
const NO_ASSETS: Asset[] = [];

/** Everything the average cost is worked out from. Only holdings that are saved count, not what a connection brings in. */
export function useTaxInput(): Input {
  const { trades = NO_TRADES, tradePeriods: periods = NO_PERIODS, taxPools: pools = NO_POOLS, savedAssets: assets = NO_ASSETS } = usePortfolio();
  const { people, personFor } = useSources();
  const today = dayOf(Date.now(), 'CAD');
  // personFor is new on every render, and says something else only when the people do.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => ({ trades, periods, pools, assets, personOf: (owner: string) => personFor(owner).name, today }), [trades, periods, pools, assets, people, today]);
}

export function useAverageCost() {
  const input = useTaxInput();
  const result = useMemo(() => workOut(input), [input]);
  return { input, result };
}

/** What would be there after a change, and after the holdings it comes with. */
export function inputAfter(input: Input, change: TradeChange, assets: Asset[] = input.assets): Input {
  const { next } = changeTrades({ trades: input.trades, tradePeriods: input.periods, taxPools: input.pools }, change);
  return { ...input, trades: next.trades ?? [], periods: next.tradePeriods ?? [], pools: next.taxPools ?? [], assets };
}

export type RateState = 'none' | 'looking' | 'missing' | 'done';

/** The same change with the Bank of Canada's rate of each day. Without them it can be saved all the same, and the page asks again. */
export function useBankRates(change: TradeChange | undefined): { change: TradeChange | undefined; state: RateState } {
  const [found, setFound] = useState<{ key: string; rates: Map<string, Pick<Trade, 'rate' | 'rateDay'>> } | null>(null);
  const missing = [...(change?.add ?? []), ...(change?.replace ?? [])].filter(needsRate);
  const key = missing.map(({ id, day }) => `${id}@${day}`).join();
  useEffect(() => {
    if (!key) return undefined;
    let isGone = false;
    void findBankRates(missing, fetchBankRates).catch(() => missing).then((trades) => {
      if (!isGone) setFound({ key, rates: new Map(trades.filter(({ rate }) => rate).map(({ id, rate, rateDay }) => [id, { rate, ...(rateDay ? { rateDay } : {}) }])) });
    });
    return () => { isGone = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const rates = found?.key === key ? found.rates : null;
  const withRate = (trade: Trade) => (needsRate(trade) && rates?.has(trade.id) ? { ...trade, ...rates.get(trade.id) } : trade);
  const next = change && rates ? { ...change, ...(change.add ? { add: change.add.map(withRate) } : {}), ...(change.replace ? { replace: change.replace.map(withRate) } : {}) } : change;
  return { change: next, state: !key ? 'none' : !rates ? 'looking' : rates.size < missing.length ? 'missing' : 'done' };
}
