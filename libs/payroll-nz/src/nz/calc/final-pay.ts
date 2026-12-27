import { addDays, addYears, type CalendarDate } from '../../run/dates.ts';
import { InvalidInput } from '../../run/invalid-input.ts';
import { nzd, type Money } from '../../run/money.ts';
import { Refusal } from '../refusals.ts';
import { annualHolidayPay, type AnnualHoliday, type HolidayPay } from './annual-holiday.ts';
import { grossBetween, roundedUp, total, type Payment } from './earnings.ts';
import { completedOn, leaveRulesFor, type LeaveTiming } from './leave-timing.ts';

type UntakenHolidays = Pick<AnnualHoliday, 'daysInHundredths' | 'week' | 'lastPayPeriod' | 'ordinaryWeeklyPay' | 'overtimeInTheLastFourWeeks' | 'unpaidLeaveWeeks'>;

export type FinalPay = LeaveTiming & {
  readonly endsOn: CalendarDate;
  readonly lastEntitledOn?: CalendarDate | 'not-yet';
  readonly payments: readonly Payment[];
  readonly earnedSinceEntitled?: readonly Payment[];
  readonly untakenHolidays: UntakenHolidays | 'all-taken' | null;
  readonly publicHolidaysInLeave: readonly { readonly on: CalendarDate; readonly dayPay: Money }[];
  readonly alternativeHolidays: { readonly wholeDays: bigint; readonly dayPay: Money };
  readonly paidInAdvance: Money;
};

export type FinalHolidayPay = {
  readonly alternativeHolidays: Money;
  readonly untakenHolidays: HolidayPay | null;
  readonly publicHolidays: Money;
  readonly eightPercent: { readonly since: CalendarDate; readonly earnings: Money; readonly pay: Money };
  readonly total: Money;
};

export function finalHolidayPay(final: FinalPay): FinalHolidayPay {
  leaveRulesFor(final);
  const { endsOn, employedSince, payments, untakenHolidays, publicHolidaysInLeave, alternativeHolidays, paidInAdvance } = final;
  const entitledOn = lastEntitlement(final);
  check(final, entitledOn);
  const alternative = alternativeHolidays.wholeDays * alternativeHolidays.dayPay.minor;
  const left = daysLeft(untakenHolidays);
  const untaken = left && annualHolidayPay({ ...final, ...left });
  const publicHolidays = publicHolidaysInLeave.reduce((cents, { dayPay }) => cents + dayPay.minor, 0n);
  const since = entitledOn ?? employedSince;
  const beforeTax = alternative + (untaken?.pay.minor ?? 0n) + publicHolidays;
  const earnings = total(grossBetween(final.earnedSinceEntitled ?? payments, since, endsOn)) + beforeTax;
  const eightPercent = roundedUp(earnings * 8n, 100n) - paidInAdvance.minor;
  if (eightPercent < 0n) throw new Refusal('leave-advance-above-final-pay');
  return {
    alternativeHolidays: nzd(alternative),
    untakenHolidays: untaken,
    publicHolidays: nzd(publicHolidays),
    eightPercent: { since, earnings: nzd(earnings), pay: nzd(eightPercent) },
    total: nzd(beforeTax + eightPercent),
  };
}

export function holidaysWithinLeave(
  endsOn: CalendarDate,
  daysInHundredths: bigint,
  otherwiseWorked: (date: CalendarDate) => boolean,
  publicHolidays: readonly CalendarDate[],
): readonly CalendarDate[] {
  if (daysInHundredths < 0n) throw new InvalidInput('invalid-leave', 'Days of leave cannot be negative.');
  const within: CalendarDate[] = [];
  let left = daysInHundredths;
  for (let date = addDays(endsOn, 1); left > 0n; date = addDays(date, 1)) {
    if (date > addYears(endsOn, 1)) throw new InvalidInput('invalid-leave', 'The leave does not fit in the year after employment ends: check the days the employee would have worked.');
    if (!otherwiseWorked(date)) continue;
    if (publicHolidays.includes(date)) within.push(date);
    else left -= 100n;
  }
  return within;
}

function daysLeft(untakenHolidays: FinalPay['untakenHolidays']): UntakenHolidays | null {
  return typeof untakenHolidays === 'object' ? untakenHolidays : null;
}

function lastEntitlement({ employedSince, endsOn, lastEntitledOn }: FinalPay): CalendarDate | null {
  if (lastEntitledOn === 'not-yet') return null;
  if (lastEntitledOn) return lastEntitledOn;
  const dayAfter = addDays(endsOn, 1);
  let years = 0;
  while (anniversary(employedSince, years + 1) <= dayAfter) years += 1;
  return years === 0 ? null : anniversary(employedSince, years);
}

function anniversary(employedSince: CalendarDate, years: number): CalendarDate {
  return completedOn(employedSince, years * 12);
}

function check(final: FinalPay, entitledOn: CalendarDate | null): void {
  const { endsOn, employedSince, untakenHolidays, publicHolidaysInLeave, alternativeHolidays, paidInAdvance } = final;
  const refuse = (reason: string): never => {
    throw new InvalidInput('invalid-leave', reason);
  };
  if (endsOn < employedSince) refuse('Employment cannot end before it starts.');
  if (entitledOn && (entitledOn < anniversary(employedSince, 1) || entitledOn > addDays(endsOn, 1))) {
    refuse('Annual holidays are first due after 12 months, and no later than employment ends.');
  }
  if (!entitledOn && anniversary(employedSince, 2) <= addDays(endsOn, 1)) {
    refuse('Annual holidays have come due after 24 months: give the date they last did.');
  }
  const left = daysLeft(untakenHolidays);
  if (!entitledOn && untakenHolidays) refuse('No annual holidays are due yet: give none as untaken.');
  if (entitledOn && !left && untakenHolidays !== 'all-taken') {
    refuse('Annual holidays have come due: give the days not yet taken, or say all taken.');
  }
  if (left && left.lastPayPeriod.to > endsOn) refuse('The last pay period before the end cannot end after it.');
  if (!left && publicHolidaysInLeave.length > 0) refuse('Public holidays fall within untaken holidays only.');
  const days = publicHolidaysInLeave.map(({ on }) => on);
  if (days.some((on) => on <= endsOn || on > addYears(endsOn, 1)) || new Set(days).size !== days.length) {
    refuse('Give each public holiday within the leave once, on a day in the year after employment ends.');
  }
  const amounts = [alternativeHolidays.dayPay, paidInAdvance, ...publicHolidaysInLeave.map(({ dayPay }) => dayPay)];
  if (alternativeHolidays.wholeDays < 0n || amounts.some(({ minor }) => minor < 0n)) refuse('Days and pay cannot be negative.');
}
