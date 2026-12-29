import { addDays, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import type { Employed, RunFacts, RunRequest } from './assemble.ts';
import { hasHoursWorked, inPattern, termsAt } from './day-pay.ts';
import { holidayDates } from './holidays.ts';

export type Unworked = { readonly employmentId: string; readonly none: boolean; readonly days: readonly CalendarDate[]; readonly leave: readonly CalendarDate[] };

type Span = Pick<RunRequest, 'from' | 'to'>;

const week = [0, 1, 2, 3, 4, 5, 6];

function unworked(employed: Employed, { from, to }: Span, today: CalendarDate): Unworked | undefined {
  const first = employed.starts > from ? employed.starts : from;
  const last = employed.ends && employed.ends < to ? employed.ends : to;
  if (first > last) return undefined;
  const holidays = holidayDates(employed, { from, to: last }, today);
  const holiday = new Set(typeof holidays === 'string' ? [] : holidays);
  const worked = new Set(employed.hours.filter((one) => one.date >= from && one.date <= to && hasHoursWorked(one)).map(({ date }) => date));
  const leave = [...new Set(employed.leave.filter(({ date, seconds }) => date >= from && date <= to && seconds !== 0n).map(({ date }) => date))].sort();
  let patterned = false;
  const expected: CalendarDate[] = [];
  for (let date = first; date <= last; date = addDays(date, 1)) {
    const pattern = termsAt(employed, date)?.workPattern;
    patterned ||= week.some((ahead) => inPattern(pattern, addDays(date, ahead)));
    if (inPattern(pattern, date) && !holiday.has(date)) expected.push(date);
  }
  const days = expected.filter((date) => !worked.has(date) && !leave.includes(date) && employed.answers.get(date)?.working !== false);
  if (patterned ? !days.length : worked.size) return undefined;
  return { employmentId: employed.id, none: !worked.size && !(patterned && leave.length), days, leave: patterned ? [] : leave };
}

export function unworkedIn(facts: RunFacts, period: Span, inRun: readonly string[]): readonly Unworked[] {
  return facts.employments.filter(({ id }) => inRun.includes(id)).flatMap((employed) => unworked(employed, period, facts.today) ?? []);
}
