import { addDays, weekday, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { nzd } from '../../../../libs/payroll-nz/src/run/money.ts';
import { relevantDailyPay } from '../../../../libs/payroll-nz/src/nz/calc/daily-pay.ts';
import type { Earning } from '../../../../libs/payroll-nz/src/nz/calc/pay-run.ts';
import { publicHolidayEntitlement, publicHolidaysFor, weekendHolidayDates } from '../../../../libs/payroll-nz/src/nz/calc/public-holidays.ts';
import { proposed, working } from '../working-days/rules.ts';
import type { Employed, RunRequest } from './assemble.ts';
import { minutesOf } from './minutes.ts';
import { averageOf } from './past.ts';

const names = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

export type Holidays = {
  readonly lines: readonly Earning[];
  readonly dates: ReadonlySet<CalendarDate>;
  readonly alternative: readonly CalendarDate[];
};

const patternAt = ({ terms }: Employed, date: CalendarDate) =>
  terms
    .filter(({ dated }) => dated <= date)
    .sort((one, other) => one.dated.localeCompare(other.dated))
    .at(-1)?.workPattern;

function patternHours(pattern: string | undefined, date: CalendarDate): bigint | undefined {
  const part = pattern?.split(' ').find((one) => one.startsWith(`${names[weekday(date)]}=`));
  if (!part) return undefined;
  const [whole, fraction = ''] = part.slice(4).split('.');
  return BigInt(whole!) * 100n + BigInt(fraction.padEnd(2, '0'));
}

const otherwiseWorking = (employed: Employed, date: CalendarDate, today: CalendarDate) =>
  working(
    proposed(date, { workPattern: patternAt(employed, date), starts: employed.starts, today, worked: new Set() }),
    employed.answers.get(date)?.working,
  );

const within = (employed: Employed, { from, to }: RunRequest, date: CalendarDate) =>
  date >= from && date <= to && date >= employed.starts;

function holidayDates(employed: Employed, request: RunRequest, today: CalendarDate): readonly CalendarDate[] | string {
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
      return `say first whether ${open} would otherwise be a working day`;
    }
    found.push(...no);
  }
  return found;
}

export function holidaysOf(
  employed: Employed,
  rateCents: bigint,
  request: RunRequest,
  today: CalendarDate,
  switchesOn: CalendarDate | undefined,
): Holidays | string {
  const found = holidayDates(employed, request, today);
  if (typeof found === 'string') return found;
  const lines: Earning[] = [];
  const alternative: CalendarDate[] = [];
  const timing = { employedSince: employed.starts, leavePayPeriodStartsOn: request.from };
  const onADay = (date: CalendarDate, minutes: bigint) => ({ date, hours: [{ minutes, rate: nzd(rateCents), penalRate: nzd(0n) }] });
  for (const date of found) {
    const answer = otherwiseWorking(employed, date, today);
    if (answer === undefined) return `say first whether ${date} would otherwise be a working day`;
    const worked = employed.hours.find((one) => one.date === date && one.ordinaryHundredths > 0n);
    if (!worked && !answer) continue;
    const said = employed.answers.get(date);
    const hundredths = worked?.ordinaryHundredths ?? said?.hundredths ?? patternHours(patternAt(employed, date), date);
    if (hundredths === undefined) {
      return `${date} would be a working day but the terms set no hours for it: say first what its hours would be`;
    }
    const minutes = minutesOf(hundredths);
    let dayPay = nzd(0n);
    if (said?.average) {
      if (worked) return `${date} was worked and average daily pay is chosen for it: a run does not work that one out yet`;
      const average = averageOf(employed.past, { starts: employed.starts, switchesOn, from: request.from });
      if (typeof average === 'string') return average;
      dayPay = average;
    } else if (!worked) {
      dayPay = relevantDailyPay(timing, onADay(date, minutes), nzd(0n));
    }
    const { pay, alternativeHoliday } = publicHolidayEntitlement({
      ...timing,
      otherwiseWorking: answer,
      worksOnlyOnPublicHolidays: false,
      dayPay,
      attendance: worked ? { kind: 'worked', time: onADay(date, minutes), otherPay: nzd(0n) } : { kind: 'did-not-work' },
    });
    lines.push({ kind: 'leave', leave: 'public-holiday', takenOn: date, worked: Boolean(worked), minutes, amount: pay });
    if (alternativeHoliday) alternative.push(date);
  }
  return { lines, dates: new Set(found), alternative };
}
