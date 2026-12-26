import type { PoolClient } from 'pg';
import type { Dumped } from '../../../../libs/database/src/export/tables.ts';

export class NotThisExport extends Error {}

const oneCell = /("(?:[^"]|"")*"|[^",\r\n]*)(,|\r\n)/y;

export function readCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  oneCell.lastIndex = 0;
  while (oneCell.lastIndex < text.length) {
    const found = oneCell.exec(text);
    if (!found) throw new Error('not a file of this export');
    const [, value, end] = found;
    row.push(value!.startsWith('"') ? value!.slice(1, -1).replaceAll('""', '"') : value!);
    if (end === ',') continue;
    rows.push(row);
    row = [];
  }
  if (row.length) throw new Error('not a file of this export');
  return rows;
}

type File = Dumped['files'][number];

export function valuesOf(columns: string[], file: File, text: string): (string | null)[][] {
  const [header, ...rows] = readCsv(text);
  if (header?.join() !== columns.join()) throw new NotThisExport('a table has other columns than in this database');
  const sets = (list: File['empty']) => columns.map((name) => new Set(list?.[name]));
  const [empty, literal] = [sets(file.empty), sets(file.literal)];
  return rows.map((row, index) => {
    if (row.length !== columns.length) throw new NotThisExport('a row has too few or too many values');
    return row.map((value, at) => {
      if (value === '') return empty[at]!.has(index + 1) ? '' : null;
      return /^'[=+\-@\t\r]/.test(value) && !literal[at]!.has(index + 1) ? value.slice(1) : value;
    });
  });
}

type Column = { name: string; type: string; identity: boolean };

async function columnsOf(client: PoolClient, table: string): Promise<Column[]> {
  const { rows } = await client.query<Column>(
    `SELECT attname AS name, format_type(atttypid, atttypmod) AS type, attidentity <> '' AS identity FROM pg_attribute
     WHERE attrelid = $1::regclass AND attnum > 0 AND NOT attisdropped ORDER BY attnum`,
    [table],
  );
  return rows;
}

export async function loadTable(
  client: PoolClient,
  tenant: string,
  table: string,
  files: { file: File; text: string }[],
): Promise<number> {
  const columns = await columnsOf(client, table);
  const names = columns.map(({ name }) => name);
  const rows = files.flatMap(({ file, text }) => valuesOf(names, file, text));
  if (!rows.length) return 0;
  const numbered = names.findIndex((_, at) => columns[at]!.identity);
  if (numbered >= 0) rows.sort((a, b) => (BigInt(a[numbered]!) < BigInt(b[numbered]!) ? -1 : 1));
  const loaded = columns.map((column, at) => ({ ...column, at })).filter(({ identity }) => !identity);
  const quoted = loaded.map(({ name }) => `"${name}"`).join(', ');
  const arrays = loaded.map((_, at) => `$${at + 1}::text[]`).join(', ');
  const cast = loaded.map(({ name, type }) => `"${name}"::${type}`).join(', ');
  await client.query(
    `INSERT INTO ${table} (${quoted})
     SELECT ${cast} FROM unnest(${arrays}) WITH ORDINALITY AS r(${quoted}, place) ORDER BY place`,
    loaded.map(({ name, at }) => rows.map((row) => (name === 'tenant_id' ? tenant : row[at]!))),
  );
  return rows.length;
}
