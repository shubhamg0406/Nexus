import React from 'react';
import { ChevronRight } from 'lucide-react';
import type { Household } from '../view/useHousehold';
import { useNumberChecks } from './useNumberChecks';

/** One line on Home. Nothing at all when every number looks fine. */
export function NumbersLine({ household, onOpen }: { household: Household; onOpen: () => void }) {
  const { open } = useNumberChecks(household);
  if (open.length === 0) return null;
  return (
    <button type="button" onClick={onOpen} className="mt-2 flex min-h-11 w-full items-center gap-1 px-1 text-left font-semibold text-ink hover:underline">
      {open.length === 1 ? '1 number to check' : `${open.length} numbers to check`}<ChevronRight aria-hidden className="h-4 w-4 shrink-0" />
    </button>
  );
}
