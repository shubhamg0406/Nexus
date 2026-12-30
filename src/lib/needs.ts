import type { Asset } from '../store/db';
import type { Valued } from './figures';
import type { SourceRow } from './sources';

export interface Need {
  id: string;
  title: string;
  detail: string;
  action: string;
  opens: 'sources' | 'prices';
}

const listNames = (names: string[]) => (names.length <= 2 ? names.join(' and ') : `${names[0]} and ${names.length - 1} more`);

/** What only a person can do, most urgent first. Each thing is named once. */
export function listNeeds({ due, nameOf, attention, oldBalances }: { due: SourceRow[]; nameOf: (owner: string) => string; attention: Asset[]; oldBalances: Valued[] }): Need[] {
  const needs: Need[] = due.map((row) => {
    const name = row.platform.id ? row.platform.name : 'other holdings';
    const isEnding = row.headline.startsWith('Access');
    const title = row.platform.directId === 'upstox' && row.method === 'direct' ? `Sign in to ${name}` : `${isEnding ? 'Renew' : 'Update'} ${name}`;
    return { id: row.key, title, detail: `${nameOf(row.owner)}. ${row.headline}`, action: isEnding ? 'Renew' : 'Update', opens: 'sources' };
  });
  if (attention.length) {
    needs.push({ id: 'prices', title: attention.length === 1 ? 'Fix 1 price' : `Fix ${attention.length} prices`, detail: listNames(attention.map(({ name }) => name)), action: 'Review', opens: 'prices' });
  }
  const covered = new Set(due.flatMap(({ holdings }) => holdings.map(({ id }) => id)));
  const others = oldBalances.filter(({ asset }) => !covered.has(asset.id) && !asset.sourceManaged);
  if (others.length) {
    needs.push({ id: 'balances', title: others.length === 1 ? 'Check 1 balance' : `Check ${others.length} balances`, detail: listNames(others.map(({ asset }) => asset.name)), action: 'Update', opens: 'sources' });
  }
  return needs;
}
