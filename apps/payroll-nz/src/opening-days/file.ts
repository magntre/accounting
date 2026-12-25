import type { CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { dateOf, readLines, textOf, within } from '../records/cells.ts';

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
  readonly hoursHundredths: bigint;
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
      const hoursHundredths = within(cell('hours'), 24n);
      if (hoursHundredths === undefined) bad('hours', 'is more than 0 and at most 24 with at most two decimals');
      if (!starts || !date || !day || hoursHundredths === undefined) return undefined;
      return { row, employee, role, starts, date, day, hoursHundredths };
    },
    mostRows,
  );
}
