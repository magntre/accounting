import { addDays, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import type { Employed, RunFacts, RunRequest } from './assemble.ts';
import { hasHoursWorked, inPattern, termsAt } from './day-pay.ts';
import { holidayDates } from './holidays.ts';

export type Unworked = { readonly employmentId: string; readonly none: boolean; readonly days: readonly CalendarDate[] };

type Span = Pick<RunRequest, 'from' | 'to'>;

function daysWithNothing(employed: Employed, { from, to }: Span, today: CalendarDate) {
  const first = employed.starts > from ? employed.starts : from;
  const last = employed.ends && employed.ends < to ? employed.ends : to;
  const holidays = holidayDates(employed, { from, to: last }, today);
  const known = new Set([
    ...(typeof holidays === 'string' ? [] : holidays),
    ...employed.hours.filter(hasHoursWorked).map(({ date }) => date),
    ...employed.leave.filter(({ seconds }) => seconds !== 0n).map(({ date }) => date),
  ]);
  const days: CalendarDate[] = [];
  for (let date = first; date <= last; date = addDays(date, 1)) {
    if (inPattern(termsAt(employed, date)?.workPattern, date) && !known.has(date) && employed.answers.get(date)?.working !== false) days.push(date);
  }
  return days;
}

export function unworkedIn(facts: RunFacts, period: Span, inRun: readonly string[]): readonly Unworked[] {
  return facts.employments
    .filter(({ id }) => inRun.includes(id))
    .flatMap((employed) => {
      const none = !employed.hours.some((one) => one.date >= period.from && one.date <= period.to && hasHoursWorked(one));
      const days = daysWithNothing(employed, period, facts.today);
      return none || days.length ? [{ employmentId: employed.id, none, days }] : [];
    });
}
