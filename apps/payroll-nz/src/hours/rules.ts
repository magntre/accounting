import { refused, type Refused } from '../../../../libs/signin/src/refused.ts';
import { refusedDay, type Day, type OnRecord } from '../days/rules.ts';

export type Entry = Day & {
  readonly ordinarySeconds: bigint;
  readonly overtimeSeconds: bigint;
};

export function refusedEntry(entry: Entry, onRecord: OnRecord): Refused | undefined {
  if (onRecord.employment && entry.date > onRecord.today) {
    return refused('future_date', 'hours are entered once worked, not ahead');
  }
  return refusedDay(entry, [entry.ordinarySeconds, entry.overtimeSeconds], onRecord, 'hours');
}
