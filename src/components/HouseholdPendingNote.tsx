import React from 'react';
import { Users } from 'lucide-react';

/** Explains why a member's connected accounts are missing from the household's totals. */
export function HouseholdPendingNote({ emails = [] }: { emails?: string[] }) {
  if (emails.length === 0) return null;
  const names = new Intl.ListFormat('en', { type: 'conjunction' }).format(emails);
  return (
    <div role="note" className="flex items-start gap-2 rounded-control border border-warn/40 bg-warn-soft px-4 py-3 text-sm text-warn">
      <Users className="mt-0.5 h-4 w-4 shrink-0" />
      <p className="min-w-0 break-words">
        Waiting for {names} to open this portfolio in Nexus. Until then, any Upstox or Splitwise balances they connected are not included.
      </p>
    </div>
  );
}
