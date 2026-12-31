import { useMemo } from 'react';
import { useAuth } from '../../store/AuthContext';
import { usePortfolio } from '../../store/PortfolioContext';
import { knownOwners } from '../../lib/householdFinance';
import { findPerson, listPeople, listSources } from '../../lib/sources';
import type { LiveConnection, Person, SourceRow } from '../../lib/sources';

/** Who is in the household, and where each person's holdings come from. */
export function useSources() {
  const { user } = useAuth();
  const { savedAssets, sources, householdFinance, householdFinancePreview, members, sharedIntegrationMembers, dividends, trades, taxPools } = usePortfolio();

  const known = useMemo(() => knownOwners({ assets: savedAssets, members, householdFinance, sources, dividends, trades, taxPools }), [savedAssets, members, householdFinance, sources, dividends, trades, taxPools]);
  const people = useMemo(() => listPeople(savedAssets, householdFinancePreview.people, members, [
    { email: user?.email ?? '', name: user?.displayName ?? '' },
  ], known), [savedAssets, householdFinancePreview.people, members, user?.email, user?.displayName, known]);
  const live = useMemo(() => sharedIntegrationMembers
    .filter(({ upstox }) => upstox.status.status !== 'disconnected')
    .map(({ member, upstox }): LiveConnection => ({
      platformId: 'upstox', owner: findPerson(people, member.label)?.label ?? findPerson(people, member.email)?.label ?? member.label,
      updatedAt: upstox.status.lastSyncAt, needsSignIn: upstox.status.status !== 'connected',
    })), [sharedIntegrationMembers, people]);
  const rows = useMemo(() => listSources({ assets: savedAssets, records: sources, live, people }), [savedAssets, sources, live, people]);

  const personFor = (owner: string): Person => findPerson(people, owner) ?? { label: owner, name: owner, aliases: [owner], hasHoldings: true };
  const isMe = (person: Person) => !person.memberEmail || person.memberEmail === user?.email?.toLowerCase();
  // Only the person whose account it is can sign in, so nobody else is asked to.
  const isWaiting = (row: SourceRow) => row.state === 'due' && row.method === 'direct' && !isMe(personFor(row.owner));
  return { people, live, rows, personFor, isMe, isWaiting };
}
