import type { CalendarDate } from '../../run/dates.ts';
import { Refusal, type RefusalCode } from '../refusals.ts';

export type Dated<T> = {
  readonly from: CalendarDate;
  readonly to: CalendarDate;
  readonly source: string;
  readonly status: 'draft' | 'final';
  readonly value: T;
};

export type DatedTable<T> = {
  readonly missing: RefusalCode;
  readonly rows: readonly Dated<T>[];
};

export function ruleOn<T>(table: DatedTable<T>, date: CalendarDate): Dated<T> {
  const row = table.rows.find((candidate) => candidate.from <= date && date <= candidate.to);
  if (!row) throw new Refusal(table.missing);
  return row;
}
