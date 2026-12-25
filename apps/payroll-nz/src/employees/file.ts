import { parseDate, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { parseCsv, UnreadableCsv } from '../csv.ts';

export const employeeColumns = [
  'employee',
  'name',
  'born',
  'ird_number',
  'ird_last_digits',
  'ird_reference',
  'bank_account',
  'bank_last_digits',
  'bank_reference',
] as const;

type Column = (typeof employeeColumns)[number];

export type HeldElsewhere =
  | { readonly state: 'given-and-valid'; readonly lastDigits: string; readonly reference: string }
  | { readonly state: 'not-given'; readonly lastDigits: null; readonly reference: null };

export type Employee = {
  readonly code: string;
  readonly name: string;
  readonly born: CalendarDate;
  readonly ird: HeldElsewhere;
  readonly bank: HeldElsewhere;
};

export type EmployeeFile = { employees: readonly Employee[] } | { refused: readonly string[] };

const most = 500;
const none = 'none';

export function readEmployees(text: string, today: CalendarDate): EmployeeFile {
  let rows: string[][];
  try {
    rows = parseCsv(text);
  } catch (error) {
    if (!(error instanceof UnreadableCsv)) throw error;
    return { refused: [error.message] };
  }
  const [header, ...body] = rows;
  if (header?.join() !== employeeColumns.join()) return { refused: [`the first line must be ${employeeColumns.join()}`] };
  if (body.length === 0 || body.length > most) return { refused: [`the file has between 1 and ${most} employees`] };
  const refused: string[] = [];
  const employees: Employee[] = [];
  const codes = new Set<string>();
  body.forEach((cells, index) => {
    const row = index + 2;
    if (cells.length !== employeeColumns.length) {
      refused.push(`row ${row}: has ${cells.length} cells, not ${employeeColumns.length}`);
      return;
    }
    const bad = (column: Column, problem: string) => void refused.push(`row ${row}, ${column}: ${problem}`);
    const cell = (column: Column) => cells[employeeColumns.indexOf(column)]!.trim();
    const before = refused.length;
    for (const column of employeeColumns) {
      if (cell(column) === '') bad(column, `is empty: write the value, or ${none} where the column takes it`);
    }
    if (refused.length > before) return;
    const code = textOf(cell('employee'), 20, (problem) => bad('employee', problem));
    if (codes.has(code)) bad('employee', 'is in the file twice');
    codes.add(code);
    const name = textOf(cell('name'), 100, (problem) => bad('name', problem));
    const born = bornOn(cell('born'), today, (problem) => bad('born', problem));
    const ird = heldElsewhere(cell, ['ird_number', 'ird_last_digits', 'ird_reference'], 3, bad);
    const bank = heldElsewhere(cell, ['bank_account', 'bank_last_digits', 'bank_reference'], 4, bad);
    if (refused.length === before) employees.push({ code, name, born: born!, ird: ird!, bank: bank! });
  });
  return refused.length ? { refused } : { employees };
}

function looksLikeAFullNumber(text: string): boolean {
  return /\p{Nd}{8}/u.test(text.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, ''));
}

function textOf(text: string, longest: number, bad: (problem: string) => void): string {
  if ([...text].length > longest) bad(`is longer than ${longest} characters`);
  else if (/^[=+\-@]|\p{Cc}/u.test(text)) bad('starts like a spreadsheet formula or holds a control character');
  else if (looksLikeAFullNumber(text)) bad('holds what looks like a full IRD or bank account number');
  return text;
}

function bornOn(text: string, today: CalendarDate, bad: (problem: string) => void): CalendarDate | undefined {
  try {
    const born = parseDate(text);
    if (born >= '1900-01-01' && born <= today) return born;
  } catch {
    bad('is a date written YYYY-MM-DD');
    return undefined;
  }
  bad('is a date from 1900 to today');
  return undefined;
}

function heldElsewhere(
  cell: (column: Column) => string,
  [stateColumn, digitsColumn, referenceColumn]: readonly [Column, Column, Column],
  digits: number,
  bad: (column: Column, problem: string) => void,
): HeldElsewhere | undefined {
  const state = cell(stateColumn);
  const lastDigits = cell(digitsColumn);
  const reference = cell(referenceColumn);
  if (state === 'not-given') {
    if (lastDigits !== none) bad(digitsColumn, `is ${none} when the number is not given`);
    if (reference !== none) bad(referenceColumn, `is ${none} when the number is not given`);
    return { state, lastDigits: null, reference: null };
  }
  if (state !== 'given-and-valid') {
    bad(stateColumn, 'is given-and-valid or not-given, never the number itself');
    return undefined;
  }
  if (!new RegExp(`^[0-9]{${digits}}$`).test(lastDigits)) bad(digitsColumn, `is the last ${digits} digits only`);
  if (reference === none || !/^[A-Za-z0-9._:-]{1,64}$/.test(reference) || looksLikeAFullNumber(reference)) {
    bad(referenceColumn, 'is the reference to where the full number is held, of letters, digits and . _ : -');
  }
  return { state, lastDigits, reference };
}
