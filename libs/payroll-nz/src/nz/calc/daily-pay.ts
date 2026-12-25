import { addDays, type CalendarDate } from '../../run/dates.ts';
import { InvalidInput } from '../../run/invalid-input.ts';
import { nzd, type Money } from '../../run/money.ts';
import { grossInLastDays, roundedUp, sinceEmployed, total, type Payment } from './earnings.ts';
import { leaveRulesFor, type LeaveTiming } from './leave-timing.ts';

export type WorkDay = {
  readonly date: CalendarDate;
  readonly hours: readonly {
    readonly minutes: bigint;
    readonly rate: Money;
    readonly penalRate: Money;
  }[];
};

export function relevantDailyPay(timing: LeaveTiming, expected: WorkDay, otherPay: Money): Money {
  leaveRulesFor(timing);
  const { ordinary, penal } = sixtiethsOfCents(expected, otherPay);
  return nzd(roundedUp(ordinary + penal, 60n));
}

export function sixtiethsOfCents(day: WorkDay, otherPay: Money): { readonly ordinary: bigint; readonly penal: bigint } {
  check(day, otherPay);
  return {
    ordinary: day.hours.reduce((sum, { minutes, rate }) => sum + minutes * rate.minor, otherPay.minor * 60n),
    penal: day.hours.reduce((sum, { minutes, penalRate }) => sum + minutes * penalRate.minor, 0n),
  };
}

function check({ hours }: WorkDay, otherPay: Money): void {
  const minutesInDay = hours.reduce((sum, { minutes }) => sum + minutes, 0n);
  const negative = hours.some(({ minutes, rate, penalRate }) => minutes < 0n || rate.minor < 0n || penalRate.minor < 0n);
  if (negative || otherPay.minor < 0n || minutesInDay > 1440n) {
    throw new InvalidInput('invalid-leave', 'Hours and rates of a day cannot be negative, and a day has no more than 24 hours.');
  }
}

function checkDaysWorked(daysWorked: bigint, from: CalendarDate, to: CalendarDate): void {
  if (typeof daysWorked !== 'bigint' || daysWorked < 1n || daysWorked > 366n || addDays(from, Number(daysWorked) - 1) > to) {
    throw new InvalidInput(
      'invalid-leave',
      'Give the number of days or part days worked or on paid leave in the 52 weeks: at least one, and no more than the time employed holds.',
    );
  }
}

export type AverageDailyPayRequest = LeaveTiming & {
  readonly lastPayPeriodEnd: CalendarDate;
  readonly payments: readonly Payment[];
  readonly daysWorked: bigint;
  readonly because: 'daily-pay-cannot-be-determined' | 'daily-pay-varies-within-the-pay-period';
};

export function averageDailyPay({ lastPayPeriodEnd, payments, daysWorked, because, ...timing }: AverageDailyPayRequest) {
  const rules = leaveRulesFor(timing);
  const counted = grossInLastDays(sinceEmployed(payments, timing.employedSince), lastPayPeriodEnd, rules.dailyPayWindowDays);
  if (counted.length === 0) {
    throw new InvalidInput('invalid-leave', 'There are no earnings to average: work the daily pay out from the agreement.');
  }
  const windowStart = addDays(lastPayPeriodEnd, 1 - rules.dailyPayWindowDays);
  checkDaysWorked(daysWorked, windowStart > timing.employedSince ? windowStart : timing.employedSince, lastPayPeriodEnd);
  return {
    pay: nzd(roundedUp(total(counted), daysWorked)),
    days: Number(daysWorked),
    because,
    unsettled: [{ question: 'E2' as const, text: rules.unsettled.E2 }],
  };
}
