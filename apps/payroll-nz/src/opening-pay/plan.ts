import { addDays, addYears, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import type { Stored as Employment } from '../employments/plan.ts';
import type { OpeningPay } from './file.ts';

export type Stored = Omit<OpeningPay, 'row'>;

export type Write = { readonly employmentId: string; readonly payments: readonly OpeningPay[] };

export type Plan = { writes: readonly Write[]; unchanged: number } | { refused: readonly string[] };

type Named = Pick<Stored, 'employee' | 'role' | 'starts'>;

const nameOf = ({ employee, role, starts }: Named) => JSON.stringify([employee, role, starts]);

const paymentOf = ({ periodStart, periodEnd, earnedOn, kind, amountCents, contractual, regular }: Stored) =>
  [periodStart, periodEnd, earnedOn, kind, amountCents, contractual, regular].join();

function sameAs(file: readonly Stored[], stored: readonly Stored[]): boolean {
  return file.map(paymentOf).sort().join('\n') === stored.map(paymentOf).sort().join('\n');
}

function gapsIn(payments: readonly OpeningPay[], { starts, ends }: Employment, switchesOn: CalendarDate): string[] {
  const periods = [...new Map(payments.map((paid) => [`${paid.periodStart}${paid.periodEnd}`, paid])).values()].sort((a, b) =>
    a.periodStart.localeCompare(b.periodStart),
  );
  const found: string[] = [];
  const yearBefore = addYears(switchesOn, -1);
  const from = starts > yearBefore ? starts : yearBefore;
  const dayBefore = addDays(switchesOn, -1);
  const to = ends && ends < dayBefore ? ends : dayBefore;
  const uncovered = (first: CalendarDate, last: CalendarDate) => {
    const begins = first > from ? first : from;
    const finishes = last < to ? last : to;
    if (begins <= finishes) found.push(`no pay period covers ${begins} to ${finishes}`);
  };
  const first = periods[0]!;
  uncovered(from, addDays(first.periodStart, -1));
  let covered = first.periodEnd;
  for (const { periodStart, periodEnd } of periods.slice(1)) {
    if (periodStart <= covered) found.push(`two pay periods both cover ${periodStart}`);
    else if (periodStart > addDays(covered, 1)) uncovered(addDays(covered, 1), addDays(periodStart, -1));
    if (periodEnd > covered) covered = periodEnd;
  }
  uncovered(addDays(covered, 1), to);
  return found;
}

export function planOpeningPay(
  file: readonly OpeningPay[],
  { switchesOn, today }: { readonly switchesOn: CalendarDate; readonly today: CalendarDate },
  stored: { readonly switchesOn: CalendarDate | null; readonly payments: readonly Stored[] },
  employments: readonly Employment[],
): Plan {
  if (switchesOn > addDays(today, 1)) return { refused: ['the switch date is at most tomorrow: the pay before it has ended'] };
  if (stored.switchesOn && stored.switchesOn !== switchesOn) {
    return { refused: [`the switch date on record is ${stored.switchesOn}: correcting it is not built yet`] };
  }
  const employed = new Map(employments.map((employment) => [nameOf(employment), employment]));
  const known = Map.groupBy(stored.payments, nameOf);
  const refused: string[] = [];
  const writes: Write[] = [];
  let unchanged = 0;
  for (const [name, payments] of Map.groupBy(file, nameOf)) {
    const first = payments[0]!.row;
    const employment = employed.get(name);
    if (!employment) {
      refused.push(`row ${first}, start: with employee and role, written as on record, names no employment: import the employments first`);
      continue;
    }
    const before = refused.length;
    const listed = new Map<string, number>();
    for (const paid of payments) {
      const { row, periodStart, periodEnd, earnedOn } = paid;
      const bad = (column: string, problem: string) => void refused.push(`row ${row}, ${column}: ${problem}`);
      const same = listed.get(paymentOf(paid));
      if (same) refused.push(`row ${row}: is the same payment as row ${same}: add them together if both were paid`);
      listed.set(paymentOf(paid), row);
      if (periodEnd >= switchesOn) bad('period_end', 'is on or after the switch date');
      if (periodEnd < employment.starts) bad('period_end', 'is before the employment starts');
      else if (earnedOn < employment.starts) bad('earned_on', 'is before the employment starts');
      if (employment.ends && periodStart > employment.ends) bad('period_start', 'is after the employment ends');
      else if (employment.ends && earnedOn > employment.ends) bad('earned_on', 'is after the employment ends');
    }
    if (refused.length > before) continue;
    const recorded = known.get(name);
    if (recorded) {
      if (sameAs(payments, recorded)) unchanged += payments.length;
      else refused.push(`row ${first}: the pay of this employment on record says otherwise: correcting it is not built yet`);
      continue;
    }
    refused.push(...gapsIn(payments, employment, switchesOn).map((gap) => `row ${first}: in the pay of this employment, ${gap}`));
    writes.push({ employmentId: employment.id, payments });
  }
  return refused.length ? { refused } : { writes, unchanged };
}
