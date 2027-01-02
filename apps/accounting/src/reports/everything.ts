import { createHash } from 'node:crypto';
import type { ClientBase, PoolClient } from 'pg';
import { columnsOf, dumpTables, inOneSnapshot } from '../../../../libs/database/src/export/tables.ts';
import { zipper } from '../../../../libs/database/src/export/zip.ts';
import type { Database } from '../database/database.ts';
import type { Expected } from '../restore/archive.ts';
import { record } from '../users/events.ts';
import type { Journal } from './journal-walk.ts';
import { plain } from './plain.ts';
import { unsettledTo } from './reports.ts';

export const exportedTables = [
  'accounts',
  'allocations',
  'assistant_clients',
  'assistant_proposals',
  'balance_dates',
  'bank_accounts',
  'bank_feeds',
  'bank_line_ids',
  'bank_line_versions',
  'bank_lines',
  'bank_matches',
  'bank_pending',
  'bank_transfers',
  'fixed_assets',
  'fixed_asset_removals',
  'fixed_asset_uses',
  'asset_accounts',
  'asset_year_bookings',
  'money_held',
  'money_held_use',
  'year_end_lines',
  'year_end_removals',
  'year_end_versions',
  'year_end_take_backs',
  'opening_corrections',
  'bank_reconciled',
  'bank_reconciled_take_backs',
  'bank_uploads',
  'bill_drafts',
  'bill_repeats',
  'book_closes',
  'books',
  'compare_matchings',
  'contacts',
  'credit_lines',
  'credit_notes',
  'deliveries',
  'document_lines',
  'document_voids',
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
  'invoice_drafts',
  'invoice_payments',
  'invoice_settings',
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
  'return_withdrawals',
  'return_previews',
  'sent_invoices',
  'set_aside_payments',
  'refused_dealt',
  'summary_layouts',
  'supply_information',
  'coding_supply_information',
  'tax_dues',
  'tax_declined',
  'tax_registrations',
  'tax_returns',
  'tax_rows',
  'tax_settings',
  'tax_write_offs',
  'users',
];
export const leftOutTables = ['assistant_tokens', 'authenticators', 'link_codes', 'sessions'];

const only: Record<string, string> = { assistant_proposals: 'posting_id IS NOT NULL' };
const batchOf: Record<string, number> = { history_files: 1 };
const without: Record<string, string> = { files: 'content' };
const extensions: Record<string, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };

async function latestMigration(client: ClientBase): Promise<string> {
  const applied = await client.query<{ name: string }>('SELECT name FROM public.schema_migrations ORDER BY name DESC LIMIT 1');
  return applied.rows[0]!.name;
}

export async function expectedHere(client: ClientBase): Promise<Expected> {
  const tables: Expected['tables'] = {};
  for (const table of exportedTables) tables[table] = await columnsOf(client, table, without[table]);
  return { migration: await latestMigration(client), tables };
}

type From = { journal?: Journal; commit?: string };

async function* everything(client: PoolClient, tenant: string, began: Date, { journal, commit }: From): AsyncGenerator<Buffer> {
  await client.query('SELECT set_config($1, $2, true)', ['app.tenant_id', tenant]);
  if (journal && !(await journal.unchanged())) {
    throw new Error('entries were booked while the export started: run it again');
  }
  const zip = zipper(began);
  const tables = yield* dumpTables(client, tenant, zip, { tables: exportedTables, batchOf, without, only });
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
  const migration = await latestMigration(client);
  const manifest = { format: 2, migration, commit: commit || undefined, began: began.toISOString(), ledger, tables, files: kept, plain: readable, leftOut: leftOutTables };
  yield await zip.entry('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2)));
  yield zip.end();
}

export function snapshot<T>(
  database: Database,
  tenant: string,
  began: Date,
  work: (chunks: AsyncGenerator<Buffer>) => Promise<T>,
  from: From = {},
): Promise<T> {
  return inOneSnapshot(database, (client) => work(everything(client, tenant, began, from)));
}

export function noteExport(database: Database, tenant: string, operator: string, at: Date): Promise<void> {
  return database.withTenant(tenant, (client) => record(client, { tenant, at, by: { operator }, action: 'exported' }));
}
