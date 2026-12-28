import { refused, type Refused } from '../../../../libs/signin/src/refused.ts';
import type { CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import type { LeaveKind, PartDay } from '../../../../libs/payroll-nz/src/nz/calc/pay-run.ts';
import { refusedDay, type Day, type OnRecord } from '../days/rules.ts';

const sensitive = {
  annual: false,
  'public-holiday': false,
  alternative: false,
  sick: false,
  bereavement: false,
  'family-violence': true,
  unpaid: false,
} satisfies Record<LeaveKind | 'unpaid', boolean>;

export type Kind = keyof typeof sensitive;

export const leaveKinds = Object.keys(sensitive) as Kind[];

export type Entry = Day & { readonly kind: Kind; readonly hoursHundredths: bigint };

export const isSensitive = (kind: Kind | undefined) => kind !== undefined && sensitive[kind] === true;

type Listed = {
  readonly id: string;
  readonly employmentId: string;
  readonly employee: string;
  readonly role: string;
  readonly date: CalendarDate;
};

type Told = {
  readonly kind: Kind;
  readonly hoursHundredths: bigint;
  readonly enteredBy: string;
  readonly corrects: boolean;
  readonly approvedBy: string | null;
  readonly partDay?: PartDay;
};

export type Recorded = Listed & (Told | { readonly kind: 'for-owner' });

export function shownAs(record: Listed & Told, seesSensitive: boolean): Recorded {
  if (seesSensitive || !isSensitive(record.kind)) return record;
  const { id, employmentId, employee, role, date } = record;
  return { id, employmentId, employee, role, date, kind: 'for-owner' };
}

export function refusedEntry(entry: Entry, onRecord: OnRecord): Refused | undefined {
  if (!leaveKinds.includes(entry.kind)) return refused('unknown_kind', 'there is no such leave');
  return refusedDay(entry, [entry.hoursHundredths], onRecord, 'leave');
}
