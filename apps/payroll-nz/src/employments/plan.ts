import type { CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import type { Employment } from './file.ts';

export type Person = { readonly id: string; readonly born: string };

export type Stored = {
  readonly id: string;
  readonly employee: string;
  readonly role: string;
  readonly starts: CalendarDate;
  readonly ends: CalendarDate | null;
  readonly endReason: string | null;
  readonly continuesId: string | null;
};

export type Write =
  | { readonly kind: 'add'; readonly employment: Stored; readonly personId: string }
  | { readonly kind: 'end'; readonly employment: Stored; readonly personId: string };

export type Plan = { writes: readonly Write[]; unchanged: number } | { refused: readonly string[] };

const folded = (role: string) => role.normalize('NFKC').replace(/\s+/g, ' ').toLowerCase();

const same = (one: { employee: string; role: string }, other: { employee: string; role: string }) =>
  one.employee === other.employee && folded(one.role) === folded(other.role);

export function planEmployments(
  file: readonly Employment[],
  stored: readonly Stored[],
  people: ReadonlyMap<string, Person>,
  newId: () => string,
): Plan {
  const refused: string[] = [];
  const all: Stored[] = [...stored];
  const writes: Write[] = [];
  let unchanged = 0;
  const listed = new Map<string, number>();
  const inOrder = file.toSorted((a, b) => a.starts.localeCompare(b.starts));
  for (const { row, employee, role, starts, ends, endReason, continues } of inOrder) {
    const bad = (column: string, problem: string) => void refused.push(`row ${row}, ${column}: ${problem}`);
    const person = people.get(employee);
    if (!person) {
      bad('employee', 'is not an employee on record: import the employees first');
      continue;
    }
    const key = JSON.stringify([employee, folded(role), starts]);
    const before = listed.get(key);
    if (before) {
      bad('start', `is the employment already in row ${before}, with this employee and role`);
      continue;
    }
    listed.set(key, row);
    if (starts < person.born) bad('start', 'is before the date of birth on record');
    const at = all.findIndex((one) => same(one, { employee, role }) && one.starts === starts);
    const known = all[at];
    if (all.some((one) => same(one, { employee, role }) && one.role !== role)) {
      bad('role', 'is written differently from the same role of this employee');
    }
    const earlier =
      continues &&
      all.find((one) => one.employee === employee && one.role === continues.role && one.starts === continues.starts);
    if (continues && !(earlier && earlier.ends && earlier.ends < starts)) {
      bad('continues_start', 'and continues_role, written as on record, name no employment of this employee that ended before this start');
    }
    const continuesId = earlier?.id ?? null;
    if (continuesId && all.some((one, index) => index !== at && one.continuesId === continuesId)) {
      bad('continues_start', 'names an employment that another one already continues');
    }
    const employment = { id: known?.id ?? newId(), employee, role, starts, ends, endReason, continuesId };
    if (known) {
      if (known.continuesId !== continuesId) bad('continues_start', 'differs from the record');
      if (known.ends !== null && (known.ends !== ends || known.endReason !== endReason)) {
        bad('end', 'differs from the end on record, which is set once');
      }
    }
    const others = all.filter((one, index) => index !== at && same(one, { employee, role }));
    if (others.some((one) => (one.ends === null || one.ends >= starts) && (ends === null || ends >= one.starts))) {
      bad('start', 'overlaps another employment of this employee in the same role');
    }
    if (!known) {
      all.push(employment);
      writes.push({ kind: 'add', employment, personId: person.id });
    } else if (known.ends === null && ends !== null) {
      all[at] = employment;
      writes.push({ kind: 'end', employment, personId: person.id });
    } else {
      unchanged += 1;
    }
  }
  return refused.length ? { refused } : { writes, unchanged };
}
