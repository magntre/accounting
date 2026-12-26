import { dateFormats } from '../bank/mapping.ts';
import { lineDate } from '../bank/statement.ts';
import { bad, bare, distinct, given, ownRows, values, type Own, type Shared } from '../books/own-columns.ts';
import type { CsvRow } from '../csv.ts';
import { only, text } from '../history/mapping.ts';
import { refused, type Refusal, type Refused } from '../refusal.ts';
import { openItemsFile } from './items.ts';

const required = ['number', 'party', 'account', 'gross'] as const;
const optional = ['due_date', 'code', 'tax', 'supply_info'] as const;
const maps = ['kinds', 'accounts', 'codes', 'supplies'] as const;
const kindsOfOurs = ['invoice', 'bill'];
const mapped = { kinds: ['kind', kindsOfOurs], codes: ['code'], supplies: ['supply_info', ['held', 'not_held']] } as const;

type Column = (typeof required)[number] | (typeof optional)[number] | 'kind';
export type ItemsMapping = Shared & {
  columns: Partial<Record<Column, string>>;
  date: { column: string; format: (typeof dateFormats)[number] };
  all?: string;
} & Record<(typeof maps)[number], Map<string, string>>;

export function judgeItemsMapping(written: string): ItemsMapping | Refused {
  const found = given(written, ['kind', 'all', 'date', ...required, ...optional, ...maps]);
  if ('refused' in found) return found;
  const { read } = found;
  const { skip, ignore, all, date: dated } = read;
  if ((all === undefined) === (read.kind === undefined)) return bad('give kind, a column, or all, invoice or bill');
  if (all !== undefined && !kindsOfOurs.includes(all as string)) return bad(`all is ${kindsOfOurs.join(' or ')}`);
  for (const [name, [column, ours]] of Object.entries(mapped) as [string, readonly [string, (readonly string[])?]][]) {
    if (read[name] === undefined) continue;
    if (read[column] === undefined) return bad(`${name} needs ${column}, the column it maps`);
    const targets = [...(values(read[name])?.values() ?? [])];
    if (ours && !targets.every((target) => ours.includes(target))) return bad(`${name} maps to ${ours.join(' or ')}`);
  }
  const extra = optional.filter((name) => read[name] !== undefined);
  const named = [...(all === undefined ? ['kind'] : []), ...required, ...extra];
  const unnamed = named.find((name) => !text(read[name]));
  if (unnamed) return bad(`${unnamed} is the name of a column`);
  const column = only(dated, ['column', 'format']) ? dated : {};
  const format = dateFormats.find((known) => known === (column.format ?? 'YYYY-MM-DD'));
  if (!format || !text(column.column)) return bad(`date is a column, with a format of ${dateFormats.join(' or ')}`);
  const columns = Object.fromEntries(named.map((name) => [name, read[name] as string]));
  if (!distinct(column.column, ...Object.values(columns))) return bad('each column is named for one thing only');
  const judged: Record<string, Map<string, string>> = {};
  for (const name of maps) {
    const map = values(read[name] ?? {});
    if (!map) return bad(`${name} maps what the file says to what is read`);
    judged[name] = map;
  }
  return {
    skip,
    ignore,
    columns,
    date: { column: column.column, format },
    all: all as string | undefined,
    ...(judged as Record<(typeof maps)[number], Map<string, string>>),
  };
}

export function itemRows(bytes: Uint8Array, mapping: ItemsMapping): Own | Refused {
  const { columns, date, all, kinds, accounts, codes, supplies } = mapping;
  const limits = { maxBytes: openItemsFile.maxBytes, maxRows: openItemsFile.maxRows };
  const file = ownRows(bytes, mapping, [date.column, ...Object.values(columns)], limits);
  if ('refused' in file) return file;
  const problems: Refusal[] = [];
  const rows = file.rows.map(({ row, fields }) => {
    const at = (name: string | undefined) => (name === undefined ? '' : fields[name].trim());
    const read = (map: Map<string, string>, name: string | undefined) => map.get(at(name)) ?? at(name);
    const day = (column: 'date' | 'due_date', name: string | undefined) => {
      const read = at(name) && lineDate(at(name), date.format);
      if (read === undefined) problems.push({ code: 'bad_date', row, column, message: `a date is written ${date.format}` });
      return read ?? '';
    };
    return {
      row,
      fields: {
        kind: all ?? read(kinds, columns.kind).toLowerCase(),
        number: at(columns.number),
        party: at(columns.party),
        date: day('date', date.column),
        account: read(accounts, columns.account),
        code: read(codes, columns.code),
        gross: at(columns.gross),
        tax: at(columns.tax),
        supply_info: read(supplies, columns.supply_info),
        due_date: day('due_date', columns.due_date),
      },
    };
  });
  return problems.length ? refused(...problems) : { ...file, rows };
}

export function inCurrency(rows: CsvRow[], currency: string): CsvRow[] {
  return rows.map(({ row, fields }) => ({ row, fields: { ...fields, gross: bare(fields.gross, currency), tax: bare(fields.tax, currency) } }));
}
