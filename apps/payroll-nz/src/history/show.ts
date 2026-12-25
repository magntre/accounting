import { addDays, addYears, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { nzd } from '../../../../libs/payroll-nz/src/run/money.ts';
import { grossBetween, grossInLastDays, total, type Payment } from '../../../../libs/payroll-nz/src/nz/calc/earnings.ts';
import { leaveRules } from '../../../../libs/payroll-nz/src/nz/rules/leave.ts';
import { ruleOn } from '../../../../libs/payroll-nz/src/nz/rules/dated.ts';
import { dollars } from '../compare.ts';
import type { Stored as Employment } from '../employments/plan.ts';
import { openingDaysColumns } from '../opening-days/file.ts';
import type { Stored as Day } from '../opening-days/plan.ts';
import { dayLine } from '../opening-days/store.ts';
import { openingLeaveColumns } from '../opening-leave/file.ts';
import type { Stored as Leave } from '../opening-leave/plan.ts';
import { leaveLine } from '../opening-leave/store.ts';
import { openingPayColumns } from '../opening-pay/file.ts';
import type { Stored as Paid } from '../opening-pay/plan.ts';
import { paymentLine } from '../opening-pay/store.ts';

export type History = {
  readonly employments: readonly Employment[];
  readonly payments: readonly Paid[];
  readonly days: readonly Day[];
  readonly leave: readonly Leave[];
};

type Named = { readonly employee: string; readonly role: string; readonly starts: CalendarDate };

function earned(payments: readonly Paid[]): string[] {
  const end = payments.map(({ periodEnd }) => periodEnd).sort().at(-1);
  if (!end) return [];
  const { ordinaryPayWindowDays } = ruleOn(leaveRules, end).value;
  const all: Payment[] = payments.map((paid) => ({ ...paid, amount: nzd(paid.amountCents) }));
  const gross = (counted: readonly Payment[]) => dollars(nzd(total(counted)));
  const yearStart = addDays(addYears(end, -1), 1);
  return [
    `gross earnings in the ${ordinaryPayWindowDays} days to ${end}: ${gross(grossInLastDays(all, end, ordinaryPayWindowDays))}`,
    `gross earnings in the 12 months to ${end}: ${gross(grossBetween(all, yearStart, end))}`,
  ];
}

function worked(days: readonly Day[], payments: readonly Paid[]): string[] {
  const end = payments.map(({ periodEnd }) => periodEnd).sort().at(-1);
  if (!end || !days.length) return [];
  const { dailyPayWindowDays } = ruleOn(leaveRules, end).value;
  const from = addDays(end, 1 - dailyPayWindowDays);
  const dates = new Set(days.filter(({ date }) => from <= date && date <= end).map(({ date }) => date));
  return [`days worked or on paid leave in the ${dailyPayWindowDays} days to ${end}: ${dates.size}`];
}

function section(title: string, columns: readonly string[], lines: readonly string[]): string[] {
  return lines.length ? [columns.join(), ...lines] : [`${title}: none`];
}

function chains(employments: readonly Employment[]): readonly (readonly Employment[])[] {
  const before = ({ continuesId }: Employment): Employment[] => {
    const earlier = employments.find(({ id }) => id === continuesId);
    return earlier ? [...before(earlier), earlier] : [];
  };
  const continued = new Set(employments.map(({ continuesId }) => continuesId));
  return employments.filter(({ id }) => !continued.has(id)).map((last) => [...before(last), last]);
}

export function showHistory(history: History, employee: string, switchesOn: CalendarDate | null): string[] | undefined {
  const employments = history.employments.filter((one) => one.employee === employee);
  if (!employments.length) return undefined;
  return [
    `switch date: ${switchesOn ?? 'none'}`,
    ...chains(employments).flatMap((chain) => {
      const theirs = <T extends Named>(all: readonly T[]) =>
        chain.flatMap(({ role, starts }) =>
          all.filter((one) => one.employee === employee && one.role === role && one.starts === starts),
        );
      const payments = theirs(history.payments);
      const days = theirs(history.days);
      return [
        '',
        `employment: ${chain.map(({ role, starts }) => `${role} from ${starts}`).join(', continued as ')}`,
        ...earned(payments),
        ...worked(days, payments),
        ...section('opening leave', openingLeaveColumns, theirs(history.leave).map(leaveLine)),
        ...section('opening pay', openingPayColumns, payments.map(paymentLine)),
        ...section('opening days', openingDaysColumns, days.map(dayLine)),
      ];
    }),
  ];
}
