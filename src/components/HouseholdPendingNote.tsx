import React from 'react';
import { Users } from 'lucide-react';

/** Explains why a member's connected accounts are missing from the household's totals. */
export function HouseholdPendingNote({ emails = [] }: { emails?: string[] }) {
  if (emails.length === 0) return null;
  const names = new Intl.ListFormat('en', { type: 'conjunction' }).format(emails);
  return (
    <div role="note" className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-900/40 dark:bg-amber-950/20 dark:text-amber-200">
      <Users className="mt-0.5 h-4 w-4 shrink-0" />
      <p className="min-w-0 break-words">
        Waiting for {names} to open this portfolio in Nexus. Until then, any Upstox or Splitwise balances they connected are not included.
      </p>
    </div>
  );
}
