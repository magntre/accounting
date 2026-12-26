import { splitCsv } from '../../../../../libs/api/src/csv.ts';
import type { BankMapping } from './accounts-api.ts';

export type FileRow = { readonly skip: number; readonly cells: readonly string[] };

const mostSkipped = 100;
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
  const { records, broken } = splitCsv(text, 0, mostSkipped + 2);
  if (broken) return null;
  const rows = records.map(({ row, fields }) => ({ skip: row - 1, cells: fields })).filter(({ skip, cells }) => skip <= mostSkipped && cells.some(Boolean));
  return rows.length ? rows : null;
}

export const isLine = ({ cells }: FileRow): boolean => cells.some((cell) => /^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}$/.test(cell.trim()));

export function headingAt(rows: readonly FileRow[]): number {
  const first = rows.slice(0, shownForWidth);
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
  const written = rows[at + 1]?.cells[row.cells.indexOf(date)]?.trim() ?? '';
  const format = /^\d{4}-\d{2}-\d{2}$/.test(written) ? 'YYYY-MM-DD' : /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(written) ? 'DD/MM/YYYY' : (now?.date.format ?? 'DD/MM/YYYY');
  return {
    skip: row.skip,
    date: { column: date, format },
    amount: pick(now?.amount, 'amount'),
    description: now?.description.filter((name) => names.includes(name)) ?? [],
  };
}
