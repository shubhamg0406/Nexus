import { useSyncExternalStore } from 'react';
import { useHiddenAmounts } from '../../lib/hideAmounts';
import { change, money, percent } from '../../lib/money';
import type { DisplayCurrency } from '../../lib/portfolioMetrics';
import { cn } from '../../lib/utils';

export function useMedia(query: string) {
  return useSyncExternalStore((onChange) => {
    const media = window.matchMedia(query);
    media.addEventListener?.('change', onChange);
    return () => media.removeEventListener?.('change', onChange);
  }, () => window.matchMedia(query).matches);
}
/** Room for the menu at the side, and for a table. */
export const useIsWide = () => useMedia('(min-width: 1024px)');

/** One of a few, shown side by side. */
export function Choice<T extends string>({ label, options, value, onChange, className }: { label: string; options: Array<{ value: T; label: string }>; value: T; onChange: (value: T) => void; className?: string }) {
  return (
    <div role="group" aria-label={label} className={cn('inline-flex max-w-full overflow-x-auto rounded-xl bg-track p-[3px]', className)}>
      {options.map((option) => (
        <button key={option.value} type="button" aria-pressed={option.value === value} onClick={() => onChange(option.value)} className={cn('min-h-11 shrink-0 whitespace-nowrap rounded-[9px] px-[11px] text-[15px] font-medium sm:px-3.5', option.value === value ? 'bg-card text-ink shadow-sm' : 'text-mute hover:text-ink')}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

const SELECT = 'h-[50px] shrink-0 rounded-xl border border-line bg-card px-3 text-[15px] font-medium';
export const EVERYONE = 'Everyone';

/** Whose holdings, and in which currency. The same on Home and Holdings. */
export function PersonAndCurrency({ people, person, onPerson, currency, onCurrency }: { people: string[]; person: string; onPerson: (person: string) => void; currency: DisplayCurrency; onCurrency: (currency: DisplayCurrency) => void }) {
  const options = [EVERYONE, ...people];
  return (
    <div className="flex items-center gap-2.5">
      {people.length > 4 ? (
        <select aria-label="Person" className={cn(SELECT, 'min-w-0 shrink')} value={person} onChange={(event) => onPerson(event.target.value)}>{options.map((name) => <option key={name}>{name}</option>)}</select>
      ) : people.length > 1 && <Choice className="min-w-0 shrink" label="Person" options={options.map((name) => ({ value: name, label: name }))} value={person} onChange={onPerson} />}
      <select aria-label="Currency" className={SELECT} value={currency} onChange={(event) => onCurrency(event.target.value as DisplayCurrency)}>{['CAD', 'USD', 'INR'].map((name) => <option key={name}>{name}</option>)}</select>
    </div>
  );
}

export const toneOf = (value: number | null) => (value === null || !Number.isFinite(value) || Math.abs(value) < 0.005 ? '' : value > 0 ? 'text-gain' : 'text-loss');
export const LINK = 'min-h-11 text-left font-semibold text-link hover:underline';
export const CARD = 'rounded-2xl border border-line bg-card';

/** An amount, or dots that say nothing about its size. */
export function Amount({ value, currency, digits }: { value: number; currency: DisplayCurrency; digits?: 0 | 2 }) {
  const isHidden = useHiddenAmounts() && Number.isFinite(value);
  return isHidden ? <><span aria-hidden>{money(value, currency)}</span><span className="sr-only">amount hidden</span></> : <>{money(value, currency, digits)}</>;
}

/** A gain or a loss: an arrow and a sign as well as a colour. */
export function Change({ value, currency, digits, rate, className }: { value: number; currency: DisplayCurrency; digits?: 0 | 2; rate?: number | null; className?: string }) {
  const isHidden = useHiddenAmounts() && Number.isFinite(value);
  const tone = toneOf(value);
  const word = tone === 'text-gain' ? 'up' : 'down';
  return (
    <span className={cn(tone, className)}>
      {tone && <span aria-hidden className="mr-1 text-[0.75em]">{word === 'up' ? '▲' : '▼'}</span>}
      {isHidden ? <><span aria-hidden>{money(value, currency)}</span><span className="sr-only">{tone && `${word}, `}amount hidden</span></> : change(value, currency, digits)}
      {rate !== undefined && rate !== null && Number.isFinite(rate) && ` (${percent(rate)})`}
    </span>
  );
}
