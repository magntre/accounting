import type { hoursPage } from '../../../../payroll-nz/src/views/hours.ts';
import { readHours, type Wire } from '../days.ts';

export type Week = Wire<ReturnType<typeof hoursPage>>;
export type Row = Week['rows'][number];
export type Cell = Row['cells'][number];

export type Entry = {
  employmentId: string;
  date: string;
  ordinarySeconds: string;
  overtimeSeconds: string;
  replaces?: string;
};

export const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function entryOf(employmentId: string, { date, record }: Pick<Cell, 'date' | 'record'>, ordinary: string, overtime: string): Entry | undefined {
  const ordinarySeconds = readHours(ordinary);
  const overtimeSeconds = readHours(overtime);
  if (ordinarySeconds === undefined || overtimeSeconds === undefined) return undefined;
  return { employmentId, date, ordinarySeconds, overtimeSeconds, ...(record && { replaces: record.id }) };
}
