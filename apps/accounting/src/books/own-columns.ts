import { signedAmount } from '../bank/statement.ts';
import type { Output } from '../command.ts';
import { readCsv, type CsvRow } from '../csv.ts';
import { marker, only, text } from '../history/mapping.ts';
import { formatAmount } from '../money.ts';
import { refused, type Refused } from '../refusal.ts';

const mappingBytes = 64 * 1024;

export type Shared = { skip: number; ignore: { column: string; text: string }[] };
export type ChartMapping = Shared & { code: string; name: string; type: string; types: Map<string, string> };
export type OpeningMapping = Shared & {
  code: string;
  amounts: { amount: string } | { debit: string; credit: string };
  accounts: Map<string, string>;
};
export type Own = { rows: CsvRow[]; unused: string[]; left: number[] };
export type Read = { rows: CsvRow[]; unused: string[]; left?: number[] };

type Limits = { maxBytes: number; maxRows: number };

export function sayUnread({ left, unused }: { left?: number[]; unused?: string[] }, { say }: Output) {
  if (left?.length) say(`rows left out: ${left.join(', ')}`);
  if (unused?.length) say(`columns not read: ${unused.join(', ').replace(/\p{Cc}/gu, '?')}`);
}

export const bad = (message: string) => refused({ code: 'bad_mapping', message });
export const distinct = (...columns: unknown[]) => new Set(columns).size === columns.length;

export function given(written: string, names: string[]): { read: Record<string, unknown> & Shared } | Refused {
  let read: unknown;
  try {
    if (Buffer.byteLength(written) > mappingBytes) return bad(`the mapping is over ${mappingBytes} bytes`);
    read = JSON.parse(written);
  } catch {
    return bad('the mapping is not JSON');
  }
  const all = ['skip', 'ignore', ...names];
  if (!only(read, all)) return bad(`the mapping is an object with ${all.join(', ')}`);
  const { skip = 0, ignore = [] } = read;
  if (typeof skip !== 'number' || !Number.isInteger(skip) || skip < 0 || skip > 100) {
    return bad('skip is the number of rows above the heading row, from 0 to 100');
  }
  if (!Array.isArray(ignore) || ignore.length > 20 || !ignore.every((entry) => marker(entry) && entry.text.trim() !== '')) {
    return bad('ignore is a list of up to 20 columns, each with the text a row to leave out starts with');
  }
  return { read: { ...read, skip, ignore } };
}

export function values(map: unknown): Map<string, string> | undefined {
  if (typeof map !== 'object' || map === null || Array.isArray(map) || !Object.values(map).every(text)) return undefined;
  const entries = Object.entries(map as Record<string, string>).map(([theirs, ours]) => [theirs.trim(), ours] as const);
  const found = new Map(entries);
  return found.size === entries.length && !found.has('') ? found : undefined;
}

export function judgeChartMapping(written: string): ChartMapping | Refused {
  const found = given(written, ['code', 'name', 'type', 'types']);
  if ('refused' in found) return found;
  const { read } = found;
  const { skip, ignore, code, name, type } = read;
  if (!text(code) || !text(name) || !text(type) || !distinct(code, name, type)) {
    return bad('code, name and type each name a column of their own');
  }
  const types = values(read.types ?? {});
  if (!types) return bad('types maps each type in the file to one of ours');
  return { skip, ignore, code, name, type, types };
}

export function judgeOpeningMapping(written: string): OpeningMapping | Refused {
  const found = given(written, ['code', 'amount', 'debit', 'credit', 'accounts']);
  if ('refused' in found) return found;
  const { read } = found;
  const { skip, ignore, code, amount, debit, credit } = read;
  if (!text(code)) return bad('code names the column of the account');
  const signed = text(amount) && debit === undefined && credit === undefined;
  const sided = amount === undefined && text(debit) && text(credit);
  if (!signed && !sided) return bad('give amount, a column where a debit is positive, or debit and credit, two columns');
  if (!distinct(code, ...(signed ? [amount] : [debit, credit]))) return bad('each column is named for one thing only');
  const accounts = values(read.accounts ?? {});
  if (!accounts) return bad('accounts maps each account in the file to a code of the chart');
  const amounts = signed ? { amount: amount as string } : { debit: debit as string, credit: credit as string };
  return { skip, ignore, code, amounts, accounts };
}

export function ownRows(bytes: Uint8Array, mapping: Shared, columns: string[], limits: Limits): Own | Refused {
  const header = [...new Set([...columns, ...mapping.ignore.map(({ column }) => column)])];
  const { maxBytes, maxRows } = limits;
  const file = readCsv(bytes, { header, maxBytes, maxRows, skip: mapping.skip });
  if ('refused' in file) return file;
  const ignored = ({ fields }: CsvRow) =>
    mapping.ignore.some(({ column, text }) => fields[column].trim().startsWith(text.trim()));
  const rows = file.rows.filter((row) => !ignored(row));
  return { rows, unused: file.unused, left: file.rows.filter(ignored).map(({ row }) => row) };
}

export function chartRows(bytes: Uint8Array, mapping: ChartMapping, limits: Limits): Own | Refused {
  const { code, name, type, types } = mapping;
  const file = ownRows(bytes, mapping, [code, name, type], limits);
  if ('refused' in file) return file;
  const rows = file.rows.map(({ row, fields }) => {
    const theirs = fields[type].trim();
    const ours = (types.get(theirs) ?? theirs).toLowerCase();
    return { row, fields: { code: fields[code].trim(), name: fields[name].trim(), type: ours } };
  });
  return { ...file, rows };
}

export const bare = (written: string, currency: string) =>
  currency === 'NZD' ? written.trim().replace(/^([+-]?)\$/, '$1') : written.trim();

function plainAmount(written: string, currency: string): bigint | undefined {
  const plain = bare(written, currency);
  return plain ? signedAmount(plain, currency) : 0n;
}

export function openingRows(bytes: Uint8Array, mapping: OpeningMapping, currency: string, limits: Limits): Own | Refused {
  const { code, amounts, accounts } = mapping;
  const columns = 'amount' in amounts ? [amounts.amount] : [amounts.debit, amounts.credit];
  const file = ownRows(bytes, mapping, [code, ...columns], limits);
  if ('refused' in file) return file;
  const left = [...file.left];
  const rows = file.rows.flatMap(({ row, fields }) => {
    const theirs = fields[code].trim();
    const sides = { debit: '', credit: '' };
    if ('amount' in amounts) {
      const amount = plainAmount(fields[amounts.amount], currency);
      if (amount === undefined) sides.debit = fields[amounts.amount];
      else if (amount) sides[amount > 0n ? 'debit' : 'credit'] = formatAmount(amount > 0n ? amount : -amount, currency);
    } else {
      for (const side of ['debit', 'credit'] as const) {
        const amount = plainAmount(fields[amounts[side]], currency);
        if (amount === undefined || amount < 0n) sides[side] = fields[amounts[side]];
        else if (amount) sides[side] = formatAmount(amount, currency);
      }
    }
    if (!sides.debit && !sides.credit) {
      left.push(row);
      return [];
    }
    return [{ row, fields: { code: accounts.get(theirs) ?? theirs, ...sides } }];
  });
  return { ...file, rows, left: left.sort((first, second) => first - second) };
}
