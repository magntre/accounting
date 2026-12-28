import type { CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { dateOf, readLines, textOf } from '../records/cells.ts';
import { readTime } from '../views/time.ts';

export const openingDaysColumns = ['employee', 'role', 'start', 'date', 'day', 'hours'] as const;

const days = ['worked', 'paid-leave'] as const;
const mostRows = 2000;

export type OpeningDay = {
  readonly row: number;
  readonly employee: string;
  readonly role: string;
  readonly starts: CalendarDate;
  readonly date: CalendarDate;
  readonly day: (typeof days)[number];
  readonly workedSeconds: bigint;
};

export function readOpeningDays(text: string): { values: readonly OpeningDay[] } | { refused: readonly string[] } {
  return readLines(
    text,
    openingDaysColumns,
    'days',
    (line): OpeningDay | undefined => {
      const { row, cell, bad } = line;
      const employee = textOf(line, 'employee', 20);
      const role = textOf(line, 'role', 100);
      const starts = dateOf(line, 'start');
      const date = dateOf(line, 'date');
      const day = days.find((one) => one === cell('day'));
      if (!day) bad('day', `is one of ${days.join(', ')}`);
      const time = readTime(cell('hours'));
      const workedSeconds = time && 'seconds' in time && time.seconds > 0n ? time.seconds : undefined;
      if (time && 'near' in time) bad('hours', `is not a whole minute: write ${time.near.join(' or ')}`);
      else if (workedSeconds === undefined) bad('hours', 'is more than 0 and at most 24, such as 7.5 or 7:20');
      if (!starts || !date || !day || workedSeconds === undefined) return undefined;
      return { row, employee, role, starts, date, day, workedSeconds };
    },
    mostRows,
  );
}
