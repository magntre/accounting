import { lineDate, signedAmount } from '../bank/statement.ts';
import { readCsv } from '../csv.ts';
import { formatAmount } from '../money.ts';
import { refusedAll, type Refusal, type Refused } from '../refusal.ts';
import type { Mapping } from './mapping.ts';

export const fileBytes = 20 * 1024 * 1024;
export const fileRows = 200_000;
const mostStored = 9_223_372_036_854_775_807n;

export type Row = {
  row: number;
  date: string | null;
  account: string;
  description: string;
  reference: string;
  debit: bigint;
  credit: bigint;
};
export type Skipped = { row: number; reason: 'total' | 'ignored' | 'no_amount' };
export type Read = { rows: Row[]; skipped: Skipped[]; unused: string[]; debit: bigint; credit: bigint };
export type Year = { currency: string; startsOn: string; endsOn: string };

const tidy = (text: string) => text.replace(/[\s\p{Cc}]+/gu, ' ').trim();

export function readHistory(bytes: Uint8Array, mapping: Mapping, year: Year): Read | Refused {
  const { account, amounts, date, description, reference, total, ignore } = mapping;
  const sides = 'amount' in amounts ? [amounts.amount] : [amounts.debit, amounts.credit];
  const markers = [...ignore, ...(total ? [total] : [])].map(({ column }) => column);
  const header = [...new Set([account, ...sides, ...(date ? [date.column] : []), ...description, ...(reference ? [reference] : []), ...markers])];
  const file = readCsv(bytes, { header, maxBytes: fileBytes, maxRows: fileRows, skip: mapping.skip });
  if ('refused' in file) return file;
  const problems: Refusal[] = [];
  const read: Read = { rows: [], skipped: [], unused: file.unused, debit: 0n, credit: 0n };
  const totals: { row: number; net: bigint; debit: bigint; credit: bigint }[] = [];
  const columns = { debit: 0n, credit: 0n };
  for (const { row, fields } of file.rows) {
    const bad = (code: string, message: string, column?: string) => problems.push({ code, row, column, message });
    const isTotal = total !== undefined && fields[total.column].trim() === total.text;
    if (!isTotal && ignore.some(({ column, text }) => fields[column].trim().startsWith(text))) {
      read.skipped.push({ row, reason: 'ignored' });
      continue;
    }
    const values = sides.map((column) => {
      const given = fields[column].trim();
      const amount = given ? signedAmount(given, year.currency) : 0n;
      if (amount === undefined) bad('bad_amount', 'an amount is a sign if any, then digits with the decimals of the currency', column);
      return { given, amount: amount ?? 0n };
    });
    const [first, second = 0n] = values.map(({ amount }) => amount);
    const net = first - second;
    if (isTotal) {
      totals.push({ row, net, debit: first, credit: second });
      read.skipped.push({ row, reason: 'total' });
      continue;
    }
    if (values.every(({ given }) => !given)) {
      read.skipped.push({ row, reason: 'no_amount' });
      continue;
    }
    const name = fields[account].trim();
    if (!name) bad('no_account', 'the row has an amount and no account', account);
    if (values.length === 2 && values[0].amount && values[1].amount) bad('both_sides', 'the row has a debit and a credit');
    const day = date ? lineDate(fields[date.column].trim(), date.format) : null;
    if (day === undefined) bad('bad_date', `a date is written ${date!.format}`, date!.column);
    else if (day !== null && (day < year.startsOn || day > year.endsOn)) {
      bad('outside_year', `the date is not in the year ${year.startsOn} to ${year.endsOn}`, date!.column);
    }
    const about = tidy(description.map((column) => fields[column]).join(' '));
    const referred = reference ? tidy(fields[reference]) : '';
    if (about.length > 500 || referred.length > 100) bad('long_text', 'the description is over 500 characters or the reference over 100');
    const debit = net > 0n ? net : 0n;
    const credit = net < 0n ? -net : 0n;
    read.debit += debit;
    read.credit += credit;
    columns.debit += first;
    columns.credit += second;
    read.rows.push({ row, date: day ?? null, account: name, description: about, reference: referred, debit, credit });
  }
  if (total && !problems.length) problems.push(...totalProblems(totals, columns, 'amount' in amounts, year.currency));
  if (read.debit > mostStored || read.credit > mostStored) {
    problems.push({ code: 'too_large_total', message: 'the amounts of the file add up to more than can be stored' });
  }
  if (!problems.length && !read.rows.length) problems.push({ code: 'no_rows', message: 'the file has no row with an amount' });
  return problems.length ? refusedAll(problems) : read;
}

function totalProblems(
  totals: { row: number; net: bigint; debit: bigint; credit: bigint }[],
  columns: { debit: bigint; credit: bigint },
  signed: boolean,
  currency: string,
): Refusal[] {
  if (totals.length !== 1) return [{ code: 'total_row', message: `the file must have one total row and has ${totals.length}` }];
  const [{ row, net, debit, credit }] = totals;
  const agrees = signed ? net === columns.debit - columns.credit : debit === columns.debit && credit === columns.credit;
  if (agrees) return [];
  const sum = columns.debit - columns.credit;
  const kept = signed
    ? formatAmount(sum, currency)
    : `debit ${formatAmount(columns.debit, currency)}, credit ${formatAmount(columns.credit, currency)}`;
  return [{ code: 'total_differs', row, message: `the total row does not agree with the rows kept: ${kept}` }];
}
