import type { CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { refused, type Refused } from '../../../../libs/signin/src/refused.ts';

export type Entry = {
  readonly employmentId: string;
  readonly date: CalendarDate;
  readonly ordinaryHundredths: bigint;
  readonly overtimeHundredths: bigint;
  readonly replaces?: string;
};

export type OnRecord = {
  readonly today: CalendarDate;
  readonly switchesOn: CalendarDate | undefined;
  readonly employment: { readonly starts: CalendarDate; readonly ends: CalendarDate | null } | undefined;
  readonly current: string | undefined;
};

export function refusedEntry(entry: Entry, { today, switchesOn, employment, current }: OnRecord): Refused | undefined {
  const { date, ordinaryHundredths, overtimeHundredths, replaces } = entry;
  const total = ordinaryHundredths + overtimeHundredths;
  if (!employment) return refused('unknown_employment', 'there is no such employment');
  if (ordinaryHundredths < 0n || overtimeHundredths < 0n || total > 2400n) {
    return refused('bad_hours', 'a day holds 0 to 24 hours');
  }
  if (date > today) return refused('future_date', 'hours are entered once worked, not ahead');
  if (date < employment.starts || (employment.ends && date > employment.ends)) {
    return refused('not_employed', 'the day is outside the employment');
  }
  if (switchesOn && date < switchesOn) {
    return refused('before_switch', 'the day is before the switch: it belongs to the opening days');
  }
  if (replaces === undefined) {
    if (current !== undefined) return refused('already_entered', 'the day has hours already: correct them instead');
    if (total === 0n) return refused('no_hours', 'enter the hours worked');
  } else if (replaces !== current) {
    return refused('not_current', 'these hours have been corrected since: look again');
  }
  return undefined;
}

export type Approving = { readonly approver: string; readonly enteredBy: string; readonly othersMayApprove: boolean };

export function refusedOwnEntry({ approver, enteredBy, othersMayApprove }: Approving): Refused | undefined {
  return approver === enteredBy && othersMayApprove
    ? refused('own_entry', 'you entered this: another user who may approve it has to')
    : undefined;
}
