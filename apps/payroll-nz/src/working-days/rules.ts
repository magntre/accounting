import { addDays, weekday, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import type { PartDay } from '../../../../libs/payroll-nz/src/nz/calc/pay-run.ts';
import { refused, type Refused } from '../../../../libs/signin/src/refused.ts';

export const weeksLookedAt = 13;
const mostReasonLength = 200;
export const partDays: readonly string[] = ['sick-day', 'paid', 'unpaid'] satisfies readonly PartDay[];
const names = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

export type Pattern = {
  readonly workPattern: string | undefined;
  readonly starts: CalendarDate;
  readonly today: CalendarDate;
  readonly worked: ReadonlySet<CalendarDate>;
};

export type Proposal =
  | { readonly from: 'terms'; readonly working: boolean }
  | { readonly from: 'history'; readonly working: boolean; readonly worked: number; readonly weeks: number }
  | { readonly from: 'nothing' };

export const sameWeekdaysBefore = (date: CalendarDate) =>
  Array.from({ length: weeksLookedAt }, (_, week) => addDays(date, -7 * (week + 1)));

export function proposed(date: CalendarDate, { workPattern, starts, today, worked }: Pattern): Proposal {
  if (workPattern !== undefined && workPattern !== 'not-specified') {
    return { from: 'terms', working: workPattern.split(' ').some((part) => part.startsWith(`${names[weekday(date)]}=`)) };
  }
  const known = sameWeekdaysBefore(date).filter((day) => day >= starts && day < today);
  if (known.length === 0) return { from: 'nothing' };
  const count = known.filter((day) => worked.has(day)).length;
  return { from: 'history', working: count * 2 > known.length, worked: count, weeks: known.length };
}

export type Recorded = {
  readonly id: string;
  readonly working: boolean;
  readonly payHundredths: string | null;
  readonly averagePay: boolean;
  readonly overtimeHundredths: string | null;
  readonly partDay: PartDay | null;
  readonly reason: string;
  readonly confirmedBy: string;
  readonly confirmedAt: Date;
};

export type WorkingDay = {
  readonly proposal: Proposal;
  readonly answer: Recorded | null;
  readonly working: boolean | null;
  readonly partWorked: { readonly sickDay: boolean } | null;
};

export function working(proposal: Proposal, recorded: boolean | undefined): boolean | undefined {
  return recorded ?? (proposal.from === 'terms' ? proposal.working : undefined);
}

export type Answer = {
  readonly employmentId: string;
  readonly date: CalendarDate;
  readonly working: boolean;
  readonly reason: string;
  readonly replaces?: string;
  readonly payHundredths?: bigint;
  readonly averagePay?: boolean;
  readonly overtimeHundredths?: bigint;
  readonly partDay?: string;
};

export type OnRecord = {
  readonly switchesOn: CalendarDate | undefined;
  readonly employment: { readonly starts: CalendarDate; readonly ends: CalendarDate | null } | undefined;
  readonly current: string | undefined;
};

export function refusedPartDay(partDay: string | undefined, found: { readonly sickDay: boolean } | null): Refused | undefined {
  if (partDay === undefined) return undefined;
  if (!found) return refused('not_part_day', 'the day has no hours worked beside sick leave');
  if (partDay === 'sick-day' && !found.sickDay) return refused('no_sick_day', 'there is no day of sick leave left to count it as');
  return undefined;
}

export function refusedAnswer({ date, reason, replaces, working: worked, payHundredths, averagePay, overtimeHundredths, partDay }: Answer, { switchesOn, employment, current }: OnRecord): Refused | undefined {
  if (!employment) return refused('unknown_employment', 'there is no such employment');
  if (date < employment.starts || (employment.ends && date > employment.ends)) {
    return refused('not_employed', 'the day is outside the employment');
  }
  if (switchesOn && date < switchesOn) return refused('before_switch', 'the day is before the switch');
  if (!worked && (averagePay || payHundredths !== undefined || overtimeHundredths !== undefined || partDay !== undefined)) {
    return refused('not_working', 'say how a day is paid only when it would have been worked');
  }
  if (partDay !== undefined && !partDays.includes(partDay)) return refused('unknown_choice', 'there is no such way to pay the rest of a day');
  if (payHundredths !== undefined && (payHundredths < 5n || payHundredths > 2400n || payHundredths % 5n)) {
    return refused('bad_hours', 'the hours of a day are up to 24, in steps of 0.05');
  }
  if (overtimeHundredths !== undefined && (overtimeHundredths < 0n || overtimeHundredths + (payHundredths ?? 0n) > 2400n || overtimeHundredths % 5n)) {
    return refused('bad_hours', 'the hours of a day are up to 24, in steps of 0.05');
  }
  if (overtimeHundredths !== undefined && averagePay) {
    return refused('average_has_overtime', 'average daily pay is worked out from what was paid: do not add overtime to it');
  }
  if (!reason.trim() || [...reason].length > mostReasonLength || /\p{Cc}/u.test(reason)) {
    return refused('bad_reason', `give the reason in one line of at most ${mostReasonLength} characters`);
  }
  if (replaces === undefined) {
    if (current !== undefined) return refused('already_answered', 'the day has an answer already: change it instead');
  } else if (replaces !== current) {
    return refused('not_current', 'this has been changed since: look again');
  }
  return undefined;
}
