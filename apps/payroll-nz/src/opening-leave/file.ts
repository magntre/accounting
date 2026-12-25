import type { CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { dateOf, none, readLines, textOf, within, type Line } from '../records/cells.ts';

export const openingLeaveColumns = [
  'employee',
  'role',
  'start',
  'annual_since',
  'annual_moved',
  'annual_days',
  'advance_days',
  'cashed_up_days',
  'sick_since',
  'sick_moved',
  'sick_days',
  'alternative_days',
  'unpaid_weeks_agreed',
  'unpaid_weeks_other',
] as const;

type Column = (typeof openingLeaveColumns)[number];

export const allTaken = 'all-taken';
const mostDays = 999n;

export type OpeningLeave = {
  readonly row: number;
  readonly employee: string;
  readonly role: string;
  readonly starts: CalendarDate;
  readonly annualSince: CalendarDate | null;
  readonly annualMoved: string | null;
  readonly annualHundredths: bigint | null;
  readonly advanceHundredths: bigint;
  readonly cashedUpHundredths: bigint;
  readonly sickSince: CalendarDate | null;
  readonly sickMoved: string | null;
  readonly sickHundredths: bigint | null;
  readonly alternativeHundredths: bigint;
  readonly unpaidWeeksAgreed: bigint;
  readonly unpaidWeeksOther: bigint;
};

function daysOf({ cell, bad }: Line<Column>, column: Column): bigint {
  if (cell(column) === none) return 0n;
  const value = within(cell(column), mostDays);
  if (value === undefined) bad(column, `is ${none}, or more than 0 and at most ${mostDays} with at most two decimals`);
  return value ?? 0n;
}

function leftOf({ cell, bad }: Line<Column>, column: Column, since: Column): bigint | null {
  if ((cell(column) === none) !== (cell(since) === none)) {
    bad(column, `is ${none} when ${since} is, and only then`);
    return null;
  }
  if (cell(column) === none) return null;
  if (cell(column) === allTaken) return 0n;
  const value = within(cell(column), mostDays);
  if (value === undefined) bad(column, `is ${allTaken}, or more than 0 and at most ${mostDays} with at most two decimals`);
  return value ?? null;
}

function weeksOf({ cell, bad }: Line<Column>, column: Column): bigint {
  const text = cell(column);
  if (text === none) return 0n;
  if (/^[1-9][0-9]?$/.test(text) && Number(text) <= 52) return BigInt(text);
  bad(column, `is ${none}, or whole weeks from 1 to 52`);
  return 0n;
}

export function readOpeningLeave(text: string): { values: readonly OpeningLeave[] } | { refused: readonly string[] } {
  return readLines(text, openingLeaveColumns, 'records', (line): OpeningLeave | undefined => {
    const { row, cell } = line;
    const employee = textOf(line, 'employee', 20);
    const role = textOf(line, 'role', 100);
    const starts = dateOf(line, 'start');
    const optionalDate = (column: Column) => (cell(column) === none ? null : dateOf(line, column));
    const optionalText = (column: Column) => (cell(column) === none ? null : textOf(line, column, 200));
    const annualSince = optionalDate('annual_since');
    const annualMoved = optionalText('annual_moved');
    const annualHundredths = leftOf(line, 'annual_days', 'annual_since');
    const advanceHundredths = daysOf(line, 'advance_days');
    const cashedUpHundredths = daysOf(line, 'cashed_up_days');
    const sickSince = optionalDate('sick_since');
    const sickMoved = optionalText('sick_moved');
    const sickHundredths = leftOf(line, 'sick_days', 'sick_since');
    const alternativeHundredths = daysOf(line, 'alternative_days');
    const unpaidWeeksAgreed = weeksOf(line, 'unpaid_weeks_agreed');
    const unpaidWeeksOther = weeksOf(line, 'unpaid_weeks_other');
    if (!starts || annualSince === undefined || sickSince === undefined) return undefined;
    return {
      row,
      employee,
      role,
      starts,
      annualSince,
      annualMoved,
      annualHundredths,
      advanceHundredths,
      cashedUpHundredths,
      sickSince,
      sickMoved,
      sickHundredths,
      alternativeHundredths,
      unpaidWeeksAgreed,
      unpaidWeeksOther,
    };
  });
}
