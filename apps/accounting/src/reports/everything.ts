import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { writeCsv, type Cell } from '../csv.ts';
import type { Database } from '../database/database.ts';
import { record } from '../users/events.ts';
import { zipper } from './archive.ts';
import type { Journal } from './journal-walk.ts';
import { plain } from './plain.ts';
import { unsettledTo } from './reports.ts';

export const exportedTables = [
  'accounts',
  'allocations',
  'assistant_clients',
  'balance_dates',
  'bank_accounts',
  'bank_feeds',
  'bank_line_ids',
  'bank_line_versions',
  'bank_lines',
  'bank_matches',
  'bank_pending',
  'bank_uploads',
  'bill_drafts',
  'books',
  'contacts',
  'credit_lines',
  'credit_notes',
  'deliveries',
  'document_lines',
  'documents',
  'events',
  'file_links',
  'files',
  'gateways',
  'held_resolutions',
  'history_balances',
  'history_files',
  'history_imports',
  'history_lines',
  'identities',
  'invoice_payments',
  'journals',
  'money_movements',
  'pay_run_lines',
  'pay_runs',
  'payroll_accounts',
  'posting_lines',
  'postings',
  'rates',
  'return_decisions',
  'return_items',
  'return_previews',
  'sent_invoices',
  'supply_information',
  'tax_dues',
  'tax_registrations',
  'tax_returns',
  'tax_rows',
  'tax_settings',
  'users',
];
export const leftOutTables = ['assistant_tokens', 'authenticators', 'link_codes', 'sessions'];

const batch = 200;
const batchOf: Record<string, number> = { history_files: 1 };
const keptApart: Record<string, string> = { files: 'content' };
const extensions: Record<string, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };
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

type Column = { name: string; type: string };

async function columnsOf(client: PoolClient, table: string): Promise<Column[]> {
  const { rows } = await client.query<Column>(
    `SELECT attname AS name, format_type(atttypid, atttypmod) AS type FROM pg_attribute
     WHERE attrelid = $1::regclass AND attnum > 0 AND NOT attisdropped ORDER BY attnum`,
    [table],
  );
  return rows.filter(({ name }) => name !== keptApart[table]);
}

async function pageOf(
  client: PoolClient,
  tenant: string,
  table: string,
  columnList: string,
  keys: string[],
  after?: (string | null)[],
): Promise<Page> {
  const limit = batchOf[table] ?? batch;
  const key = keys.map((name) => `"${name}"`).join(', ');
  const places = keys.map((_, at) => `$${at + 2}`).join(', ');
  const { fields, rows } = await client.query<(string | null)[]>({
    text: `SELECT ${columnList} FROM ${table} WHERE tenant_id = $1 ${after ? `AND (${key}) > (${places})` : ''}
           ORDER BY ${key} LIMIT ${limit}`,
    values: [tenant, ...(after ?? [])],
    rowMode: 'array',
    types: asText,
  });
  const columns = fields.map(({ name }) => name);
  const last = rows.length === limit ? rows[limit - 1] : undefined;
  return { columns, rows, next: last && keys.map((name) => last[columns.indexOf(name)]) };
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

async function* everything(client: PoolClient, tenant: string, began: Date, journal?: Journal): AsyncGenerator<Buffer> {
  await client.query('SELECT set_config($1, $2, true)', ['app.tenant_id', tenant]);
  if (journal && !(await journal.unchanged())) {
    throw new Error('entries were booked while the export started: run it again');
  }
  const zip = zipper(began);
  const tables = [];
  for (const table of exportedTables) {
    const files: ({ name: string; sha256: string; bytes: number } & ReturnType<typeof inexact>)[] = [];
    let count = 0;
    let after: (string | null)[] | undefined;
    const keys = await keyOf(client, table);
    const held = await columnsOf(client, table);
    const columnList = held.map(({ name }) => `"${name}"`).join(', ');
    do {
      const { columns, rows, next } = await pageOf(client, tenant, table, columnList, keys, after);
      if (rows.length || !files.length) {
        const data = Buffer.from(writeCsv(columns, rows.map((row) => row.map(cell))));
        const sha256 = createHash('sha256').update(data).digest('hex');
        files.push({ name: `${sha256}.csv`, sha256, bytes: data.length, ...inexact(columns, rows) });
        yield await zip.entry(`${sha256}.csv`, data);
      }
      count += rows.length;
      after = next;
    } while (after);
    tables.push({ table, rows: count, columns: held, files });
  }
  const kept: { name: string; sha256: string; bytes: number }[] = [];
  const held = await client.query<{ id: string; sha256: string; type: string }>(
    `SELECT id, encode(sha256, 'hex') AS sha256, media_type AS type FROM files WHERE tenant_id = $1 ORDER BY id`,
    [tenant],
  );
  for (const { id, sha256, type } of held.rows) {
    const { rows } = await client.query<{ content: Buffer }>('SELECT content FROM files WHERE tenant_id = $1 AND id = $2', [tenant, id]);
    const name = `files/${sha256}.${extensions[type]}`;
    kept.push({ name, sha256, bytes: rows[0]!.content.length });
    yield await zip.entry(name, rows[0]!.content);
  }
  const readable = [];
  for await (const { name, rows, data } of plain(client, tenant, journal && { lines: journal.lines, began })) {
    readable.push({ name, rows, sha256: createHash('sha256').update(data).digest('hex'), bytes: data.length });
    yield await zip.entry(name, data);
  }
  const waiting = await client.query<{ count: number }>(`SELECT count(*)::int AS count ${unsettledTo}`, [tenant, '9999-12-31']);
  const ledger = { included: Boolean(journal), postingsNotBooked: waiting.rows[0]!.count };
  const applied = await client.query<{ name: string }>('SELECT name FROM public.schema_migrations ORDER BY name DESC LIMIT 1');
  const migration = applied.rows[0]!.name;
  const manifest = { format: 2, migration, began: began.toISOString(), ledger, tables, files: kept, plain: readable, leftOut: leftOutTables };
  yield await zip.entry('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2)));
  yield zip.end();
}

const leftForTheNextQueryToFail = () => {};

export function snapshot<T>(
  database: Database,
  tenant: string,
  began: Date,
  work: (chunks: AsyncGenerator<Buffer>) => Promise<T>,
  journal?: Journal,
): Promise<T> {
  return database.read(async (client) => {
    client.off('error', leftForTheNextQueryToFail).on('error', leftForTheNextQueryToFail);
    await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
    return work(everything(client, tenant, began, journal));
  });
}

export function noteExport(database: Database, tenant: string, operator: string, at: Date): Promise<void> {
  return database.withTenant(tenant, (client) => record(client, { tenant, at, by: { operator }, action: 'exported' }));
}
