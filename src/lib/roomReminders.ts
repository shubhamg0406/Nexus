import { calculateRoomSummary, FINANCIAL_ACCOUNT_TYPE_BY_CODE } from './householdFinance';
import type { ContributionRoomRecord, HouseholdFinanceState } from './householdFinance';

const DAY = 86_400_000;
const REMIND_DAYS = 45;

/** The last day that counts for this period. null where room simply carries on, as in a TFSA. */
export function deadlineOf({ programCode, periodKey }: Pick<ContributionRoomRecord, 'programCode' | 'periodKey'>): Date | null {
  const year = Number(periodKey.slice(0, 4));
  if (!year) return null;
  // The 60th day of the next year.
  if (programCode === 'CA_RRSP') return new Date(year + 1, 0, 60);
  if (programCode === 'CA_FHSA') return new Date(year, 11, 31);
  if (programCode.startsWith('IN_')) return new Date(year + 1, 2, 31);
  return null;
}

/** Room that somebody entered and that is about to run out of time. */
export function listRoomReminders(finance: HouseholdFinanceState, now = Date.now()) {
  return finance.roomRecords.flatMap((record) => {
    const deadline = deadlineOf(record);
    const person = finance.people.find(({ id }) => id === record.personId);
    const remaining = calculateRoomSummary(record, finance.contributionEvents)?.remaining ?? 0;
    const left = deadline ? deadline.getTime() + DAY - now : -1;
    if (!deadline || !person || remaining <= 0 || left <= 0 || left > REMIND_DAYS * DAY) return [];
    return [{ id: record.id, owner: person.sourceOwnerLabel, name: person.displayName, program: FINANCIAL_ACCOUNT_TYPE_BY_CODE.get(record.programCode)?.label ?? record.programCode, remaining, currency: record.currency, deadline }];
  }).sort((left, right) => left.deadline.getTime() - right.deadline.getTime());
}
