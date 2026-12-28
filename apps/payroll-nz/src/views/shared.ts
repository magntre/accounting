import type { Change } from '../runs/changed.ts';
import type { ChangedRun } from '../runs/read.ts';
import { addDays, weekday, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { allowed, type Permission, type Role } from '../access/permissions.ts';
import { refusedOwnEntry } from '../days/rules.ts';

export type Viewing = {
  readonly viewer: { readonly user: string; readonly role: Role };
  readonly today: CalendarDate;
  readonly switchesOn: CalendarDate | undefined;
  readonly employments: readonly Employment[];
  readonly names: ReadonlyMap<string, string>;
  readonly othersMayApprove: boolean;
};

export type Employment = {
  readonly id: string;
  readonly employee: string;
  readonly name: string;
  readonly role: string;
  readonly starts: CalendarDate;
  readonly ends: CalendarDate | null;
};

export const mondayOf = (day: CalendarDate) => addDays(day, -((weekday(day) + 6) % 7));

export const daysFrom = (first: CalendarDate, count: number) => Array.from({ length: count }, (_, index) => addDays(first, index));

export const employedOn = ({ starts, ends }: Employment, day: CalendarDate) => day >= starts && (ends === null || day <= ends);

export const employedWithin = ({ starts, ends }: Employment, first: CalendarDate, last: CalendarDate) =>
  starts <= last && (ends === null || ends >= first);

export const beforeSwitch = ({ switchesOn }: Viewing, day: CalendarDate) => switchesOn !== undefined && day < switchesOn;

export function approval(
  { viewer, names, othersMayApprove }: Viewing,
  needed: Permission,
  { enteredBy, approvedBy }: { readonly enteredBy: string; readonly approvedBy: string | null },
) {
  const own = refusedOwnEntry({ approver: viewer.user, enteredBy, othersMayApprove });
  return {
    enteredBy: names.get(enteredBy) ?? '',
    approvedBy: approvedBy === null ? null : (names.get(approvedBy) ?? ''),
    mayApprove: approvedBy === null && !own && allowed(viewer.role, needed),
  };
}

export function changedPeople({ employments }: Viewing, changed: readonly Change[]) {
  return employments.flatMap(({ id, name, role }) => {
    const found = changed.find(({ employmentId }) => employmentId === id);
    if (!found) return [];
    const what = [found.hours && 'hours', found.leave && 'leave', found.rate && 'pay rate'].filter((one) => typeof one === 'string');
    return [{ employmentId: id, name, role, what, added: found.added }];
  });
}

export const outOfDateRuns = (viewing: Viewing, runs: readonly ChangedRun[]) =>
  runs.map(({ changed, ...run }) => ({ ...run, changed: changedPeople(viewing, changed) }));
