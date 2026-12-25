import { parseDate, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { InvalidInput } from '../../../../libs/payroll-nz/src/run/invalid-input.ts';
import { parseNzd } from '../../../../libs/payroll-nz/src/run/money.ts';
import { parseCsv, UnreadableCsv } from '../csv.ts';

export const none = 'none';
const most = 500;

export type Line<Column> = {
  readonly row: number;
  readonly cell: (column: Column) => string;
  readonly bad: (column: Column, problem: string) => void;
};

export function readLines<Column extends string, Value>(
  text: string,
  columns: readonly Column[],
  things: string,
  read: (line: Line<Column>) => Value | undefined,
  longest = most,
): { values: readonly Value[] } | { refused: readonly string[] } {
  let rows: string[][];
  try {
    rows = parseCsv(text);
  } catch (error) {
    if (!(error instanceof UnreadableCsv)) throw error;
    return { refused: [error.message] };
  }
  const [header, ...body] = rows;
  if (header?.join() !== columns.join()) return { refused: [`the first line must be ${columns.join()}`] };
  if (body.length === 0 || body.length > longest) return { refused: [`the file has between 1 and ${longest} ${things}`] };
  const refused: string[] = [];
  const values: Value[] = [];
  body.forEach((cells, index) => {
    const row = index + 2;
    if (cells.length !== columns.length) {
      refused.push(`row ${row}: has ${cells.length} cells, not ${columns.length}`);
      return;
    }
    const before = refused.length;
    const bad = (column: Column, problem: string) => void refused.push(`row ${row}, ${column}: ${problem}`);
    const cell = (column: Column) => cells[columns.indexOf(column)]!.trim();
    for (const column of columns) {
      if (cell(column) === '') bad(column, `is empty: write the value, or ${none} where the column takes it`);
    }
    if (refused.length > before) return;
    const value = read({ row, cell, bad });
    if (value !== undefined && refused.length === before) values.push(value);
  });
  return refused.length ? { refused } : { values };
}

export function looksLikeAFullNumber(text: string): boolean {
  return /\p{Nd}{8}/u.test(text.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, ''));
}

export function textOf<Column>({ cell, bad }: Line<Column>, column: Column, longest: number): string {
  const text = cell(column);
  if ([...text].length > longest) bad(column, `is longer than ${longest} characters`);
  else if (/^[=+\-@]|\p{Cc}/u.test(text)) bad(column, 'starts like a spreadsheet formula or holds a control character');
  else if (looksLikeAFullNumber(text)) bad(column, 'holds what looks like a full IRD or bank account number');
  return text;
}

export function dateOf<Column>({ cell, bad }: Line<Column>, column: Column): CalendarDate | undefined {
  try {
    const date = parseDate(cell(column));
    if (date >= '1900-01-01') return date;
    bad(column, 'is a date from 1900 on');
  } catch {
    bad(column, 'is a date written YYYY-MM-DD');
  }
  return undefined;
}

export function within(text: string, most: bigint): bigint | undefined {
  try {
    const { minor } = parseNzd(text);
    return minor > 0n && minor <= most * 100n ? minor : undefined;
  } catch (error) {
    if (!(error instanceof InvalidInput)) throw error;
    return undefined;
  }
}

export function decimalOf(hundredths: bigint): string {
  const fraction = String(hundredths % 100n).padStart(2, '0').replace(/0+$/, '');
  return fraction ? `${hundredths / 100n}.${fraction}` : `${hundredths / 100n}`;
}

export function csvLine(cells: readonly (string | null)[]): string {
  return cells.map((value) => value ?? none).map((value) => (/[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value)).join();
}
