import type { CalendarDate } from '../../run/dates.ts';
import { InvalidInput } from '../../run/invalid-input.ts';
import { Refusal } from '../refusals.ts';
import { ruleOn } from '../rules/dated.ts';
import { paidLeaveRules, type PaidLeaveRules } from '../rules/leave.ts';
import { completedOn, leaveDecidedOn, leaveRulesFor, type LeaveTiming } from './leave-timing.ts';

export type PaidLeave = LeaveTiming & {
  readonly kind: 'sick' | 'familyViolence';
  readonly on: CalendarDate;
  readonly daysTakenOn: readonly CalendarDate[];
  readonly lastEntitlement?: { readonly from: CalendarDate; readonly days: bigint };
};

export type PaidLeaveBalance = { readonly days: bigint; readonly nextEntitlementOn: CalendarDate };

export function paidLeaveBalance(leave: PaidLeave): PaidLeaveBalance {
  const rules = paidRules(leave);
  const { daysAYear, mostCarriedOver } = rules[leave.kind];
  const first = leave.lastEntitlement ?? { from: completedOn(leave.employedSince, rules.qualifyingMonths), days: daysAYear };
  if (first.days < 0n || first.days > daysAYear + mostCarriedOver) {
    throw new InvalidInput('invalid-leave', 'The days of the last entitlement are more than the Act gives, or less than none.');
  }
  const taken = [...leave.daysTakenOn].sort();
  if (new Set(taken).size !== taken.length) throw new InvalidInput('invalid-leave', 'A day of leave is listed twice.');
  if (taken.some((day) => day < first.from)) {
    if (!leave.lastEntitlement) throw new Refusal('leave-in-advance');
    throw new InvalidInput('invalid-leave', 'Give only the days taken since the last entitlement began.');
  }
  if (leave.on < first.from) {
    if (!leave.lastEntitlement) return { days: 0n, nextEntitlementOn: first.from };
    throw new InvalidInput('invalid-leave', 'The date asked about is before the last entitlement began.');
  }
  let days = first.days;
  let from = first.from;
  for (let year = 1; ; year += 1) {
    const next = completedOn(first.from, 12 * year);
    days -= BigInt(taken.filter((day) => from <= day && day < next && day <= leave.on).length);
    if (days < 0n) throw new Refusal('leave-in-advance');
    if (leave.on < next) return { days, nextEntitlementOn: next };
    days = daysAYear + (days < mostCarriedOver ? days : mostCarriedOver);
    from = next;
  }
}

export type Bereavement = LeaveTiming & {
  readonly on: CalendarDate;
  readonly listedInTheAct: bigint;
  readonly acceptedByTheEmployer: bigint;
};

export function bereavementDays(leave: Bereavement): bigint {
  const { bereavementDays: each, qualifyingMonths } = paidRules(leave);
  if (leave.on < completedOn(leave.employedSince, qualifyingMonths)) throw new Refusal('leave-in-advance');
  if (leave.listedInTheAct < 0n || leave.acceptedByTheEmployer < 0n) {
    throw new InvalidInput('invalid-leave', 'The number of bereavements cannot be negative.');
  }
  return leave.listedInTheAct * each.listedInTheAct + leave.acceptedByTheEmployer * each.acceptedByTheEmployer;
}

function paidRules(timing: LeaveTiming): PaidLeaveRules {
  leaveRulesFor(timing);
  return ruleOn(paidLeaveRules, leaveDecidedOn(timing)).value;
}
