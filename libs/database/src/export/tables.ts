import { createHash } from 'node:crypto';
import type { ClientBase, PoolClient } from 'pg';
import type { Database } from '../database.ts';
import { writeCsv, type Cell } from './csv.ts';
import type { zipper } from './zip.ts';

const batch = 200;
const asText = { getTypeParser: () => (value: string) => value };
const numeral = /^-?\d+(\.\d+)?$/;

type Page = { columns: string[]; rows: (string | null)[][]; next?: (string | null)[] };

async function keyOf(client: PoolClient, table: string): Promise<string[]> {
  const { rows } = await client.query<{ name: string }>(
    `SELECT a.attname AS name FROM pg_index i
     JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
     WHERE i.indrelid = $1::regclass AND i.indisprimary ORDER BY array_position(i.indkey::int2[], a.attnum)`,
    [table],
  );
  return rows.map(({ name }) => name);
}

export type Column = { name: string; type: string };

export async function columnsOf(client: ClientBase, table: string, without?: string): Promise<Column[]> {
  const { rows } = await client.query<Column>(
    `SELECT attname AS name, format_type(atttypid, atttypmod) AS type FROM pg_attribute
     WHERE attrelid = $1::regclass AND attnum > 0 AND NOT attisdropped AND attgenerated = '' ORDER BY attnum`,
    [table],
  );
  return rows.filter(({ name }) => name !== without);
}

async function pageOf(
  client: PoolClient,
  tenant: string,
  table: string,
  columnList: string,
  keys: string[],
  limit: number,
  where: string,
  after?: (string | null)[],
): Promise<Page> {
  const key = keys.map((name) => `"${name}"`).join(', ');
  const places = keys.map((_, at) => `$${at + 2}`).join(', ');
  const { fields, rows } = await client.query<(string | null)[]>({
    text: `SELECT ${columnList} FROM ${table} WHERE tenant_id = $1 AND (${where}) ${after ? `AND (${key}) > (${places})` : ''}
           ORDER BY ${key} LIMIT ${limit}`,
    values: [tenant, ...(after ?? [])],
    rowMode: 'array',
    types: asText,
  });
  const columns = fields.map(({ name }) => name);
  const last = rows.length === limit ? rows[limit - 1] : undefined;
  return { columns, rows, next: last && keys.map((name) => last[columns.indexOf(name)]!) };
}

export function cell(value: string | null): Cell {
  if (value === null) return '';
  return numeral.test(value) ? { number: value } : value;
}

const likeAGuard = /^'[=+\-@\t\r]/;

type Listed = Record<string, number[]> | undefined;

export function inexact(columns: string[], rows: (string | null)[][]): { empty: Listed; literal: Listed } {
  const where = (holds: (value: string | null) => boolean): Listed => {
    const found = columns
      .map((name, at) => [name, rows.flatMap((row, index) => (holds(row[at]!) ? [index + 1] : []))] as const)
      .filter(([, numbers]) => numbers.length);
    return found.length ? Object.fromEntries(found) : undefined;
  };
  return { empty: where((value) => value === ''), literal: where((value) => value !== null && likeAGuard.test(value)) };
}

type Kept = { name: string; sha256: string; bytes: number } & ReturnType<typeof inexact>;

export type Dumped = { table: string; rows: number; columns: Column[]; files: Kept[] };

export type Dumping = {
  readonly tables: readonly string[];
  readonly batchOf?: Record<string, number>;
  readonly without?: Record<string, string>;
  readonly only?: Record<string, string>;
};

export async function* dumpTables(
  client: PoolClient,
  tenant: string,
  zip: ReturnType<typeof zipper>,
  { tables, batchOf = {}, without = {}, only = {} }: Dumping,
): AsyncGenerator<Buffer, Dumped[]> {
  const dumped: Dumped[] = [];
  for (const table of tables) {
    const files: Kept[] = [];
    let count = 0;
    let after: (string | null)[] | undefined;
    const keys = await keyOf(client, table);
    const held = await columnsOf(client, table, without[table]);
    const columnList = held.map(({ name }) => `"${name}"`).join(', ');
    do {
      const { columns, rows, next } = await pageOf(client, tenant, table, columnList, keys, batchOf[table] ?? batch, only[table] ?? 'true', after);
      if (rows.length || !files.length) {
        const data = Buffer.from(writeCsv(columns, rows.map((row) => row.map(cell))));
        const sha256 = createHash('sha256').update(data).digest('hex');
        files.push({ name: `${sha256}.csv`, sha256, bytes: data.length, ...inexact(columns, rows) });
        yield await zip.entry(`${sha256}.csv`, data);
      }
      count += rows.length;
      after = next;
    } while (after);
    dumped.push({ table, rows: count, columns: held, files });
  }
  return dumped;
}

const leftForTheNextQueryToFail = () => {};

export function inOneSnapshot<T>(database: Database, work: (client: PoolClient) => Promise<T>): Promise<T> {
  return database.read(async (client) => {
    client.off('error', leftForTheNextQueryToFail).on('error', leftForTheNextQueryToFail);
    await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
    return work(client);
  });
}
