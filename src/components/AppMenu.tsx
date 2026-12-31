import React from 'react';
import { Home, List, RefreshCw, Settings } from 'lucide-react';
import { listPlaces } from '../lib/freshness';
import { cn } from '../lib/utils';
import { useSources } from './sources/useSources';

export type Page = 'dashboard' | 'assets' | 'sources' | 'settings';
const PAGES: Array<{ page: Page; label: string; icon: typeof Home }> = [
  { page: 'dashboard', label: 'Home', icon: Home }, { page: 'assets', label: 'Holdings', icon: List }, { page: 'sources', label: 'Update', icon: RefreshCw }, { page: 'settings', label: 'Settings', icon: Settings },
];

/** The four pages: along the bottom on a phone, down the side on a computer. */
export function AppMenu({ current, onOpen }: { current: string; onOpen: (page: Page) => void }) {
  const { rows, isWaiting } = useSources();
  const due = listPlaces(rows.filter((row) => row.state === 'due' && !isWaiting(row))).length;
  return (
    <nav aria-label="Primary" className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-4 gap-1 border-t border-line bg-card px-2 lg:look-menu pt-1.5 pb-[calc(0.5rem+env(safe-area-inset-bottom))] lg:inset-y-0 lg:right-auto lg:flex lg:w-[214px] lg:flex-col lg:justify-start lg:gap-1 lg:border-r lg:border-t-0 lg:px-3.5 lg:py-6">
      <p aria-hidden className="hidden px-3.5 pb-3.5 text-[19px] font-title text-ink lg:block">Nexus</p>
      {PAGES.map(({ page, label, icon: Icon }) => {
        const isOn = page === current;
        return (
          <button
            key={page} type="button" aria-current={isOn ? 'page' : undefined} onClick={() => onOpen(page)}
            className={cn('relative flex min-h-12 min-w-0 flex-col items-center justify-center gap-0.5 rounded-part text-[13px] leading-tight lg:flex-row lg:justify-start lg:gap-3 lg:px-3.5 lg:text-base', isOn ? 'font-title text-link lg:bg-soft' : 'font-medium text-mute hover:text-ink')}
          >
            <Icon aria-hidden className="h-[21px] w-[21px] shrink-0" strokeWidth={isOn ? 2.3 : 2} />
            {label}
            {page === 'sources' && due > 0 && <><span aria-hidden className="absolute left-1/2 top-0 ml-1.5 min-w-5 rounded-full bg-warn-soft px-1.5 text-center text-[13px] font-semibold text-warn lg:static lg:ml-auto">{due}</span><span className="sr-only">, {due} {due === 1 ? 'place needs' : 'places need'} an update</span></>}
          </button>
        );
      })}
    </nav>
  );
}
