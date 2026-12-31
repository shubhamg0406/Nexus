import React, { useState } from 'react';
import { spokenMoney } from '../../lib/money';
import type { DisplayCurrency } from '../../lib/portfolioMetrics';
import { cn } from '../../lib/utils';
import { Amount } from '../view/controls';

export const MONTHS = Array.from({ length: 12 }, (_, month) => new Date(2026, month, 1).toLocaleDateString('en-CA', { month: 'long' }));
/** Room for the bars, in pixels. */
const HEIGHT = 128;

/** One bar for each month. Pointing at it, a touch or the arrow keys read one month. */
export function MonthBars({ months, year, currency }: { months: number[]; year: string; currency: DisplayCurrency }) {
  const [picked, setPicked] = useState<number | null>(null);
  const top = Math.max(0, ...months);
  const bottom = Math.min(0, ...months);
  const scale = HEIGHT / (top - bottom || 1);
  const best = months.indexOf(top);
  const shown = picked ?? best;

  const pickNearest = (event: React.PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    setPicked(Math.max(0, Math.min(11, Math.floor(((event.clientX - box.left) / box.width) * 12))));
  };
  const onKey = (event: React.KeyboardEvent) => {
    const next = { ArrowLeft: shown - 1, ArrowRight: shown + 1, Home: 0, End: 11 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setPicked(Math.max(0, Math.min(11, next)));
  };

  return (
    <div>
      <p aria-hidden className="mb-3 text-[15px]"><span className="text-mute">{picked === null ? 'Most in ' : ''}{MONTHS[shown]}</span> <span className="font-semibold"><Amount value={months[shown]} currency={currency} digits={2} /></span></p>
      <div
        role="slider" tabIndex={0} aria-label={`Dividends by month in ${year}`} aria-valuemin={1} aria-valuemax={12} aria-valuenow={shown + 1} aria-valuetext={`${MONTHS[shown]}, ${spokenMoney(months[shown], currency)}`}
        className="touch-pan-y rounded-part" onPointerMove={pickNearest} onPointerDown={pickNearest} onPointerLeave={({ pointerType }) => { if (pointerType === 'mouse') setPicked(null); }} onKeyDown={onKey} onBlur={() => setPicked(null)}
      >
        <div aria-hidden className="relative grid grid-cols-12" style={{ height: HEIGHT }}>
          {months.map((value, month) => (
            <span key={MONTHS[month]} data-month={month + 1} className={cn('relative rounded-part', picked === month && 'bg-soft')}>
              {value !== 0 && (
                <span
                  className={cn('absolute left-1/2 w-[62%] max-w-6 -translate-x-1/2', value > 0 ? 'rounded-t-[4px] bg-link' : 'rounded-b-[4px] bg-loss')}
                  style={{ height: Math.max(2, Math.abs(value) * scale), ...(value > 0 ? { bottom: -bottom * scale } : { top: top * scale }) }}
                />
              )}
            </span>
          ))}
          <span className="absolute inset-x-0 h-px bg-field" style={{ bottom: -bottom * scale }} />
        </div>
        <div aria-hidden className="mt-1.5 grid grid-cols-12 text-center text-[13px] text-mute">{MONTHS.map((name, month) => <span key={name} className={cn(month === picked && 'font-semibold text-ink')}><span className="sm:hidden">{name[0]}</span><span className="hidden sm:inline">{name.slice(0, 3)}</span></span>)}</div>
      </div>
    </div>
  );
}
