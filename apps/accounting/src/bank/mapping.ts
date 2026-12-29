import { dateFormats as bankDateFormats, type AmountColumns, type DateFormat } from '../../../../libs/api/src/bank-text.ts';
import { refused, type Refused } from '../refusal.ts';

export const mappingBytes = 16 * 1024;
export const dateFormats = ['DD/MM/YYYY', 'YYYY-MM-DD'] as const;

export type Mapping = {
  skip: number;
  date: { column: string; format: DateFormat };
  amount: AmountColumns;
  description: string[];
};

const column = (value: unknown): value is string => typeof value === 'string' && /^\P{Cc}{1,100}$/u.test(value);

const only = (value: unknown, names: string[]): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && Object.keys(value).every((name) => names.includes(name));

const columns = (value: unknown): value is AmountColumns =>
  column(value) || (only(value, ['in', 'out']) && column(value.in) && column(value.out) && value.in !== value.out);

export function judgeMapping(bytes: Uint8Array): Mapping | Refused {
  const bad = (message: string) => refused({ code: 'bad_mapping', message });
  let given: unknown;
  try {
    if (bytes.byteLength > mappingBytes) return bad(`the mapping is over ${mappingBytes} bytes`);
    given = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return bad('the mapping is not JSON in UTF-8');
  }
  if (!only(given, ['skip', 'date', 'amount', 'description'])) {
    return bad('the mapping is an object with skip, date, amount and description');
  }
  const { skip = 0, date, amount, description } = given;
  if (typeof skip !== 'number' || !Number.isInteger(skip) || skip < 0 || skip > 100) {
    return bad('skip is the number of rows above the heading row, from 0 to 100');
  }
  const written = only(date, ['column', 'format']) ? date : {};
  const format = bankDateFormats.find((known) => known === written.format);
  const dateColumn = written.column;
  if (!format || !column(dateColumn)) {
    return bad(`date is a column and a format, one of ${bankDateFormats.join(', ')}`);
  }
  if (!columns(amount)) return bad('amount is the column with the signed amount, or two different columns as in and out');
  if (!Array.isArray(description) || !description.length || description.length > 10 || !description.every(column)) {
    return bad('description is a list of 1 to 10 columns');
  }
  return { skip, date: { column: dateColumn, format }, amount, description };
}
