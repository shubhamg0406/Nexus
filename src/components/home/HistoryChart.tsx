import React, { useState } from 'react';
import { spokenMoney } from '../../lib/money';
import type { DisplayCurrency } from '../../lib/portfolioMetrics';
import type { Point } from '../../lib/history';
import { DAYS_FOR_CHART } from '../../lib/history';
import { Amount, Choice } from '../view/controls';

const [WIDTH, HEIGHT] = [600, 150];
const DAY = 86_400_000;
const RANGES = [{ value: '1M', label: '1M', spoken: '1 month', days: 31 }, { value: '3M', label: '3M', spoken: '3 months', days: 92 }, { value: '1Y', label: '1Y', spoken: '1 year', days: 366 }];
const nameDay = (at: number) => new Date(at).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', ...(new Date(at).getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });

/** Straight lines between the days that were saved. Pointing at it, a touch or the arrow keys read one day. */
export function HistoryChart({ points: all, currency }: { points: Point[]; currency: DisplayCurrency }) {
  const [range, setRange] = useState('All');
  const inRange = (days: number) => all.filter(({ at }) => at >= all[all.length - 1].at - days * DAY);
  // Only what leaves something out and still has enough days.
  const ranges = RANGES.filter(({ days }) => inRange(days).length < all.length && inRange(days).length >= DAYS_FOR_CHART);
  const points = inRange(ranges.find(({ value }) => value === range)?.days ?? Infinity);
  const [picked, setPicked] = useState<number | null>(null);
  const [first, last] = [points[0], points[points.length - 1]];
  const values = points.map(({ value }) => value);
  const low = Math.min(...values);
  const spread = Math.max(...values) - low || 1;
  const x = ({ at }: Point) => ((at - first.at) / (last.at - first.at)) * WIDTH;
  const y = ({ value }: Point) => HEIGHT - 8 - ((value - low) / spread) * (HEIGHT - 20);
  const line = points.map((point) => `${x(point).toFixed(1)},${y(point).toFixed(1)}`).join(' ');
  const point = picked === null ? null : points[Math.min(picked, points.length - 1)];

  const pickNearest = (event: React.PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const at = first.at + ((event.clientX - box.left) / box.width) * (last.at - first.at);
    setPicked(points.reduce((best, { at: other }, index) => (Math.abs(other - at) < Math.abs(points[best].at - at) ? index : best), 0));
  };
  const onKey = (event: React.KeyboardEvent) => {
    const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
    if (!step) return;
    event.preventDefault();
    setPicked(Math.max(0, Math.min(points.length - 1, (picked ?? points.length - 1) + step)));
  };

  return (
    <div className="mt-4 lg:mt-0">
      <div
        role="slider" tabIndex={0} aria-label="Net worth by day" aria-valuemin={0} aria-valuemax={points.length - 1} aria-valuenow={picked ?? points.length - 1}
        aria-valuetext={point ? `${nameDay(point.at)}, ${spokenMoney(point.value, currency)}` : `From ${spokenMoney(first.value, currency)} on ${nameDay(first.at)} to ${spokenMoney(last.value, currency)} today`}
        className="relative touch-pan-y rounded-part" onPointerMove={pickNearest} onPointerDown={pickNearest} onPointerLeave={({ pointerType }) => { if (pointerType === 'mouse') setPicked(null); }} onKeyDown={onKey} onBlur={() => setPicked(null)}
      >
        <svg aria-hidden viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" className="block h-[116px] w-full sm:h-[150px] lg:h-[190px]">
          <polygon points={`0,${HEIGHT} ${line} ${WIDTH},${HEIGHT}`} className="fill-soft" />
          <polyline points={line} fill="none" strokeWidth={2.5} vectorEffect="non-scaling-stroke" strokeLinejoin="round" className="stroke-link" />
        </svg>
        {point && (
          <>
            <span aria-hidden className="absolute inset-y-0 w-px bg-mute" style={{ left: `${(x(point) / WIDTH) * 100}%` }} />
            <span aria-hidden className="absolute -ml-[5px] -mt-[5px] h-2.5 w-2.5 rounded-full border-2 border-page bg-link" style={{ left: `${(x(point) / WIDTH) * 100}%`, top: `${(y(point) / HEIGHT) * 100}%` }} />
          </>
        )}
      </div>
      <p aria-hidden className="mt-1 flex justify-between text-sm text-mute">
        {point ? <span className="text-ink">{nameDay(point.at)}, <Amount value={point.value} currency={currency} /></span> : <><span>{nameDay(first.at)}, <Amount value={first.value} currency={currency} /></span><span>Today, <Amount value={last.value} currency={currency} /></span></>}
      </p>
      {ranges.length > 0 && <Choice className="mt-2" label="Days shown" options={[...ranges, { value: 'All', label: 'All', spoken: 'All days' }]} value={ranges.some(({ value }) => value === range) ? range : 'All'} onChange={(next) => { setRange(next); setPicked(null); }} />}
    </div>
  );
}
