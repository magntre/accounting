import { amountShape, dateFormatOf, fewerSigns, fullYear, sided, writtenDay } from '../../../../../libs/api/src/bank-text.ts';
import { splitCsv } from '../../../../../libs/api/src/csv.ts';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import type { BankMapping } from './accounts-api.ts';

export type FileRow = { readonly skip: number; readonly cells: readonly string[] };

const mostSkipped = 100;
const shownRead = 5;
const mostRead = 5000;
const mostDecimals = 2;
const earliest = '1900-01-01';
export const shownForWidth = 20;
export const mostColumns = 100;

const utf8 = (bytes: Uint8Array) => new TextDecoder('utf-8', { fatal: true }).decode(bytes);

export function isUtf8(bytes: Uint8Array): boolean {
  try {
    utf8(bytes);
    return true;
  } catch {
    return false;
  }
}

export function fileRows(bytes: Uint8Array): readonly FileRow[] | null {
  let text: string;
  try {
    text = utf8(bytes);
  } catch {
    return null;
  }
  const { records, broken } = splitCsv(text, 0, mostSkipped + mostRead);
  if (broken) return null;
  const rows = records.map(({ row, fields }) => ({ skip: row - 1, cells: fields })).filter(({ cells }) => cells.some(Boolean));
  return rows[0] && rows[0].skip <= mostSkipped ? rows : null;
}

export const headingRows = (rows: readonly FileRow[]): readonly FileRow[] => rows.slice(0, shownForWidth).filter(({ skip }) => skip <= mostSkipped);

export const isLine = ({ cells }: FileRow): boolean => cells.some((cell) => /^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}$/.test(cell.trim()));

export function headingAt(rows: readonly FileRow[]): number {
  const first = headingRows(rows);
  const widest = Math.max(...first.map(({ cells }) => cells.length));
  return Math.max(0, first.findIndex((row) => !isLine(row) && row.cells.length === widest && row.cells.filter(Boolean).length * 2 >= widest));
}

export function headings(row: FileRow): readonly string[] {
  if (isLine(row)) return [];
  const { cells } = row;
  const seen = new Map<string, number>();
  for (const name of cells) seen.set(name, (seen.get(name) ?? 0) + 1);
  return cells.filter((name) => /^\P{Cc}{1,100}$/u.test(name) && seen.get(name) === 1).slice(0, mostColumns);
}

export function columnsAt(rows: readonly FileRow[], at: number, now: BankMapping | undefined): BankMapping {
  const row = rows[at]!;
  const names = headings(row);
  const pick = (given: string | undefined, word: 'date' | 'amount') => {
    if (given && names.includes(given)) return given;
    const alike = names.filter((name) => name.toLowerCase().includes(word) && !/balance/i.test(name));
    return alike.find((name) => name.toLowerCase() === word) ?? (alike.length === 1 ? alike[0]! : '');
  };
  const date = pick(now?.date.column, 'date');
  const format = dateFormatOf(rows.slice(at + 1).map(({ cells }) => cells[row.cells.indexOf(date)] ?? ''), now?.date.format);
  const paid = (given: string | undefined, words: RegExp) => {
    if (given && names.includes(given)) return given;
    const alike = names.filter((name) => words.test(name) && !/balance|date|card|type/i.test(name));
    return alike.length === 1 ? alike[0]! : '';
  };
  const amountPick = (held: BankMapping['amount'] | undefined): BankMapping['amount'] => {
    const two = typeof held === 'object' ? held : undefined;
    const one = two ? '' : pick(typeof held === 'string' ? held : undefined, 'amount');
    if (one) return one;
    const columns = { in: paid(two?.in, /credit|deposit|money in|paid in/i), out: paid(two?.out, /debit|withdrawal|money out|paid out/i) };
    return columns.in && columns.out && columns.in !== columns.out ? columns : two ? columns : '';
  };
  return {
    skip: row.skip,
    date: { column: date, format },
    amount: amountPick(now?.amount),
    description: now?.description.filter((name) => names.includes(name)) ?? [],
  };
}

function dayRead(text: string, format: BankMapping['date']['format']): string {
  const day = writtenDay(fullYear(text), format) ?? '';
  const real = day >= earliest && !Number.isNaN(Date.parse(day)) && new Date(day).toISOString().startsWith(day);
  return real ? formatDay(day, 0) : 'Not a date';
}

function amountRead(fields: Record<string, string>, amount: BankMapping['amount']): string {
  const given = sided(fields, amount);
  if (given === 'both') return 'Both filled, refused';
  if (given === 'neither') return 'Neither filled, refused';
  const [, , , fraction = ''] = amountShape.exec(given.text) ?? [];
  if (!amountShape.test(given.text) || fraction.length > mostDecimals + 1) return 'Not an amount';
  if (given.side === 'in' && given.text.startsWith('-')) return 'Money in with a minus, refused';
  const out = given.side === 'out' || (!given.side && given.text.startsWith('-'));
  return `${out ? '−' : '+'}${given.text.replace(/^[+-]/, '')}`;
}

export function rowsRead(rows: readonly FileRow[], at: number, { date, amount }: BankMapping, most = shownRead) {
  const names = rows[at]!.cells;
  if (!date.column || !(typeof amount === 'string' ? amount : amount.in && amount.out)) return [];
  return rows.slice(at + 1, at + 1 + most).map(({ skip, cells }) => {
    const fields = Object.fromEntries(names.map((name, index) => [name, cells[index] ?? '']));
    return { skip, day: dayRead(fields[date.column] ?? '', date.format), amount: amountRead(fields, amount) };
  });
}

export function signsMixed(rows: readonly FileRow[], at: number, { amount }: BankMapping): boolean {
  if (typeof amount === 'string' || !amount.out) return false;
  const names = rows[at]!.cells;
  const paidOut = rows.slice(at + 1).flatMap(({ cells }) => {
    const given = sided(Object.fromEntries(names.map((name, index) => [name, cells[index] ?? ''])), amount);
    return typeof given !== 'string' && given.side === 'out' && amountShape.test(given.text) ? [{ text: given.text }] : [];
  });
  return fewerSigns(paidOut).length > 0;
}

export function unreadFile(rows: readonly FileRow[], at: number, mapping: BankMapping): string | null {
  const bad = rowsRead(rows, at, mapping, rows.length).find(({ day, amount }) => day === 'Not a date' || !/^[+−]/.test(amount));
  if (bad) {
    const what = bad.day === 'Not a date' ? 'the date is not read' : 'the amount is not read';
    return `Row ${bad.skip + 1} of the file: ${what}. Check the columns and how dates are written. Nothing was added.`;
  }
  return signsMixed(rows, at, mapping) ? 'Money out has a minus on some lines of the file and not on others. Nothing was added.' : null;
}
