import React from 'react';
import { convertAmount } from '../../lib/portfolioMetrics';
import { usePortfolio } from '../../store/PortfolioContext';
import { ChevronLeft } from 'lucide-react';
import { cn } from '../../lib/utils';
import { Button } from '../ui/button';

interface PressProps {
  key?: React.Key;
  children?: React.ReactNode;
  className?: string;
  type?: 'button' | 'submit';
  disabled?: boolean;
  onClick?: () => void;
  'aria-label'?: string;
}

export const GREEN = 'bg-[#1f6f50] text-white hover:bg-[#185c43] dark:bg-[#1f6f50] dark:text-white dark:hover:bg-[#185c43]';

export function MainButton({ className, ...props }: PressProps) {
  return <Button className={cn('h-11 rounded-lg px-5', GREEN, className)} {...props} />;
}

export function PlainButton({ className, ...props }: PressProps) {
  return <Button variant="outline" className={cn('h-11 rounded-lg px-5', className)} {...props} />;
}

/** One step of an update: a way back, a title and the content in a narrow column. */
export function Step({ back, onBack, title, detail, children }: { back: string; onBack: () => void; title: string; detail?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-2xl">
      <button type="button" onClick={onBack} className="-ml-1 flex min-h-11 items-center gap-1 text-sm font-medium text-[#185c43] hover:underline dark:text-emerald-300">
        <ChevronLeft className="h-4 w-4" />{back}
      </button>
      <h2 className="mt-1 text-2xl font-bold tracking-tight">{title}</h2>
      {detail && <p className="mt-1 text-slate-500 dark:text-slate-400">{detail}</p>}
      <div className="mt-6 space-y-6">{children}</div>
    </div>
  );
}

export function Panel({ title, children, className }: { key?: React.Key; title?: string; children: React.ReactNode; className?: string }) {
  return (
    <section>
      {title && <h3 className="mb-2 font-semibold">{title}</h3>}
      <div className={cn('divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-[#151816]', className)}>{children}</div>
    </section>
  );
}

export function Notice({ children, tone = 'quiet', role }: { children: React.ReactNode; tone?: 'quiet' | 'warn'; role?: 'alert' | 'status' }) {
  return (
    <div role={role} className={cn('rounded-xl border px-4 py-3 text-sm', tone === 'warn'
      ? 'border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100'
      : 'border-slate-200 bg-white text-slate-600 dark:border-slate-800 dark:bg-[#151816] dark:text-slate-300')}
    >{children}</div>
  );
}

/** Two or more answers, none chosen at first. */
export function Answers<T extends string>({ label, options, value, onChange }: { label: string; options: Array<{ value: T; label: string }>; value: T | undefined; onChange: (value: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((option) => (
        <button
          key={option.value} type="button" role="radio" aria-checked={value === option.value} onClick={() => onChange(option.value)}
          className={cn('min-h-11 rounded-lg border px-4 py-2 text-left text-sm font-medium', value === option.value
            ? 'border-[#1f6f50] bg-[#e8f2ed] text-[#185c43] dark:bg-[#20372d] dark:text-emerald-200'
            : 'border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-900')}
        >{option.label}</button>
      ))}
    </div>
  );
}

export const FIELD = 'h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 sm:text-sm';

export function Field({ label, hint, children }: { key?: React.Key; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block text-slate-600 dark:text-slate-300">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">{hint}</span>}
    </label>
  );
}

/** Numbered steps, with `**bold**` for what to look for. */
export function Steps({ steps }: { steps: string[] }) {
  return (
    <ol className="space-y-4">
      {steps.map((step, index) => (
        <li key={step} className="flex gap-3">
          <span aria-hidden className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#e8f2ed] text-sm font-semibold text-[#185c43] dark:bg-[#20372d] dark:text-emerald-200">{index + 1}</span>
          <span className="pt-0.5">{step.split('**').map((part, position) => (position % 2 ? <strong key={position}>{part}</strong> : part))}</span>
        </li>
      ))}
    </ol>
  );
}

export const formatQuantity = (value: number) => value.toLocaleString('en-CA', { maximumFractionDigits: 6 });
/** "$" is Canadian; U.S. dollars are written US$. */
export const formatMoney = (value: number, currency: string) => value.toLocaleString('en-CA', { style: 'currency', currency });

/** What U.S. dollars are worth in Canadian ones, under the amount itself. */
export function CanadianValue({ value, currency }: { value: number; currency: string }) {
  const { rates } = usePortfolio();
  if (currency !== 'USD' || !value) return null;
  const canadian = convertAmount(value, 'USD', 'CAD', rates);
  return Number.isFinite(canadian) ? <p className="text-sm text-slate-500 dark:text-slate-400">{formatMoney(canadian, 'CAD')} CAD</p> : null;
}
export const messageOf = (error: unknown) => (error instanceof Error && error.message ? error.message : 'Something went wrong. Please try again.');
