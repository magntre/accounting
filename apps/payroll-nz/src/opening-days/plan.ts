import type { CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import type { Stored as Employment } from '../employments/plan.ts';
import type { OpeningDay } from './file.ts';

export type Stored = Omit<OpeningDay, 'row'>;

export type PayPeriod = { readonly employmentId: string; readonly start: CalendarDate; readonly end: CalendarDate };

export type Write = { readonly employmentId: string; readonly days: readonly OpeningDay[] };

export type Plan = { writes: readonly Write[]; unchanged: number } | { refused: readonly string[] };

type Named = Pick<Stored, 'employee' | 'role' | 'starts'>;

const nameOf = ({ employee, role, starts }: Named) => JSON.stringify([employee, role, starts]);

const dayOf = ({ date, day, hoursHundredths }: Stored) => [date, day, hoursHundredths].join();

function sameAs(file: readonly Stored[], stored: readonly Stored[]): boolean {
  return file.map(dayOf).sort().join('\n') === stored.map(dayOf).sort().join('\n');
}

function checked(days: readonly OpeningDay[], { starts, ends }: Employment, periods: readonly PayPeriod[]): string[] {
  const refused: string[] = [];
  const listed = new Map<string, number>();
  const hoursOn = new Map<CalendarDate, bigint>();
  for (const { row, date, day, hoursHundredths } of days) {
    const bad = (column: string, problem: string) => void refused.push(`row ${row}, ${column}: ${problem}`);
    const same = listed.get(`${date}${day}`);
    if (same) bad('date', `has a ${day} row already, row ${same}: add their hours together`);
    listed.set(`${date}${day}`, row);
    const total = (hoursOn.get(date) ?? 0n) + hoursHundredths;
    hoursOn.set(date, total);
    if (total > 2400n) bad('hours', 'make more than 24 in the day');
    if (date < starts) bad('date', 'is before the employment starts');
    else if (ends && date > ends) bad('date', 'is after the employment ends');
    else if (!periods.some(({ start, end }) => date >= start && date <= end)) {
      bad('date', 'is in no pay period on record for this employment: import its opening pay first');
    }
  }
  return refused;
}

export function planOpeningDays(
  file: readonly OpeningDay[],
  stored: { readonly days: readonly Stored[]; readonly periods: readonly PayPeriod[] },
  employments: readonly Employment[],
): Plan {
  const employed = new Map(employments.map((employment) => [nameOf(employment), employment]));
  const known = Map.groupBy(stored.days, nameOf);
  const periods = Map.groupBy(stored.periods, ({ employmentId }) => employmentId);
  const refused: string[] = [];
  const writes: Write[] = [];
  let unchanged = 0;
  for (const [name, days] of Map.groupBy(file, nameOf)) {
    const first = days[0]!.row;
    const employment = employed.get(name);
    if (!employment) {
      refused.push(`row ${first}, start: with employee and role, written as on record, names no employment: import the employments first`);
      continue;
    }
    const problems = checked(days, employment, periods.get(employment.id) ?? []);
    const recorded = known.get(name);
    if (problems.length) refused.push(...problems);
    else if (!recorded) writes.push({ employmentId: employment.id, days });
    else if (sameAs(days, recorded)) unchanged += days.length;
    else refused.push(`row ${first}: the days of this employment on record say otherwise: correcting them is not built yet`);
  }
  return refused.length ? { refused } : { writes, unchanged };
}
