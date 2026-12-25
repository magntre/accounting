import { annualHolidayPay } from '../../../libs/payroll-nz/src/nz/calc/annual-holiday.ts';
import { addDays, addYears, parseDate, type CalendarDate } from '../../../libs/payroll-nz/src/run/dates.ts';
import { InvalidInput } from '../../../libs/payroll-nz/src/run/invalid-input.ts';
import { parseNzd, type Money } from '../../../libs/payroll-nz/src/run/money.ts';

export const leaveColumns = ['period_start', 'period_end', 'gross', 'leave_days', 'leave_pay', 'employed_since', 'days_in_week', 'ordinary_weekly_pay'] as const;

type LeaveColumn = (typeof leaveColumns)[number];
export type LeaveRow = (column: LeaveColumn) => string;

export class NotCompared extends Error {}

const periodColumns: readonly LeaveColumn[] = ['period_start', 'period_end', 'gross'];

function field<Value>(row: LeaveRow, column: LeaveColumn, parse: (text: string) => Value): Value {
  try {
    return parse(row(column));
  } catch (error) {
    if (!(error instanceof InvalidInput)) throw error;
    throw new NotCompared(`${column}: ${error.message}`);
  }
}

export function holidayPayOf(row: LeaveRow, others: readonly LeaveRow[]): { expected: Money; ours: Money } | null {
  const withLeave = row('leave_days') !== '' || row('leave_pay') !== '';
  for (const column of withLeave ? leaveColumns : periodColumns) {
    if (row(column) === '') throw new NotCompared(`${withLeave ? 'A pay with leave' : 'A pay period'} needs ${column}.`);
  }
  const from = field(row, 'period_start', parseDate);
  field(row, 'period_end', parseDate);
  field(row, 'gross', parseNzd);
  if (!withLeave) return null;
  const employedSince = field(row, 'employed_since', parseDate);
  const { history, lastPayPeriod } = historyBefore(from, employedSince, others);
  const { pay } = annualHolidayPay({
    employedSince,
    leavePayPeriodStartsOn: from,
    daysInHundredths: hundredths(row('leave_days'), 'leave_days'),
    week: { daysInHundredths: hundredths(row('days_in_week'), 'days_in_week'), agreedBy: 'the file', agreedOn: from },
    lastPayPeriod,
    payments: history.map(({ to, gross }) => ({ earnedOn: to, amount: gross, kind: 'time-worked', contractual: true, regular: true })),
    ordinaryWeeklyPay: field(row, 'ordinary_weekly_pay', parseNzd),
    unpaidLeaveWeeks: { agreedToCount: 0n, notAgreed: 0n },
  });
  return { expected: field(row, 'leave_pay', parseNzd), ours: pay };
}

function historyBefore(from: CalendarDate, employedSince: CalendarDate, others: readonly LeaveRow[]) {
  const earlier = others
    .map(payPeriod)
    .filter((period) => period.to < from)
    .sort((a, b) => a.to.localeCompare(b.to));
  const last = earlier.at(-1);
  if (!last) throw new NotCompared('The file has no pay period before this one: add the earlier pay periods.');
  const yearStart = addDays(addYears(last.to, -1), 1);
  const startedInTheYear = employedSince >= yearStart;
  const year = earlier.filter(
    (period) => period.from >= yearStart || (startedInTheYear && period.from <= employedSince && period.to >= employedSince),
  );
  const first = year[0];
  const reachesBack = first && (first.from <= employedSince || first.from <= addDays(last.to, -363));
  const unbroken =
    year.every((period, index) => addDays(period.to, 1) === (year[index + 1]?.from ?? from)) &&
    earlier.every((period) => year.includes(period) || (first !== undefined && period.to < first.from));
  if (!reachesBack || !unbroken) {
    throw new NotCompared(
      'The pay periods before this one do not run unbroken over the last 12 months, or since employment began: look for one that is missing, overlaps another or has its own line above.',
    );
  }
  return { history: year, lastPayPeriod: last };
}

function payPeriod(row: LeaveRow) {
  try {
    return { from: parseDate(row('period_start')), to: parseDate(row('period_end')), gross: parseNzd(row('gross')) };
  } catch {
    throw new NotCompared('Another pay period in the file cannot be read: correct the row reported for it.');
  }
}

function hundredths(text: string, column: LeaveColumn): bigint {
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(text)) throw new NotCompared(`${column} is a number of days such as 5 or 2.5.`);
  return parseNzd(text).minor;
}
