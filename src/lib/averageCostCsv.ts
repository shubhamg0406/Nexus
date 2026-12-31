import Papa from 'papaparse';
import { addUpYear } from './averageCost';
import type { Gain, Pool } from './averageCost';

const inDollars = (value: number | null | undefined) => (value === null || value === undefined ? '' : (value / 100).toFixed(2));
const exact = (value: number | null | undefined) => (value === null || value === undefined ? '' : Number(value.toFixed(6)));
/** A name out of a file must not become a formula in a spreadsheet. */
const toCsv = (fields: string[], data: Array<Array<string | number>>) => Papa.unparse({ fields, data }, { escapeFormulae: /^[=+@\t\r]/ });
const STATES = { done: 'Worked out', check: 'To check', open: 'Not complete' };
const reasonsOf = ({ reasons }: { reasons: Array<{ text: string }> }) => reasons.map(({ text }) => text).join(' ');

/** The sales of a year. A loss that waits for an answer has no result, and the last line says whether it is a total. */
export function salesCsv(gains: Gain[]) {
  const total = addUpYear(gains);
  const rows = gains.map((gain) => {
    const money = gain.state === 'open' ? null : gain.money;
    return [
      gain.person, gain.name, gain.security, gain.kind === 'capital' ? 'Return of capital above the cost' : 'Sale', gain.day, gain.trade.isTradeDay ? 'Trade date' : 'Settlement date', gain.trade.tradeDay ?? '', exact(gain.units),
      inDollars(gain.money?.proceeds), inDollars(gain.money?.fees), inDollars(gain.money?.cost), inDollars(gain.money?.before), inDollars(money?.denied), inDollars(money?.gain), STATES[gain.state], reasonsOf(gain),
    ];
  });
  const label = total.state === 'done' ? 'Total' : `Not a total: ${total.workedOut} of ${total.count} worked out`;
  return toCsv(
    ['Person', 'Name', 'Security', 'Kind', 'Day', 'Which day', 'Trade date', 'Units', 'Proceeds (CAD)', 'Selling fees (CAD)', 'Cost (CAD)', 'Before losses that are not allowed (CAD)', 'Loss not allowed (CAD)', 'Gain or loss (CAD)', 'State', 'What is open'],
    rows.length === 0 ? [] : [...rows, [label, '', '', '', '', '', '', '', inDollars(total.proceeds), inDollars(total.fees), inDollars(total.cost), '', inDollars(total.denied), inDollars(total.gain), STATES[total.state], '']],
  );
}

/** Every line behind the averages. */
export function workingCsv(pools: Pool[]) {
  return toCsv(
    ['Person', 'Name', 'Security', 'Day', 'Trade date', 'What', 'Units', 'Amount', 'Fee', 'Currency', 'Exchange rate', 'Day of the rate', 'Rate from', 'Change of the cost (CAD)', 'Units after', 'Total cost after (CAD)', 'Average cost (CAD)', 'Working', 'State', 'What is open'],
    pools.flatMap((pool) => pool.steps.map((step) => {
      const { trade } = step;
      const rate = trade && trade.currency !== 'CAD' && trade.amount !== undefined ? trade.rate : undefined;
      return [
        pool.person, pool.name, pool.security, step.day, trade?.tradeDay ?? '', step.what, exact(step.units), exact(trade?.amount), exact(trade?.fee), trade?.amount !== undefined ? trade.currency : '', rate ?? '', rate ? trade!.rateDay ?? trade!.day : '', rate ? (trade!.isRateTyped ? 'Typed by hand' : 'Bank of Canada') : '',
        inDollars(step.change), exact(step.unitsAfter), inDollars(step.costAfter), exact(step.average), step.detail ?? '', STATES[pool.state], reasonsOf(pool),
      ];
    })),
  );
}
