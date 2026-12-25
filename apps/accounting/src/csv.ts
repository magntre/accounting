import { refused, type Refusal, type Refused } from './refusal.ts';

export type CsvOptions = { header: string[]; maxBytes: number; maxRows: number };
export type CsvRow = { row: number; fields: Record<string, string> };

export function readCsv(bytes: Uint8Array, { header, maxBytes, maxRows }: CsvOptions): { rows: CsvRow[] } | Refused {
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
  const [first, ...rest] = records.map((fields, index) => ({ fields, row: index + 1 }));
  if (first?.fields.join() !== header.join() || first.fields.length !== header.length) {
    return refused({ code: 'bad_header', row: 1, message: `the first row must be ${header.join()}` });
  }
  const filled = rest.filter(({ fields }) => fields.length > 1 || fields[0] !== '');
  if (filled.length > maxRows) return refused({ code: 'too_many_rows', message: `the file has over ${maxRows} rows` });
  const problems: Refusal[] = filled
    .filter(({ fields }) => fields.length !== header.length)
    .map(({ row }) => ({ code: 'field_count', row, message: `the row must have ${header.length} fields` }));
  if (problems.length) return refused(...problems);
  return {
    rows: filled.map(({ row, fields }) => ({
      row,
      fields: Object.fromEntries(header.map((name, index) => [name, fields[index]])),
    })),
  };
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
