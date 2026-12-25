import type { CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { dateOf, none, readLines, textOf } from '../records/cells.ts';

export const employmentColumns = ['employee', 'role', 'start', 'end', 'end_reason', 'continues_role', 'continues_start'] as const;

export type Employment = {
  readonly row: number;
  readonly employee: string;
  readonly role: string;
  readonly starts: CalendarDate;
  readonly ends: CalendarDate | null;
  readonly endReason: string | null;
  readonly continues: { readonly role: string; readonly starts: CalendarDate } | null;
};

export function readEmployments(text: string): { values: readonly Employment[] } | { refused: readonly string[] } {
  return readLines(text, employmentColumns, 'employments', (line): Employment | undefined => {
    const { row, cell, bad } = line;
    const employee = textOf(line, 'employee', 20);
    const role = textOf(line, 'role', 100);
    const starts = dateOf(line, 'start');
    const ends = cell('end') === none ? null : dateOf(line, 'end');
    const endReason = cell('end_reason') === none ? null : textOf(line, 'end_reason', 200);
    if ((cell('end') === none) !== (endReason === null)) bad('end_reason', `is given with an end, and ${none} without one`);
    const earlierRole = cell('continues_role') === none ? null : textOf(line, 'continues_role', 100);
    const earlierStart = cell('continues_start') === none ? null : dateOf(line, 'continues_start');
    if ((cell('continues_role') === none) !== (cell('continues_start') === none)) {
      bad('continues_start', `is given with continues_role, and ${none} without it`);
    }
    if (starts === undefined || ends === undefined || earlierStart === undefined) return undefined;
    if (ends && ends < starts) bad('end', 'is on or after the start');
    const continues = earlierRole !== null && earlierStart !== null ? { role: earlierRole, starts: earlierStart } : null;
    return { row, employee, role, starts, ends, endReason, continues };
  });
}
