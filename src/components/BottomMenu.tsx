import React from 'react';
import { FileText, FolderSync, LayoutDashboard, Plus, Settings } from 'lucide-react';
import { cn } from '../lib/utils';

interface BottomMenuProps {
  view: string;
  onOverview: () => void;
  onHoldings: () => void;
  onAdd: () => void;
  onSources: () => void;
  onSettings: () => void;
}

/** The menu on a phone, within reach of a thumb. */
export function BottomMenu({ view, onOverview, onHoldings, onAdd, onSources, onSettings }: BottomMenuProps) {
  const item = (name: string, label: string, icon: React.ReactNode, onPress: () => void) => (
    <button type="button" aria-current={view === name ? 'page' : undefined} onClick={() => { onPress(); window.scrollTo(0, 0); }} className={cn('flex min-h-12 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-lg text-[13px]', view === name ? 'font-semibold text-link' : 'text-mute')}>
      {icon}{label}
    </button>
  );
  return (
    <nav aria-label="Menu" className="fixed inset-x-0 bottom-0 z-20 flex items-center gap-0.5 border-t border-line bg-card px-1 pb-[calc(0.375rem+env(safe-area-inset-bottom))] pt-1.5 md:hidden">
      {item('dashboard', 'Overview', <LayoutDashboard aria-hidden className="h-5 w-5" />, onOverview)}
      {item('assets', 'Holdings', <FileText aria-hidden className="h-5 w-5" />, onHoldings)}
      <button type="button" onClick={onAdd} aria-label="Add holding" className="mx-1 flex h-12 w-14 shrink-0 items-center justify-center rounded-xl bg-action text-white"><Plus aria-hidden className="h-6 w-6" /></button>
      {item('sources', 'Sources', <FolderSync aria-hidden className="h-5 w-5" />, onSources)}
      {item('settings', 'Settings', <Settings aria-hidden className="h-5 w-5" />, onSettings)}
    </nav>
  );
}
