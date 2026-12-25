import type { CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { dateOf, looksLikeAFullNumber, none, readLines, textOf, type Line } from '../records/cells.ts';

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

export function readEmployees(text: string, today: CalendarDate): EmployeeFile {
  const codes = new Set<string>();
  const read = readLines(text, employeeColumns, 'employees', (line): Employee => {
    const code = textOf(line, 'employee', 20);
    if (codes.has(code)) line.bad('employee', 'is in the file twice');
    codes.add(code);
    const name = textOf(line, 'name', 100);
    const born = dateOf(line, 'born');
    if (born && born > today) line.bad('born', 'is a date from 1900 to today');
    const ird = heldElsewhere(line, ['ird_number', 'ird_last_digits', 'ird_reference'], 3);
    const bank = heldElsewhere(line, ['bank_account', 'bank_last_digits', 'bank_reference'], 4);
    return { code, name, born: born!, ird: ird!, bank: bank! };
  });
  return 'refused' in read ? read : { employees: read.values };
}

function heldElsewhere(
  { cell, bad }: Line<Column>,
  [stateColumn, digitsColumn, referenceColumn]: readonly [Column, Column, Column],
  digits: number,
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
