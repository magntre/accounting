import { weekday, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { nzd, type Money } from '../../../../libs/payroll-nz/src/run/money.ts';
import { relevantDailyPay } from '../../../../libs/payroll-nz/src/nz/calc/daily-pay.ts';
import { proposed, working } from '../working-days/rules.ts';
import type { Employed, RunRequest } from './assemble.ts';
import { minutesOf } from './minutes.ts';
import { averageOf } from './past.ts';

const names = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

export type Paying = {
  readonly rateCents: bigint;
  readonly request: RunRequest;
  readonly today: CalendarDate;
  readonly switchesOn: CalendarDate | undefined;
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

export const otherwiseWorking = (employed: Employed, date: CalendarDate, today: CalendarDate) =>
  working(
    proposed(date, { workPattern: patternAt(employed, date), starts: employed.starts, today, worked: new Set() }),
    employed.answers.get(date)?.working,
  );

export const timingOf = (employed: Employed, { from }: RunRequest) => ({ employedSince: employed.starts, leavePayPeriodStartsOn: from });

export const dayAt = (date: CalendarDate, minutes: bigint, rateCents: bigint) => ({
  date,
  hours: [{ minutes, rate: nzd(rateCents), penalRate: nzd(0n) }],
});

export function hoursOfTheDay(employed: Employed, date: CalendarDate, worked?: bigint): bigint | string {
  const hundredths = worked ?? employed.answers.get(date)?.hundredths ?? patternHours(patternAt(employed, date), date);
  if (hundredths !== undefined) return minutesOf(hundredths);
  return `${date} would be a working day but the terms set no hours for it: say first what its hours would be`;
}

export function dayNotWorked(employed: Employed, date: CalendarDate, minutes: bigint, { rateCents, request, switchesOn }: Paying): Money | string {
  if (employed.answers.get(date)?.average) return averageOf(employed.past, { starts: employed.starts, switchesOn, from: request.from });
  return relevantDailyPay(timingOf(employed, request), dayAt(date, minutes, rateCents), nzd(0n));
}
