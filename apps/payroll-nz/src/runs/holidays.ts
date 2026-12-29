import { addDays, parseDate, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { nzd } from '../../../../libs/payroll-nz/src/run/money.ts';
import type { Earning } from '../../../../libs/payroll-nz/src/nz/calc/pay-run.ts';
import { publicHolidayEntitlement, publicHolidaysFor, weekendHolidayDates } from '../../../../libs/payroll-nz/src/nz/calc/public-holidays.ts';
import type { HolidayRegion } from '../../../../libs/payroll-nz/src/nz/holiday-regions.ts';
import { anniversaryDays } from '../../../../libs/payroll-nz/src/nz/rules/anniversary-days.ts';
import { ruleOn } from '../../../../libs/payroll-nz/src/nz/rules/dated.ts';
import type { Employed, RunRequest } from './assemble.ts';
import { dayAt, dayNotWorked, hasHoursWorked, hoursOfTheDay, otherwiseWorking, termsAt, timingOf, type Paying } from './day-pay.ts';
import { minutesOf } from './minutes.ts';
import { holidaysAnswered } from './past.ts';

export type Holidays = {
  readonly lines: readonly Earning[];
  readonly dates: ReadonlySet<CalendarDate>;
  readonly alternative: readonly CalendarDate[];
};

type Span = Pick<RunRequest, 'from' | 'to'>;

const within = (employed: Employed, { from, to }: Span, date: CalendarDate) =>
  date >= from && date <= to && date >= employed.starts;

function anniversaryDates(employed: Employed, span: Span, year: number): readonly CalendarDate[] | string {
  const byRegion = ruleOn(anniversaryDays, parseDate(`${year}-01-01`)).value;
  const kept = [...new Set(Object.values(byRegion))].filter((date) => within(employed, span, date));
  const unknown = kept.find((date) => !termsAt(employed, date));
  if (unknown) return `where they worked on ${unknown} is not on record, so their anniversary day cannot be told. Add their terms from that day`;
  return kept.filter((date) => byRegion[termsAt(employed, date)!.holidayRegion] === date);
}

type RegionAt = (date: CalendarDate) => HolidayRegion | undefined;

const isTheirs = (date: CalendarDate, region: HolidayRegion) =>
  anniversaryDays.rows.some(({ from, to, value }) => from <= date && date <= to && value[region] === date);

function missedAnniversary({ from, to }: Span, regionAt: RegionAt) {
  return anniversaryDays.rows
    .flatMap(({ value }) => Object.values(value))
    .find((date) => date >= from && date <= to && regionAt(date) && isTheirs(date, regionAt(date)!));
}

export function anniversaryProblem(answered: CalendarDate | null, span: Span, regionAt: RegionAt): string | undefined {
  if (!answered) {
    const missed = missedAnniversary(span, regionAt);
    return missed && `${missed} was the anniversary day where they worked, so say that it fell in this period`;
  }
  const region = regionAt(answered);
  if (!region) return `where they worked on ${answered} is not on record, so it cannot be told whether it was their anniversary day. Add their terms from that day`;
  if (isTheirs(answered, region)) return undefined;
  const year = anniversaryDays.rows.find(({ from, to }) => from <= answered && answered <= to);
  return year
    ? `${answered} was not the anniversary day where they worked: that year it is ${year.value[region]}`
    : `the anniversary days of ${answered.slice(0, 4)} are not entered yet, so ${answered} cannot be taken as one`;
}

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
    const anniversary = anniversaryDates(employed, request, year);
    if (typeof anniversary === 'string') return anniversary;
    found.push(...no, ...anniversary);
  }
  return [...new Set(found)].sort();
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
    const answered = holidaysAnswered(elsewhere);
    const holidays = holidayDates(employed, gap, today);
    if (typeof holidays === 'string') return true;
    return holidays.some((date) => !answered.some((answer) => answer.date === date));
  });
}
