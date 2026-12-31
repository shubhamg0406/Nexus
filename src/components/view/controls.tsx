import React, { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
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

const SEGMENT = 'min-h-11 min-w-11 shrink-0 whitespace-nowrap rounded-part px-[7px] text-[15px] font-medium min-[380px]:px-[9px] sm:px-[11px]';
const SEGMENT_ON = 'bg-chosen text-ink shadow-raised';
const SEGMENT_OFF = 'text-mute hover:text-ink';

/** One of a few, shown side by side. */
export function Choice<T extends string>({ label, options, value, onChange, className }: { label: string; options: Array<{ value: T; label: string; spoken?: string }>; value: T; onChange: (value: T) => void; className?: string }) {
  return (
    <div role="group" aria-label={label} className={cn('inline-flex max-w-full overflow-x-auto rounded-control bg-track p-[3px]', className)}>
      {options.map((option) => (
        <button key={option.value} type="button" aria-label={option.spoken} aria-pressed={option.value === value} onClick={() => onChange(option.value)} className={cn(SEGMENT, option.value === value ? SEGMENT_ON : SEGMENT_OFF)}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

const SELECT = 'h-[50px] shrink-0 rounded-control border border-field bg-card px-3 text-[15px] font-medium';
export const EVERYONE = 'Everyone';

/** Every name side by side, or a menu beside Everyone when they do not fit. */
function PersonChoice({ people, value, onChange }: { key?: React.Key; people: string[]; value: string; onChange: (person: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const needed = useRef(0);
  const [isTight, setIsTight] = useState(people.length > 5);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element || people.length > 5) return;
    const fit = () => {
      needed.current = Math.max(needed.current, element.querySelector('[role=group]')?.scrollWidth ?? 0);
      setIsTight(needed.current > element.clientWidth);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => observer.disconnect();
  }, [people.length]);
  return (
    <div ref={box} className="min-w-0 flex-1">
      {isTight ? (
        <div className="inline-flex max-w-full rounded-control bg-track p-[3px]">
          <button type="button" aria-pressed={value === EVERYONE} onClick={() => onChange(EVERYONE)} className={cn(SEGMENT, value === EVERYONE ? SEGMENT_ON : SEGMENT_OFF)}>{EVERYONE}</button>
          <select aria-label="One person" className={cn('h-11 min-w-0 rounded-part px-2 text-[15px] font-medium', value === EVERYONE ? 'bg-transparent text-mute' : SEGMENT_ON)} value={value} onChange={(event) => onChange(event.target.value)}>
            <option value={EVERYONE} hidden>One person</option>
            {people.map((name) => <option key={name}>{name}</option>)}
          </select>
        </div>
      ) : <Choice label="Person" options={[EVERYONE, ...people].map((name) => ({ value: name, label: name }))} value={value} onChange={onChange} />}
    </div>
  );
}

/** Whose holdings, and in which currency. The same on Home and Holdings. */
export function PersonAndCurrency({ people, person, onPerson, currency, onCurrency }: { people: string[]; person: string; onPerson: (person: string) => void; currency: DisplayCurrency; /** Left out where only one currency makes sense. */ onCurrency?: (currency: DisplayCurrency) => void }) {
  return (
    <div className="flex items-center justify-between gap-2.5">
      {people.length > 1 && <PersonChoice key={people.join()} people={people} value={person} onChange={onPerson} />}
      {onCurrency && <select aria-label="Currency" className={SELECT} value={currency} onChange={(event) => onCurrency(event.target.value as DisplayCurrency)}>{['CAD', 'USD', 'INR'].map((name) => <option key={name}>{name}</option>)}</select>}
    </div>
  );
}

export const toneOf = (value: number | null) => (value === null || !Number.isFinite(value) || Math.abs(value) < 0.005 ? '' : value > 0 ? 'text-gain' : 'text-loss');
export const LINK = 'min-h-11 text-left font-semibold text-link hover:underline';
export const CARD = 'rounded-box border border-line bg-card';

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
