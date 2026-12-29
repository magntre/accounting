import { addDays, weekday, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { nzd, type Money } from '../../../../libs/payroll-nz/src/run/money.ts';
import type { Earning } from '../../../../libs/payroll-nz/src/nz/calc/pay-run.ts';
import { relevantDailyPay } from '../../../../libs/payroll-nz/src/nz/calc/daily-pay.ts';
import { proposed, working } from '../working-days/rules.ts';
import type { Employed, RunRequest, Worked } from './assemble.ts';
import { minutesOf } from './minutes.ts';
import { averageOf } from './past.ts';

const names = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

export type Paying = {
  readonly request: RunRequest;
  readonly today: CalendarDate;
  readonly switchesOn: CalendarDate | undefined;
};

export const termsAt = ({ terms }: Employed, date: CalendarDate) =>
  terms
    .filter(({ dated }) => dated <= date)
    .sort((one, other) => one.dated.localeCompare(other.dated))
    .at(-1);

function patternHours(pattern: string | undefined, date: CalendarDate): bigint | undefined {
  const part = pattern?.split(' ').find((one) => one.startsWith(`${names[weekday(date)]}=`));
  if (!part) return undefined;
  const [whole, fraction = ''] = part.slice(4).split('.');
  return (BigInt(whole!) * 100n + BigInt(fraction.padEnd(2, '0'))) * 36n;
}

export const inPattern = (pattern: string | undefined, date: CalendarDate) => Boolean(patternHours(pattern, date));

export const otherwiseWorking = (employed: Employed, date: CalendarDate, today: CalendarDate) =>
  working(
    proposed(date, { workPattern: termsAt(employed, date)?.workPattern, starts: employed.starts, today, worked: new Set() }),
    employed.answers.get(date)?.working,
  );

export const timingOf = (employed: Employed, { from }: RunRequest) => ({ employedSince: employed.starts, leavePayPeriodStartsOn: from });

export const rateAt = (employed: Employed, date: CalendarDate) => nzd(termsAt(employed, date)!.rateCents);

export const overtimeRateAt = (employed: Employed, date: CalendarDate) => nzd(termsAt(employed, date)!.overtimeRateCents!);

export const dayAt = (employed: Employed, date: CalendarDate, minutes: bigint, overtimeMinutes = 0n) => ({
  date,
  hours: [
    { minutes, rate: rateAt(employed, date), penalRate: nzd(0n) },
    ...(overtimeMinutes ? [{ minutes: overtimeMinutes, rate: overtimeRateAt(employed, date), penalRate: nzd(0n) }] : []),
  ],
});

export const hasHoursWorked = ({ ordinarySeconds, overtimeSeconds }: Worked) => ordinarySeconds + overtimeSeconds > 0n;

const daysLookedBackForOvertime = 28;
const minutesInADay = 24n * 60n;

export function daysWithoutOvertime({ past, hours, answers }: Employed, lines: readonly Earning[]): readonly CalendarDate[] {
  const overtime = [
    ...past.records.filter((one) => one.overtime).map(({ date }) => date),
    ...hours.filter((one) => one.overtimeSeconds > 0n).map(({ date }) => date),
  ];
  return lines
    .flatMap((line) => {
      if (line.kind !== 'leave' || line.worked || line.partDay === 'unpaid' || !line.takenOn) return [];
      const answer = answers.get(line.takenOn);
      if (answer?.average || answer?.overtimeSeconds !== undefined) return [];
      const [date, from] = [line.takenOn, addDays(line.takenOn, -daysLookedBackForOvertime)];
      return overtime.some((worked) => worked >= from && worked < date) ? [date] : [];
    })
    .sort();
}

export function hoursOfTheDay(employed: Employed, date: CalendarDate, worked?: bigint): bigint | string {
  const seconds = worked ?? employed.answers.get(date)?.seconds ?? patternHours(termsAt(employed, date)?.workPattern, date);
  if (seconds !== undefined) return minutesOf(seconds);
  return `${date} would be a working day but the terms set no hours for it: give its hours under “Would the day have been worked?”`;
}

export function longerThanADay(date: CalendarDate, minutes: bigint): string | undefined {
  if (minutes > minutesInADay) return `${date} would have had more than 24 hours with its overtime: change the answer about that day`;
}

export function dayNotWorked(employed: Employed, date: CalendarDate, minutes: bigint, { request, switchesOn }: Paying): Money | string {
  if (employed.answers.get(date)?.average) return averageOf(employed.past, { starts: employed.starts, switchesOn, from: request.from });
  const overtime = employed.answers.get(date)?.overtimeSeconds ?? 0n;
  if (overtime && !termsAt(employed, date)!.overtimeRateCents) {
    return `${date} would have had overtime and the terms of that day give no overtime rate. If a rate was agreed, ask whoever set up your payroll to add employment terms with it, from a later date than those on record and no later than that day; if the day would not have had overtime, change the answer about that day`;
  }
  const tooLong = longerThanADay(date, minutes + minutesOf(overtime));
  if (tooLong) return tooLong;
  return relevantDailyPay(timingOf(employed, request), dayAt(employed, date, minutes, minutesOf(overtime)), nzd(0n));
}
