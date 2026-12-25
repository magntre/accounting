import { refused, type Refusal, type Refused } from './refusal.ts';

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

export function readCsv(bytes: Uint8Array, options: CsvOptions): { rows: CsvRow[] } | Refused {
  const { header, maxBytes, maxRows, skip, optional = [] } = options;
  if (bytes.byteLength > maxBytes) return refused({ code: 'too_large', message: `the file is over ${maxBytes} bytes` });
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return refused({ code: 'not_utf8', message: 'the file is not UTF-8' });
  }
  const { records, broken } = split(text);
  if (broken) {
    const message = 'a quote or a lone carriage return is out of place';
    return refused({ code: 'bad_quotes', row: records.length + 1, message });
  }
  const [first, ...rest] = records.map((fields, index) => ({ fields, row: index + 1 })).slice(skip ?? 0);
  const names = first?.fields ?? [];
  const wrong = headerProblem(names, header, optional, skip);
  if (wrong) return refused({ code: 'bad_header', row: (skip ?? 0) + 1, message: wrong });
  const columns = [...header, ...optional];
  const places = columns.map((name) => names.indexOf(name));
  const filled = rest.filter(({ fields }) => fields.length > 1 || fields[0] !== '');
  if (filled.length > maxRows) return refused({ code: 'too_many_rows', message: `the file has over ${maxRows} rows` });
  const problems: Refusal[] = filled
    .filter(({ fields }) => fields.length !== names.length)
    .map(({ row }) => ({ code: 'field_count', row, message: `the row must have ${names.length} fields` }));
  if (problems.length) return refused(...problems);
  return {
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

function split(text: string): { records: string[][]; broken: boolean } {
  const field = /("(?:[^"]|"")*"|[^",\r\n]*)(,|\r?\n|$)/y;
  const records: string[][] = [];
  let record: string[] = [];
  while (field.lastIndex < text.length || record.length) {
    const match = field.exec(text);
    if (!match) return { records, broken: true };
    const [, value, end] = match;
    record.push(value.startsWith('"') ? value.slice(1, -1).replaceAll('""', '"') : value);
    if (end === ',') continue;
    records.push(record);
    record = [];
  }
  return { records, broken: false };
}
