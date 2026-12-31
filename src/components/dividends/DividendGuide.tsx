import React from 'react';
import type { SourceMethod } from '../../lib/platforms';
import { Steps } from '../sources/parts';

const CONNECTION = [
  'On a computer, log in to the **Client Portal**, open **Reporting**, then **Flex Queries**, and edit the query called Nexus.',
  'Add the sections **Cash Transactions**, **Trades**, **Corporate Actions** and **Transfers**, with every field ticked. For Trades, also tick **Execution**.',
  'Choose **Last 365 Calendar Days** as the period and save. Then refresh here.',
];
const STATEMENT = ['When you download the **Activity** statement, choose the whole year instead of the latest day. For the average cost for tax, also download the earlier years, one file each.'];
const ACTIVITY = [
  'On a computer, log in at **wealthsimple.com** and open **Activity**.',
  'Download it as **CSV**, from January 1 of last year to today. For the average cost for tax, start with your first purchase.',
  'Upload that file here too, in the same place as the holdings report.',
];

export const hasDividendGuide = (platformId: string) => platformId === 'ibkr' || platformId === 'wealthsimple';

/** Optional, so it stays folded until somebody wants it. */
export function DividendGuide({ platformId, method, title = 'Get dividends, purchases and sales too (optional)' }: { platformId: string; method: SourceMethod; title?: string }) {
  if (!hasDividendGuide(platformId)) return null;
  return (
    <details className="rounded-control border border-line bg-card px-4">
      <summary className="min-h-11 cursor-pointer py-2.5 font-medium text-link">{title}</summary>
      <div className="pb-4 pt-1">
        <Steps steps={platformId === 'wealthsimple' ? ACTIVITY : method === 'direct' ? CONNECTION : STATEMENT} />
        <p className="mt-3 text-sm text-mute">Names of menus can differ slightly in your account.</p>
      </div>
    </details>
  );
}
