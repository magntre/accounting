import type { CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { refused, type Refused } from '../../../../libs/signin/src/refused.ts';

export type Day = {
  readonly employmentId: string;
  readonly date: CalendarDate;
  readonly replaces?: string;
};

export type OnRecord = {
  readonly today: CalendarDate;
  readonly switchesOn: CalendarDate | undefined;
  readonly employment: { readonly starts: CalendarDate; readonly ends: CalendarDate | null } | undefined;
  readonly current: string | undefined;
};

export function refusedDay(
  { date, replaces }: Day,
  seconds: readonly bigint[],
  { switchesOn, employment, current }: OnRecord,
  what: 'hours' | 'leave',
): Refused | undefined {
  const total = seconds.reduce((sum, one) => sum + one, 0n);
  if (!employment) return refused('unknown_employment', 'there is no such employment');
  if (seconds.some((one) => one < 0n) || total > 86_400n) return refused('bad_hours', 'a day holds 0 to 24 hours');
  if (seconds.some((one) => one % 60n)) return refused('not_whole_minutes', 'hours are kept in whole minutes');
  const takenOff = replaces !== undefined && total === 0n;
  if (!takenOff && (date < employment.starts || (employment.ends && date > employment.ends))) {
    return refused('not_employed', 'the day is outside the employment');
  }
  if (switchesOn && date < switchesOn) {
    return refused('before_switch', 'the day is before the switch: it belongs to the opening days');
  }
  if (replaces === undefined) {
    if (current !== undefined) return refused('already_entered', `the day has ${what} already: correct it instead`);
    if (total === 0n) return refused('no_hours', 'enter the hours');
  } else if (replaces !== current) {
    return refused('not_current', 'this has been corrected since: look again');
  }
  return undefined;
}

export type Approving = { readonly approver: string; readonly enteredBy: string; readonly othersMayApprove: boolean };

export function refusedOwnEntry({ approver, enteredBy, othersMayApprove }: Approving): Refused | undefined {
  return approver === enteredBy && othersMayApprove
    ? refused('own_entry', 'you entered this: another user who may approve it has to')
    : undefined;
}
