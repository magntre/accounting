import { addDays, addMonths, type CalendarDate } from '../../run/dates.ts';
import { ruleOn } from '../rules/dated.ts';
import { leaveRules, type LeaveRules } from '../rules/leave.ts';

export type LeaveTiming = {
  readonly employedSince: CalendarDate;
  readonly leavePayPeriodStartsOn: CalendarDate;
};

export function leaveDecidedOn({ employedSince, leavePayPeriodStartsOn }: LeaveTiming): CalendarDate {
  return employedSince > leavePayPeriodStartsOn ? employedSince : leavePayPeriodStartsOn;
}

export function leaveRulesFor(timing: LeaveTiming): LeaveRules {
  return ruleOn(leaveRules, leaveDecidedOn(timing)).value;
}

export function completedOn(since: CalendarDate, months: number): CalendarDate {
  const date = addMonths(since, months);
  return date.slice(8) === since.slice(8) ? date : addDays(date, 1);
}
