import React, { useState } from 'react';
import { usePortfolio } from '../../store/PortfolioContext';
import { AVERAGE_COST_ID, BACKUP_ID, describeDay, findPerson, hasNewerUpdate, listRestorePoints, RESTORE_DAYS, SPREADSHEET_ID } from '../../lib/sources';
import type { Person, RestorePoint } from '../../lib/sources';
import { messageOf, Panel, PlainButton } from './parts';

const DAY = 86_400_000;
const FIRST = 5;

/** What was updated in the last 30 days, by anyone in the portfolio, with a way back. */
export function RecentUpdates({ people, onNote }: { people: Person[]; onNote: (note: string) => void }) {
  const { restorePoints, undoHoldingsUpdate } = usePortfolio();
  const [busyId, setBusyId] = useState('');
  const [isAll, setIsAll] = useState(false);
  const points = [...listRestorePoints(restorePoints)].reverse();
  if (points.length === 0) return null;

  const takeBack = async (point: RestorePoint) => {
    setBusyId(point.undo.updateId);
    onNote('');
    try {
      const kept = await undoHoldingsUpdate(point.undo);
      onNote(`Undone. Your holdings are back as they were${kept > 0 ? `, except ${kept} you edited since` : ''}.`);
    } catch (failure) {
      onNote(messageOf(failure));
    } finally {
      setBusyId('');
    }
  };
  const nameOf = ({ undo: { source, otherSources = [] } }: RestorePoint) => (source.platformId === SPREADSHEET_ID
    ? 'My spreadsheet'
    : source.platformId === BACKUP_ID ? 'Backup'
    : source.platformId === AVERAGE_COST_ID ? 'Average cost for tax'
    : `${source.platformName || 'Other holdings'}, ${[source, ...otherSources.map((other) => other.source)].map(({ owner }) => findPerson(people, owner)?.name ?? owner).join(' and ')}`);

  return (
    <Panel title="Recent updates">
      {(isAll ? points : points.slice(0, FIRST)).map((point) => (
        <div key={point.undo.updateId} className="flex items-center justify-between gap-4 px-4 py-3">
          <div className="min-w-0">
            <p className="break-words"><span className="font-semibold">{nameOf(point)}</span> {point.summary}</p>
            <p className="text-sm text-mute">{describeDay(point.at, Date.now())}. {hasNewerUpdate(restorePoints, point.undo) ? 'To undo this, undo the newer updates first.' : `Undo until ${describeDay(point.at + RESTORE_DAYS * DAY, Date.now())}.`}</p>
          </div>
          {!hasNewerUpdate(restorePoints, point.undo) && <PlainButton className="w-28 shrink-0 px-2" disabled={busyId !== ''} onClick={() => void takeBack(point)} aria-label={`Undo ${nameOf(point)}: ${point.summary}`}>{busyId === point.undo.updateId ? 'Wait…' : 'Undo'}</PlainButton>}
        </div>
      ))}
      {!isAll && points.length > FIRST && <button type="button" onClick={() => setIsAll(true)} className="min-h-11 w-full px-4 text-left text-sm font-medium text-link hover:underline">Show all {points.length}</button>}
    </Panel>
  );
}
