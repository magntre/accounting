import { createHash } from 'node:crypto';
import { writeCsv, type Cell } from '../csv.ts';
import type { Database } from '../database/database.ts';
import { record } from '../users/events.ts';
import { zipper } from './archive.ts';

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
  'identities',
  'invoice_payments',
  'posting_lines',
  'postings',
  'rates',
  'sent_invoices',
  'tax_dues',
  'tax_registrations',
  'tax_rows',
  'tax_settings',
  'users',
];
export const leftOutTables = ['link_codes', 'sessions'];

const batch = 200;
const asText = { getTypeParser: () => (value: string) => value };
const numeral = /^-?\d+(\.\d+)?$/;

type Page = { columns: string[]; rows: (string | null)[][]; next?: (string | null)[] };

function keyOf(database: Database, tenant: string, table: string): Promise<string[]> {
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<{ name: string }>(
      `SELECT a.attname AS name FROM pg_index i
       JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
       WHERE i.indrelid = $1::regclass AND i.indisprimary ORDER BY array_position(i.indkey::int2[], a.attnum)`,
      [table],
    );
    return rows.map(({ name }) => name);
  });
}

function pageOf(database: Database, tenant: string, table: string, keys: string[], after?: (string | null)[]): Promise<Page> {
  return database.withTenant(tenant, async (client) => {
    const key = keys.map((name) => `"${name}"`).join(', ');
    const places = keys.map((_, at) => `$${at + 2}`).join(', ');
    const { fields, rows } = await client.query<(string | null)[]>({
      text: `SELECT * FROM ${table} WHERE tenant_id = $1 ${after ? `AND (${key}) > (${places})` : ''}
             ORDER BY ${key} LIMIT ${batch}`,
      values: [tenant, ...(after ?? [])],
      rowMode: 'array',
      types: asText,
    });
    const columns = fields.map(({ name }) => name);
    const last = rows.length === batch ? rows[batch - 1] : undefined;
    return { columns, rows, next: last && keys.map((name) => last[columns.indexOf(name)]) };
  });
}

function cell(value: string | null): Cell {
  if (value === null) return '';
  return numeral.test(value) ? { number: value } : value;
}

export async function* everything(database: Database, tenant: string, began: Date): AsyncGenerator<Buffer> {
  const zip = zipper(began);
  const tables = [];
  for (const table of exportedTables) {
    const files: { name: string; sha256: string; bytes: number }[] = [];
    let count = 0;
    let after: (string | null)[] | undefined;
    const keys = await keyOf(database, tenant, table);
    do {
      const { columns, rows, next } = await pageOf(database, tenant, table, keys, after);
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
  const manifest = { format: 1, began: began.toISOString(), tables, leftOut: leftOutTables };
  yield await zip.entry('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2)));
  yield zip.end();
}

export function exportSlots(inAll = 2) {
  const busy = new Set<string>();
  return (tenant: string): (() => void) | undefined => {
    if (busy.has(tenant) || busy.size >= inAll) return undefined;
    busy.add(tenant);
    return () => void busy.delete(tenant);
  };
}

export function noteExport(database: Database, tenant: string, user: string, at: Date): Promise<void> {
  return database.withTenant(tenant, (client) => record(client, { tenant, at, by: { user }, action: 'exported' }));
}
