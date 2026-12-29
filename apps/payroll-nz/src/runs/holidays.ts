import { addDays, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { nzd } from '../../../../libs/payroll-nz/src/run/money.ts';
import type { Earning } from '../../../../libs/payroll-nz/src/nz/calc/pay-run.ts';
import { publicHolidayEntitlement, publicHolidaysFor, weekendHolidayDates } from '../../../../libs/payroll-nz/src/nz/calc/public-holidays.ts';
import type { Employed, RunRequest } from './assemble.ts';
import { dayAt, dayNotWorked, hasHoursWorked, hoursOfTheDay, otherwiseWorking, timingOf, type Paying } from './day-pay.ts';
import { minutesOf } from './minutes.ts';

export type Holidays = {
  readonly lines: readonly Earning[];
  readonly dates: ReadonlySet<CalendarDate>;
  readonly alternative: readonly CalendarDate[];
};

type Span = Pick<RunRequest, 'from' | 'to'>;

const within = (employed: Employed, { from, to }: Span, date: CalendarDate) =>
  date >= from && date <= to && date >= employed.starts;

export function holidayDates(employed: Employed, request: Span, today: CalendarDate): readonly CalendarDate[] | string {
  const years = new Set([request.from, request.to].map((date) => Number(date.slice(0, 4))));
  const found: CalendarDate[] = [];
  for (const year of years) {
    const weekend = weekendHolidayDates(year);
    const answers = new Map(weekend.map((date) => [date, otherwiseWorking(employed, date, today)]));
    const assumed = (unknown: boolean) =>
      publicHolidaysFor({
        year,
        weekendDaysOtherwiseWorked: new Map([...answers].map(([date, answer]) => [date, answer ?? unknown])),
        transferAgreed: false,
      })
        .map(({ date }) => date)
        .filter((date) => within(employed, request, date));
    const [no, yes] = [assumed(false), assumed(true)];
    if (no.join() !== yes.join()) {
      const open = weekend.find((date) => answers.get(date) === undefined && [0, 1, 2].some((after) => within(employed, request, addDays(date, after))));
      return `answer “Would the day have been worked?” for ${open}, under Leave`;
    }
    found.push(...no);
  }
  return found;
}

export function holidaysOf(employed: Employed, paying: Paying): Holidays | string {
  const { request, today } = paying;
  const { from, to } = request;
  const found = holidayDates(employed, { from, to: employed.ends && employed.ends < to ? employed.ends : to }, today);
  if (typeof found === 'string') return found;
  const lines: Earning[] = [];
  const alternative: CalendarDate[] = [];
  const timing = timingOf(employed, request);
  for (const date of found) {
    const answer = otherwiseWorking(employed, date, today);
    if (answer === undefined) return `answer “Would the day have been worked?” for ${date}, under Leave`;
    const worked = employed.hours.find((one) => one.date === date && hasHoursWorked(one));
    if (!worked && !answer) continue;
    const minutes = hoursOfTheDay(employed, date, worked && worked.ordinarySeconds + worked.overtimeSeconds);
    if (typeof minutes === 'string') return minutes;
    if (worked && employed.answers.get(date)?.average) {
      return `${date} was worked and average daily pay is chosen for it. If both are right, this person cannot be paid here yet; if not, change the answer about that day`;
    }
    const dayPay = worked ? nzd(0n) : dayNotWorked(employed, date, minutes, paying);
    if (typeof dayPay === 'string') return dayPay;
    const { pay, alternativeHoliday } = publicHolidayEntitlement({
      ...timing,
      otherwiseWorking: answer,
      worksOnlyOnPublicHolidays: false,
      dayPay,
      attendance: worked ? { kind: 'worked', time: dayAt(employed, date, minutesOf(worked.ordinarySeconds), minutesOf(worked.overtimeSeconds)), otherPay: nzd(0n) } : { kind: 'did-not-work' },
    });
    lines.push({ kind: 'leave', leave: 'public-holiday', takenOn: date, worked: Boolean(worked), minutes, amount: pay });
    if (alternativeHoliday) alternative.push(date);
  }
  return { lines, dates: new Set(found), alternative };
}

export function unansweredHoliday(employed: Employed, today: CalendarDate) {
  return employed.past.leftOut.find((gap) => {
    const { elsewhere } = gap;
    if (elsewhere?.anniversaryDay === undefined) return true;
    const holidays = holidayDates(employed, gap, today);
    if (typeof holidays === 'string') return true;
    return holidays.some((date) => !elsewhere.publicHolidays.some((answer) => answer.date === date));
  });
}
