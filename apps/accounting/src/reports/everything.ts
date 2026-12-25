import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { writeCsv, type Cell } from '../csv.ts';
import type { Database } from '../database/database.ts';
import { record } from '../users/events.ts';
import { zipper } from './archive.ts';
import { plain } from './plain.ts';

export const exportedTables = [
  'accounts',
  'allocations',
  'balance_dates',
  'bank_accounts',
  'bank_feeds',
  'bank_line_ids',
  'bank_line_versions',
  'bank_lines',
  'bank_matches',
  'bank_pending',
  'bank_uploads',
  'books',
  'contacts',
  'deliveries',
  'document_lines',
  'documents',
  'events',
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

async function pageOf(client: PoolClient, tenant: string, table: string, keys: string[], after?: (string | null)[]): Promise<Page> {
  const limit = batchOf[table] ?? batch;
  const key = keys.map((name) => `"${name}"`).join(', ');
  const places = keys.map((_, at) => `$${at + 2}`).join(', ');
  const { fields, rows } = await client.query<(string | null)[]>({
    text: `SELECT * FROM ${table} WHERE tenant_id = $1 ${after ? `AND (${key}) > (${places})` : ''}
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

async function* everything(client: PoolClient, tenant: string, began: Date): AsyncGenerator<Buffer> {
  await client.query('SELECT set_config($1, $2, true)', ['app.tenant_id', tenant]);
  const zip = zipper(began);
  const tables = [];
  for (const table of exportedTables) {
    const files: { name: string; sha256: string; bytes: number }[] = [];
    let count = 0;
    let after: (string | null)[] | undefined;
    const keys = await keyOf(client, table);
    do {
      const { columns, rows, next } = await pageOf(client, tenant, table, keys, after);
      if (rows.length || !files.length) {
        const data = Buffer.from(writeCsv(columns, rows.map((row) => row.map(cell))));
        const sha256 = createHash('sha256').update(data).digest('hex');
        files.push({ name: `${sha256}.csv`, sha256, bytes: data.length });
        yield await zip.entry(`${sha256}.csv`, data);
      }
      count += rows.length;
      after = next;
    } while (after);
    tables.push({ table, rows: count, files });
  }
  const readable = [];
  for await (const { name, rows, data } of plain(client, tenant)) {
    readable.push({ name, rows, sha256: createHash('sha256').update(data).digest('hex'), bytes: data.length });
    yield await zip.entry(name, data);
  }
  const manifest = { format: 1, began: began.toISOString(), tables, plain: readable, leftOut: leftOutTables };
  yield await zip.entry('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2)));
  yield zip.end();
}

const leftForTheNextQueryToFail = () => {};

export function snapshot<T>(
  database: Database,
  tenant: string,
  began: Date,
  work: (chunks: AsyncGenerator<Buffer>) => Promise<T>,
): Promise<T> {
  return database.read(async (client) => {
    client.off('error', leftForTheNextQueryToFail).on('error', leftForTheNextQueryToFail);
    await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
    return work(everything(client, tenant, began));
  });
}

export function noteExport(database: Database, tenant: string, operator: string, at: Date): Promise<void> {
  return database.withTenant(tenant, (client) => record(client, { tenant, at, by: { operator }, action: 'exported' }));
}
