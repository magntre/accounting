import type { leavePage } from '../../../../payroll-nz/src/views/leave.ts';
import { readHours, unreadHours, type Wire } from '../days.ts';

export type Period = Wire<ReturnType<typeof leavePage>>;
export type Listed = Period['entries'][number];

export const kindNames: Readonly<Record<NonNullable<ReturnType<typeof leavePage>['entry']>['kinds'][number], string>> = {
  annual: 'Annual holiday',
  'public-holiday': 'Public holiday',
  alternative: 'Alternative holiday',
  sick: 'Sick leave',
  bereavement: 'Bereavement leave',
  'family-violence': 'Family violence leave',
  unpaid: 'Unpaid leave',
};

export const kindName = (kind: string) => (Object.hasOwn(kindNames, kind) ? kindNames[kind as keyof typeof kindNames] : kind);

export type Entry = { employmentId: string; date: string; kind: string; hoursHundredths: string; replaces?: string };

export type Typed = { readonly employmentId: string; readonly date: string; readonly kind: string; readonly hours: string };

export function entryOf(correcting: Listed | undefined, { employmentId, date, kind, hours }: Typed): Entry | string {
  const day = correcting ? { employmentId: correcting.employmentId, date: correcting.date, replaces: correcting.id } : { employmentId, date };
  if (!day.employmentId || !day.date) return 'Choose who and which day.';
  if (!kind) return 'Choose the kind of leave.';
  const hoursHundredths = readHours(hours);
  return hoursHundredths === undefined ? unreadHours : { ...day, kind, hoursHundredths };
}
