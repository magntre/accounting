import { addDays, addYears, daysFromTo, type CalendarDate } from '../../run/dates.ts';
import { InvalidInput } from '../../run/invalid-input.ts';
import { nzd, type Money } from '../../run/money.ts';
import type { LeaveQuestion, LeaveRules } from '../rules/leave.ts';
import { grossBetween, grossInLastDays, roundedUp, sinceEmployed, total, type Payment } from './earnings.ts';
import { leaveRulesFor, type LeaveTiming } from './leave-timing.ts';

export type AgreedWeek = {
  readonly daysInHundredths: bigint;
  readonly agreedBy: string;
  readonly agreedOn: CalendarDate;
};

export type AnnualHoliday = LeaveTiming & {
  readonly daysInHundredths: bigint;
  readonly week: AgreedWeek;
  readonly lastPayPeriod: { readonly from: CalendarDate; readonly to: CalendarDate };
  readonly payments: readonly Payment[];
  readonly ordinaryWeeklyPay?: Money;
  readonly overtimeInTheLastFourWeeks?: boolean;
  readonly unpaidLeaveWeeks: { readonly agreedToCount: bigint; readonly notAgreed: bigint };
};

export type HolidayPay = {
  readonly pay: Money;
  readonly basis: 'ordinary-weekly-pay' | 'average-weekly-earnings';
  readonly ordinaryWeeklyPay: Money;
  readonly averageWeeklyEarnings: Money;
  readonly unsettled: readonly { readonly question: LeaveQuestion; readonly text: string }[];
};

type Weekly = { readonly cents: bigint; readonly per: bigint; readonly unsettled: readonly LeaveQuestion[] };

export function annualHolidayPay(holiday: AnnualHoliday): HolidayPay {
  const rules = leaveRulesFor(holiday);
  check(holiday);
  const earned = { ...holiday, payments: sinceEmployed(holiday.payments, holiday.employedSince) };
  const ordinary = ordinaryWeekly(rules, earned);
  const average = averageWeekly(rules, earned);
  const useOrdinary = ordinary.cents * average.per >= average.cents * ordinary.per;
  const higher = useOrdinary ? ordinary : average;
  const pay = roundedUp(higher.cents * holiday.daysInHundredths, higher.per * holiday.week.daysInHundredths);
  return {
    pay: nzd(pay),
    basis: useOrdinary ? 'ordinary-weekly-pay' : 'average-weekly-earnings',
    ordinaryWeeklyPay: nzd(roundedUp(ordinary.cents, ordinary.per)),
    averageWeeklyEarnings: nzd(roundedUp(average.cents, average.per)),
    unsettled: [...ordinary.unsettled, ...average.unsettled].map((question) => ({ question, text: rules.unsettled[question] })),
  };
}

function check(holiday: AnnualHoliday): void {
  const { daysInHundredths, week, lastPayPeriod, employedSince, unpaidLeaveWeeks, ordinaryWeeklyPay } = holiday;
  if (ordinaryWeeklyPay && ordinaryWeeklyPay.minor < 0n) {
    throw new InvalidInput('invalid-leave', 'Ordinary weekly pay cannot be negative.');
  }
  if (daysInHundredths <= 0n || week.daysInHundredths <= 0n) {
    throw new InvalidInput('invalid-leave', 'Days of leave and days in the agreed week must be more than zero.');
  }
  if (lastPayPeriod.from > lastPayPeriod.to || employedSince > lastPayPeriod.to) {
    throw new InvalidInput('invalid-leave', 'The last pay period must end on or after the day it and the employment start.');
  }
  const { agreedToCount, notAgreed } = unpaidLeaveWeeks;
  if (agreedToCount < 0n || agreedToCount > 52n || notAgreed < 0n) {
    throw new InvalidInput('invalid-leave', 'Weeks of unpaid leave in the year must be from 0 to 52.');
  }
}

function ordinaryWeekly(rules: LeaveRules, holiday: AnnualHoliday): Weekly {
  const { ordinaryWeeklyPay, overtimeInTheLastFourWeeks } = holiday;
  if (!ordinaryWeeklyPay) return fourWeekFigure(rules, holiday);
  const given: Weekly = { cents: ordinaryWeeklyPay.minor, per: 1n, unsettled: [] };
  if (!overtimeInTheLastFourWeeks) return given;
  const figure = fourWeekFigure(rules, holiday);
  return given.cents * figure.per >= figure.cents ? given : figure;
}

function fourWeekFigure(rules: LeaveRules, { payments, lastPayPeriod }: AnnualHoliday): Weekly {
  const longPeriod = daysFromTo(lastPayPeriod.from, lastPayPeriod.to) > rules.ordinaryPayWindowDays;
  const counted = longPeriod
    ? grossBetween(payments, lastPayPeriod.from, lastPayPeriod.to)
    : grossInLastDays(payments, lastPayPeriod.to, rules.ordinaryPayWindowDays);
  const regular = counted.filter((payment) => payment.regular);
  return { cents: total(regular), per: rules.ordinaryPayDivisor, unsettled: longPeriod ? ['E1'] : [] };
}

function averageWeekly(rules: LeaveRules, { payments, lastPayPeriod, employedSince, unpaidLeaveWeeks }: AnnualHoliday): Weekly {
  const end = lastPayPeriod.to;
  const yearStart = addDays(addYears(end, -1), 1);
  const gross = total(grossBetween(payments, yearStart, end));
  if (employedSince > yearStart) {
    const unpaid = unpaidLeaveWeeks.agreedToCount + unpaidLeaveWeeks.notAgreed;
    const worked = roundedUp(BigInt(daysFromTo(employedSince, end)), 7n) - unpaid;
    if (worked <= 0n) throw new InvalidInput('invalid-leave', 'The weeks of unpaid leave leave no week worked to divide by.');
    return { cents: gross, per: worked, unsettled: [] };
  }
  const beyondOne = unpaidLeaveWeeks.agreedToCount > 1n ? unpaidLeaveWeeks.agreedToCount - 1n : 0n;
  return {
    cents: gross,
    per: rules.averagePayDivisor - beyondOne,
    unsettled: unpaidLeaveWeeks.notAgreed > 1n ? ['E5'] : [],
  };
}
