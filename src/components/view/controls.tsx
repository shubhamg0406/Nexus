import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ChevronDown } from 'lucide-react';
import type { DisplayCurrency } from '../../lib/portfolioMetrics';
import { cn } from '../../lib/utils';

export function useMedia(query: string) {
  return useSyncExternalStore((onChange) => {
    const media = window.matchMedia(query);
    media.addEventListener?.('change', onChange);
    return () => media.removeEventListener?.('change', onChange);
  }, () => window.matchMedia(query).matches);
}
export const useIsPhone = () => useMedia('(max-width: 767px)');

const BOX = 'inline-flex min-h-11 items-center gap-2 rounded-xl border bg-card px-4 text-base font-medium';

/** A button that opens a small panel under itself. Escape or a press elsewhere closes it. */
export function Menu({ label, name, isActive = false, align = 'left', children }: { key?: React.Key; label: string; name?: string; isActive?: boolean; align?: 'left' | 'right'; children: React.ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!isOpen) return;
    const onPress = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setIsOpen(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { setIsOpen(false); button.current?.focus(); } };
    document.addEventListener('pointerdown', onPress);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onPress); document.removeEventListener('keydown', onKey); };
  }, [isOpen]);
  return (
    <div ref={box} className="relative min-w-0">
      <button ref={button} type="button" aria-expanded={isOpen} aria-label={name} onClick={() => setIsOpen(!isOpen)} className={cn(BOX, 'max-w-full', isActive ? 'border-action bg-soft text-link' : 'border-line')}>
        <span className="truncate">{label}</span><ChevronDown aria-hidden className="h-4 w-4 shrink-0 text-mute" />
      </button>
      {isOpen && (
        <div className={cn('absolute top-full z-30 mt-1 max-h-[60vh] w-72 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-xl border border-line bg-card p-2 shadow-lg', align === 'right' ? 'right-0' : 'left-0')}>{children}</div>
      )}
    </div>
  );
}

export function Checks({ options, chosen, onChange }: { options: string[]; chosen: string[]; onChange: (chosen: string[]) => void }) {
  return (
    <>
      {options.map((option) => (
        <label key={option} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 hover:bg-page">
          <input type="checkbox" className="h-5 w-5 shrink-0 accent-action" checked={chosen.includes(option)} onChange={(event) => onChange(event.target.checked ? [...chosen, option] : chosen.filter((other) => other !== option))} />
          <span className="min-w-0 break-words">{option}</span>
        </label>
      ))}
    </>
  );
}

/** One of a few, shown side by side. */
export function Choice<T extends string>({ label, options, value, onChange, className }: { label: string; options: Array<{ value: T; label: string }>; value: T; onChange: (value: T) => void; className?: string }) {
  return (
    <div role="group" aria-label={label} className={cn('inline-flex max-w-full overflow-x-auto rounded-xl bg-track p-0.5', className)}>
      {options.map((option) => (
        <button key={option.value} type="button" aria-pressed={option.value === value} onClick={() => onChange(option.value)} className={cn('min-h-10 shrink-0 rounded-[10px] px-3 text-[15px] font-medium', option.value === value ? 'bg-card text-ink shadow-sm' : 'text-mute hover:text-ink')}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

const CURRENCIES = (['CAD', 'USD', 'INR'] as const).map((value) => ({ value, label: value }));
export function CurrencyChoice({ value, onChange }: { value: DisplayCurrency; onChange: (value: DisplayCurrency) => void }) {
  return <Choice<DisplayCurrency> label="Currency" options={CURRENCIES} value={value} onChange={onChange} />;
}

export function namePeople(chosen: string[], everyone: string[]) {
  if (!chosen.length || everyone.every((name) => chosen.includes(name))) return 'Everyone';
  return chosen.length <= 2 ? chosen.join(' and ') : `${chosen.length} people`;
}

export const toneOf = (value: number | null) => (value === null || !Number.isFinite(value) || Math.abs(value) < 0.005 ? '' : value > 0 ? 'text-gain' : 'text-loss');
export const LINK = 'min-h-11 text-left font-semibold text-link hover:underline';
export const CARD = 'rounded-2xl border border-line bg-card';
