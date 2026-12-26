import { deductionsFor, periodsPerYear } from '../../../libs/payroll-nz/src/nz/calc/paye.ts';
import { esctOn, esctRate, kiwisaverContributions, type DeductionNotice } from '../../../libs/payroll-nz/src/nz/calc/kiwisaver.ts';
import { parseTaxCode } from '../../../libs/payroll-nz/src/nz/calc/tax-code.ts';
import { Refusal } from '../../../libs/payroll-nz/src/nz/refusals.ts';
import type { PayFrequency } from '../../../libs/payroll-nz/src/nz/rules/paye.ts';
import { addDays, addYears, parseDate } from '../../../libs/payroll-nz/src/run/dates.ts';
import { InvalidInput } from '../../../libs/payroll-nz/src/run/invalid-input.ts';
import { parseNzd, type Money } from '../../../libs/payroll-nz/src/run/money.ts';
import { parseCsv, UnreadableCsv } from './csv.ts';
import { holidayPayOf, leaveColumns, NotCompared } from './leave.ts';

const required = ['pay_date', 'frequency', 'tax_code', 'gross', 'paye'] as const;
const compared = ['student_loan', 'kiwisaver_employee', 'kiwisaver_employer', 'esct'] as const;
const settings = ['kiwisaver_rate', 'born_on', 'esct_rate', 'esct_threshold'] as const;
const amounts = ['paye', ...compared] as const;
const taxColumns: readonly string[] = [...required, ...compared, ...settings];

type Column = (typeof required)[number] | (typeof compared)[number] | (typeof settings)[number];
type Cell = (column: Column) => string;

const kiwisaverRates: Readonly<Record<string, DeductionNotice['deduct']>> = {
  '': 'default',
  '3': 'reduced',
  '3.5': { basisPoints: 350n },
  '4': { basisPoints: 400n },
  '6': { basisPoints: 600n },
  '8': { basisPoints: 800n },
  '10': { basisPoints: 1000n },
  none: 'nothing',
};

const esctRatesByPercent: Readonly<Record<string, bigint>> = { '10.5': 1050n, '17.5': 1750n, '30': 3000n, '33': 3300n, '39': 3900n };

export type Report = {
  readonly lines: readonly string[];
  readonly rows: number;
  readonly values: number;
  readonly differences: number;
  readonly notCompared: number;
};

export function compare(files: readonly string[]): Report {
  const lines: string[] = [];
  const total = { rows: 0, values: 0, differences: 0, notCompared: 0 };
  files.forEach((text, index) => {
    const file = `file ${index + 1}`;
    const skip = (where: string, why: string): void => {
      total.notCompared += 1;
      lines.push(`${where}: not compared: ${why}`);
    };
    let table: string[][];
    try {
      table = parseCsv(text);
    } catch (error) {
      return skip(file, reason(error));
    }
    const [header = [], ...rows] = table;
    const names = header.map((name) => name.trim().toLowerCase());
    const skipFile = (why: string): void => {
      const unread = rows.filter((cells) => cells.some((cell) => cell.trim() !== '')).length;
      total.rows += unread;
      total.notCompared += Math.max(unread - 1, 0);
      skip(file, why);
    };
    const leave = names.includes('leave_days');
    const needed: readonly string[] = leave ? leaveColumns : required;
    const known: readonly string[] = leave ? leaveColumns : taxColumns;
    const missing = needed.filter((name) => !names.includes(name));
    if (missing.length > 0) return skipFile(`needs the columns ${missing.join(', ')}.`);
    const repeated = known.filter((name) => names.indexOf(name) !== names.lastIndexOf(name));
    if (repeated.length > 0) return skipFile(`has a column twice: ${repeated.join(', ')}.`);
    const ignored = names.filter((name) => !known.includes(name)).length;
    if (ignored > 0) lines.push(`${file}: ${ignored} columns are not read.`);
    const taxInLeaveFile = leave ? amounts.filter((name) => names.includes(name)) : [];
    if (taxInLeaveFile.length > 0) {
      total.notCompared += 1;
      lines.push(`${file}: ${taxInLeaveFile.join(', ')} not compared in a file with leave_days: remove those columns to pass.`);
    }
    const absent = leave ? [] : compared.filter((name) => !names.includes(name));
    if (absent.length > 0) lines.push(`${file}: has no column ${absent.join(', ')}, so it is not compared.`);
    const value = (name: string, expected: Money, ours: Money, where: string): void => {
      total.values += 1;
      if (ours.minor === expected.minor) return;
      total.differences += 1;
      lines.push(`${where}: ${name}: expected ${dollars(expected)}, ours ${dollars(ours)}`);
    };
    const read = (cells: readonly string[]) => (column: string): string => cells[names.indexOf(column)]?.trim() ?? '';
    const filledRows = rows.filter((cells) => cells.length === names.length && cells.some((cell) => cell.trim() !== ''));
    const payPeriods = filledRows.map(read);
    rows.forEach((cells, rowIndex) => {
      if (cells.every((cell) => cell.trim() === '')) return;
      const where = `${file} row ${rowIndex + 2}`;
      total.rows += 1;
      try {
        if (cells.length !== names.length) throw new NotCompared('It does not have as many cells as the header.');
        const cell = read(cells);
        if (leave) {
          const found = holidayPayOf(cell, payPeriods);
          if (found) value('leave_pay', found.expected, found.ours, where);
          return;
        }
        const ours = calculate(cell);
        if (cell('paye') === '') throw new NotCompared('It has no PAYE amount: write 0 where none was deducted.');
        const filled = amounts.filter((column) => cell(column) !== '');
        for (const column of filled) {
          const expected = parseNzd(cell(column));
          const found = ours[column];
          if (!found) throw new NotCompared(`Nothing to work ${column} out from.`);
          value(column, expected, found, where);
        }
      } catch (error) {
        skip(where, reason(error));
      }
    });
  });
  return { lines, ...total };
}

function calculate(cell: Cell): Partial<Record<(typeof amounts)[number], Money>> {
  const payDate = parseDate(cell('pay_date'));
  const frequency = cell('frequency');
  if (!Object.hasOwn(periodsPerYear, frequency)) throw new NotCompared('frequency is weekly, fortnightly, four-weekly or monthly.');
  const gross = parseNzd(cell('gross'));
  const taxCode = parseTaxCode(cell('tax_code'));
  const { paye, studentLoan } = deductionsFor({ payDate, frequency: frequency as PayFrequency, taxCode, gross });
  const tax = { paye, student_loan: studentLoan };
  if (cell('kiwisaver_employee') === '' && cell('kiwisaver_employer') === '' && cell('esct') === '') return tax;

  const rate = cell('kiwisaver_rate').toLowerCase();
  if (!Object.hasOwn(kiwisaverRates, rate)) throw new NotCompared('kiwisaver_rate is 3, 3.5, 4, 6, 8, 10, none or empty.');
  const { employee, employer } = kiwisaverContributions({
    membership: rate === 'none' ? 'not-a-member' : 'member',
    payDate,
    calculatedOn: payDate,
    bornOn: cell('born_on') === '' ? addYears(payDate, -30) : parseDate(cell('born_on')),
    deductionBase: gross,
    employerBase: gross,
    notices: [{ receivedOn: addDays(payDate, -1), deduct: kiwisaverRates[rate]! }],
    employerUsesReducedRate: rate === '3',
    contribution: 'on-top-of-pay',
  });
  const found = { ...tax, kiwisaver_employee: employee, kiwisaver_employer: employer };
  if (cell('esct') === '') return found;
  return { ...found, esct: esctOn(employer, esctRateFor(cell, payDate)) };
}

function esctRateFor(cell: Cell, payDate: ReturnType<typeof parseDate>): bigint {
  const percent = cell('esct_rate');
  if (percent !== '') {
    if (!Object.hasOwn(esctRatesByPercent, percent)) throw new NotCompared('esct_rate is 10.5, 17.5, 30, 33 or 39.');
    return esctRatesByPercent[percent]!;
  }
  if (cell('esct_threshold') === '') throw new NotCompared('esct needs esct_rate or esct_threshold.');
  return esctRate({ payDate, thresholdAmount: parseNzd(cell('esct_threshold')), pastEmployee: false });
}

export function reason(error: unknown): string {
  const safe = [NotCompared, UnreadableCsv, InvalidInput, Refusal].some((kind) => error instanceof kind);
  if (safe) return (error as Error).message;
  const kind = error instanceof Error ? error.name : 'error';
  return `An unexpected ${kind}: its message is withheld as it may hold data.`;
}

export function dollars({ minor }: Money): string {
  const size = minor < 0n ? -minor : minor;
  return `${minor < 0n ? '-' : ''}${size / 100n}.${String(size % 100n).padStart(2, '0')}`;
}
