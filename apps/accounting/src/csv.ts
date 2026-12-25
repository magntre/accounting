import { refused, refusedAll, type Refusal, type Refused } from './refusal.ts';

export type CsvOptions = { header: string[]; maxBytes: number; maxRows: number; skip?: number; optional?: string[] };
export type CsvRow = { row: number; fields: Record<string, string> };

export type Cell = string | { number: string };

export function writeCsv(header: string[], rows: Cell[][]): string {
  return [header, ...rows].map((row) => `${row.map(written).join(',')}\r\n`).join('');
}

function written(cell: Cell): string {
  if (typeof cell !== 'string') {
    if (!/^-?\d+(\.\d+)?$/.test(cell.number)) throw new Error('not a number');
    return cell.number;
  }
  const safe = /^[=+\-@\t\r]/.test(cell) ? `'${cell}` : cell;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export function readCsv(bytes: Uint8Array, options: CsvOptions): { rows: CsvRow[]; unused: string[] } | Refused {
  const { header, maxBytes, maxRows, skip, optional = [] } = options;
  if (bytes.byteLength > maxBytes) return refused({ code: 'too_large', message: `the file is over ${maxBytes} bytes` });
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return refused({ code: 'not_utf8', message: 'the file is not UTF-8' });
  }
  const { records, broken } = split(text, skip ?? 0, maxRows);
  if (broken) {
    const message = 'a quote or a lone carriage return is out of place';
    return refused({ code: 'bad_quotes', row: broken, message });
  }
  const [first, ...filled] = records;
  const names = first?.fields ?? [];
  const wrong = headerProblem(names, header, optional, skip);
  if (wrong) return refused({ code: 'bad_header', row: (skip ?? 0) + 1, message: wrong });
  const columns = [...header, ...optional];
  const places = columns.map((name) => names.indexOf(name));
  if (filled.length > maxRows) return refused({ code: 'too_many_rows', message: `the file has over ${maxRows} rows` });
  const problems: Refusal[] = filled
    .filter(({ fields }) => fields.length !== names.length)
    .map(({ row }) => ({ code: 'field_count', row, message: `the row must have ${names.length} fields` }));
  if (problems.length) return refusedAll(problems);
  return {
    unused: names.filter((name) => name !== '' && !columns.includes(name)),
    rows: filled.map(({ row, fields }) => ({
      row,
      fields: Object.fromEntries(columns.map((name, index) => [name, fields[places[index]] ?? ''])),
    })),
  };
}

function headerProblem(names: string[], header: string[], optional: string[], skip: number | undefined): string | undefined {
  if (skip === undefined) {
    const given = JSON.stringify(names);
    const exact = [header, [...header, ...optional]].some((allowed) => given === JSON.stringify(allowed));
    const also = optional.length ? `, with or without ${optional.join()} after it` : '';
    return exact ? undefined : `the first row must be ${header.join()}${also}`;
  }
  const unfound = header.find((name) => names.filter((given) => given === name).length !== 1);
  return unfound === undefined ? undefined : `the heading row must name the column ${unfound} once`;
}

function split(text: string, skip: number, maxRows: number): { records: { fields: string[]; row: number }[]; broken?: number } {
  const bare = /[^",\r\n]*/y;
  const separator = /,|\r?\n|$/y;
  const records: { fields: string[]; row: number }[] = [];
  let fields: string[] = [];
  let row = 1;
  let at = 0;
  while ((at < text.length || fields.length) && records.length <= maxRows + 1) {
    let end: number | undefined;
    if (text[at] === '"') end = afterQuote(text, at);
    else {
      bare.lastIndex = at;
      bare.test(text);
      end = bare.lastIndex;
    }
    if (end === undefined) return { records, broken: row };
    separator.lastIndex = end;
    const next = separator.exec(text);
    if (!next) return { records, broken: row };
    const value = text.slice(at, end);
    fields.push(value.startsWith('"') ? value.slice(1, -1).replaceAll('""', '"') : value);
    at = separator.lastIndex;
    if (next[0] === ',') continue;
    const blank = fields.length === 1 && fields[0] === '';
    if (row === skip + 1 || (row > skip && !blank)) records.push({ fields, row });
    fields = [];
    row += 1;
  }
  return { records };
}

function afterQuote(text: string, opening: number): number | undefined {
  let at = opening + 1;
  for (;;) {
    const quote = text.indexOf('"', at);
    if (quote < 0) return undefined;
    if (text[quote + 1] !== '"') return quote + 1;
    at = quote + 2;
  }
}
