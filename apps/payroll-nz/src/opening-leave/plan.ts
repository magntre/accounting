import { addDays, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { completedOn } from '../../../../libs/payroll-nz/src/nz/calc/leave-timing.ts';
import type { Stored as Employment } from '../employments/plan.ts';
import type { OpeningLeave } from './file.ts';

export type Stored = Omit<OpeningLeave, 'row'>;

export type Write = { readonly employmentId: string; readonly leave: OpeningLeave };

export type Plan = { writes: readonly Write[]; unchanged: number } | { refused: readonly string[] };

type Named = Pick<Stored, 'employee' | 'role' | 'starts'>;

const nameOf = ({ employee, role, starts }: Named) => JSON.stringify([employee, role, starts]);

const recordOf = (leave: Stored) =>
  JSON.stringify(
    [
      leave.annualSince,
      leave.annualMoved,
      leave.annualHundredths,
      leave.advanceHundredths,
      leave.cashedUpHundredths,
      leave.sickSince,
      leave.sickMoved,
      leave.sickHundredths,
      leave.alternativeHundredths,
      leave.unpaidWeeksAgreed,
      leave.unpaidWeeksOther,
    ],
    (_key, value) => (typeof value === 'bigint' ? String(value) : (value as unknown)),
  );

function lastBefore(entitledOn: (year: number) => CalendarDate, before: CalendarDate): CalendarDate | null {
  let last: CalendarDate | null = null;
  for (let year = 0; entitledOn(year) < before; year += 1) last = entitledOn(year);
  return last;
}

function serviceStart(employment: Employment, employments: readonly Employment[]): CalendarDate {
  const earlier = employments.find(({ id }) => id === employment.continuesId);
  return earlier ? serviceStart(earlier, employments) : employment.starts;
}

type Service = { readonly since: CalendarDate; readonly ends: CalendarDate | null };

function checked(leave: OpeningLeave, { since: starts, ends }: Service, switchesOn: CalendarDate): string[] {
  const refused: string[] = [];
  const bad = (column: string, problem: string) => void refused.push(`row ${leave.row}, ${column}: ${problem}`);
  if (leave.starts >= switchesOn) {
    bad('start', 'is on or after the switch date: there is no leave to bring over');
    return refused;
  }
  const before = ends && ends < switchesOn ? addDays(ends, 1) : switchesOn;
  const firstSick = completedOn(starts, 6);
  const firstAnnual = completedOn(starts, 12);
  const annualDue = lastBefore((year) => completedOn(starts, 12 * (year + 1)), before);
  const sickDue = lastBefore((year) => completedOn(firstSick, 12 * year), before);
  const entitlements = [
    { column: 'annual', since: leave.annualSince, moved: leave.annualMoved, first: firstAnnual, due: annualDue },
    { column: 'sick', since: leave.sickSince, moved: leave.sickMoved, first: firstSick, due: sickDue },
  ];
  for (const { column, since, moved, first, due } of entitlements) {
    if (since && (since < starts || since >= before)) bad(`${column}_since`, 'is not a day of the employment before the switch date');
    else if (!since && due && due !== first) {
      bad(`${column}_since`, `is none, but more than one entitlement was due by ${due}: give the date of the last`);
    } else if (!moved && since !== due) {
      bad(`${column}_since`, `is ${due ?? 'none'} by the start date: give that, or say in ${column}_moved why it differs`);
    }
  }
  if (leave.cashedUpHundredths && !leave.annualSince) bad('cashed_up_days', 'needs an entitlement: annual_since is none');
  return refused;
}

export function planOpeningLeave(
  file: readonly OpeningLeave[],
  { switchesOn, records }: { readonly switchesOn: CalendarDate | null; readonly records: readonly Stored[] },
  employments: readonly Employment[],
): Plan {
  if (!switchesOn) return { refused: ['import the opening pay first: it records the switch date'] };
  const employed = new Map(employments.map((employment) => [nameOf(employment), employment]));
  const known = new Map(records.map((record) => [nameOf(record), record]));
  const listed = new Map<string, number>();
  const refused: string[] = [];
  const writes: Write[] = [];
  let unchanged = 0;
  for (const leave of file) {
    const name = nameOf(leave);
    const { row } = leave;
    const employment = employed.get(name);
    if (!employment) {
      refused.push(`row ${row}, start: with employee and role, written as on record, names no employment: import the employments first`);
      continue;
    }
    const same = listed.get(name);
    listed.set(name, row);
    if (same) {
      refused.push(`row ${row}: names the same employment as row ${same}`);
      continue;
    }
    const service = { since: serviceStart(employment, employments), ends: employment.ends };
    const problems = checked(leave, service, switchesOn);
    const recorded = known.get(name);
    if (problems.length) refused.push(...problems);
    else if (!recorded) writes.push({ employmentId: employment.id, leave });
    else if (recordOf(leave) === recordOf(recorded)) unchanged += 1;
    else refused.push(`row ${row}: the leave of this employment on record says otherwise: correcting it is not built yet`);
  }
  return refused.length ? { refused } : { writes, unchanged };
}
