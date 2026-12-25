import type { CalendarDate } from '../../run/dates.ts';
import { ruleOn } from '../rules/dated.ts';
import { leaveRules, type LeaveRules } from '../rules/leave.ts';

export type LeaveTiming = {
  readonly employedSince: CalendarDate;
  readonly leavePayPeriodStartsOn: CalendarDate;
};

export function leaveRulesFor({ employedSince, leavePayPeriodStartsOn }: LeaveTiming): LeaveRules {
  const decidedOn = employedSince > leavePayPeriodStartsOn ? employedSince : leavePayPeriodStartsOn;
  return ruleOn(leaveRules, decidedOn).value;
}
