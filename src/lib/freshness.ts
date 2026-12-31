import type { Valued } from './figures';
import { getMarket, getMarketDate } from './marketCalendar';
import type { SourceRow } from './sources';

const DAY = 86_400_000;
/** Of the largest part. A small holding with an old price is not worth a warning on Home. */
const IMPORTANT = 0.01;

const isPriced = ({ price }: Valued) => price.state !== 'manual' && price.state !== 'synced';
export const hasOldPrice = ({ price }: Valued) => price.state === 'older' || price.state === 'attention';

const dateOf = ({ asset }: Valued) => getMarketDate(getMarket(asset), asset.priceAsOf!);
const nameDate = (date: string, now: number) => {
  const day = new Date(`${date}T12:00:00`);
  const days = Math.round((new Date(now).setHours(12, 0, 0, 0) - day.getTime()) / DAY);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  return day.toLocaleDateString('en-CA', { month: 'short', day: 'numeric', ...(day.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }) });
};

/** From the dates of the prices themselves, not from when Nexus last looked. Empty without a listed holding. */
export function describePrices(holdings: Valued[], now = Date.now()): { text: string; old: number } {
  const size = holdings.reduce((sum, { value }) => sum + (Number.isFinite(value) ? Math.abs(value) : 0), 0);
  const priced = holdings.filter(isPriced);
  if (!priced.length) return { text: '', old: 0 };
  const old = priced.filter((holding) => hasOldPrice(holding) && !(Math.abs(holding.value) < size * IMPORTANT));
  if (old.length) {
    const dates = old.filter(({ asset }) => asset.priceAsOf != null).map(dateOf).sort();
    const oldest = dates.length ? `, the oldest from ${nameDate(dates[0], now)}` : '';
    return { text: old.length === 1 ? `1 price is out of date${dates.length ? `, from ${nameDate(dates[0], now)}` : ''}` : `${old.length} prices are out of date${oldest}`, old: old.length };
  }
  const dates = [...new Set(priced.filter((holding) => !hasOldPrice(holding) && holding.asset.priceAsOf != null).map(dateOf))].sort();
  if (!dates.length) return { text: 'No price has a date yet', old: 0 };
  const [first, last] = [nameDate(dates[0], now), nameDate(dates.at(-1)!, now)];
  // Markets close on different days, so two dates can both be the latest.
  return { text: first === last ? `Prices are from ${first}` : `Prices are from ${first} and ${last}`, old: 0 };
}

export const describeAge = (at: number | null, now = Date.now()) => {
  if (at === null) return 'date not known';
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / DAY);
  if (days <= 0) return 'updated today';
  if (days === 1) return 'updated yesterday';
  if (days < 60) return `updated ${days} days ago`;
  if (days < 365) return `updated ${Math.round(days / 30)} months ago`;
  return days < 700 ? 'updated a year ago' : `updated ${Math.round(days / 365)} years ago`;
};

/** Each platform once, however many people have an account there. */
export const listPlaces = (rows: SourceRow[]) => [...new Set(rows.map(({ platform }) => (platform.id ? platform.name : 'Other holdings')))];

export function describePlaces(places: string[]) {
  if (!places.length) return 'Everything else is up to date';
  const names = places.length <= 3 ? places.join(', ').replace(/, ([^,]*)$/, ' and $1') : `${places.slice(0, 2).join(', ')} and ${places.length - 2} more`;
  return `${places.length} ${places.length === 1 ? 'place needs' : 'places need'} an update: ${names}`;
}
