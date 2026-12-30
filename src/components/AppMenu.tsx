import React from 'react';
import { listPlaces } from '../lib/freshness';
import { cn } from '../lib/utils';
import { useSources } from './sources/useSources';

export type Page = 'dashboard' | 'assets' | 'sources' | 'settings';
const PAGES: Array<{ page: Page; label: string }> = [{ page: 'dashboard', label: 'Home' }, { page: 'assets', label: 'Holdings' }, { page: 'sources', label: 'Update' }, { page: 'settings', label: 'Settings' }];

/** The four pages: along the bottom on a phone, down the side on a computer. */
export function AppMenu({ current, onOpen }: { current: string; onOpen: (page: Page) => void }) {
  const { rows, isWaiting } = useSources();
  const due = listPlaces(rows.filter((row) => row.state === 'due' && !isWaiting(row))).length;
  return (
    <nav aria-label="Primary" className="fixed inset-x-0 bottom-0 z-20 flex justify-around border-t border-line bg-card px-1 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] lg:inset-y-0 lg:right-auto lg:w-[214px] lg:flex-col lg:justify-start lg:gap-1 lg:border-r lg:border-t-0 lg:px-3.5 lg:py-6">
      <p aria-hidden className="hidden px-3.5 pb-3.5 text-[19px] font-[680] lg:block">Nexus</p>
      {PAGES.map(({ page, label }) => {
        const isOn = page === current;
        return (
          <button
            key={page} type="button" aria-current={isOn ? 'page' : undefined} onClick={() => onOpen(page)}
            className={cn('min-h-12 rounded-[10px] px-3 text-left text-[15px] lg:px-3.5 lg:text-base', isOn ? 'font-[680] text-link lg:bg-soft' : 'font-medium text-mute hover:text-ink')}
          >
            {label}
            {page === 'sources' && due > 0 && <><span aria-hidden className="ml-1.5 inline-block min-w-5 rounded-full bg-warn-soft px-1.5 text-center text-[13px] font-semibold text-warn">{due}</span><span className="sr-only">, {due} {due === 1 ? 'place needs' : 'places need'} an update</span></>}
          </button>
        );
      })}
    </nav>
  );
}
