import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Database } from '../../../../libs/database/src/database.ts';
import { plainParts } from '../../../../libs/database/src/export/plain.ts';
import { dumpTables, inOneSnapshot } from '../../../../libs/database/src/export/tables.ts';
import { zipper } from '../../../../libs/database/src/export/zip.ts';
import { record } from '../../../../libs/signin/src/events.ts';
import { plainFiles, readMe } from './plain.ts';

export const exportedTables = [
  'employers',
  'users',
  'identities',
  'events',
  'employer_names',
  'imports',
  'employees',
  'employments',
  'employee_events',
  'replaced_values',
  'declarations',
  'terms',
  'switches',
  'opening_pay',
  'opening_days',
  'opening_leave',
  'hours',
  'hours_approvals',
  'leave',
  'leave_approvals',
  'working_day_answers',
  'holiday_pay_agreements',
  'pay_runs',
  'pay_run_pays',
  'pay_run_left_out',
  'pay_elsewhere',
  'pay_run_approvals',
  'pay_run_overpayments',
  'pay_run_marks',
  'pay_run_journals',
  'pay_run_journal_ids',
  'pay_run_postings',
  'pay_run_posting_answers',
];
export const leftOutTables = ['link_codes', 'sessions'];

export function isEmployer(database: Database, tenant: string): Promise<boolean> {
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query('SELECT FROM employers WHERE tenant_id = $1', [tenant]);
    return rows.length > 0;
  });
}

async function* everything(client: PoolClient, tenant: string, began: Date): AsyncGenerator<Buffer> {
  await client.query('SELECT set_config($1, $2, true)', ['app.tenant_id', tenant]);
  const zip = zipper(began);
  const tables = yield* dumpTables(client, tenant, zip, { tables: exportedTables });
  const readable: { name: string; rows: number; sha256: string; bytes: number }[] = [];
  const entry = async (name: string, rows: number, data: Buffer) => {
    readable.push({ name, rows, sha256: createHash('sha256').update(data).digest('hex'), bytes: data.length });
    return zip.entry(name, data);
  };
  yield await entry('plain/0-read-me.txt', 0, Buffer.from(readMe()));
  for await (const { name, rows, data } of plainParts(client, tenant, plainFiles)) yield await entry(name, rows, data);
  const applied = await client.query<{ name: string }>('SELECT name FROM public.schema_migrations ORDER BY name DESC LIMIT 1');
  const manifest = {
    format: 2,
    application: 'payroll-nz',
    migration: applied.rows[0]!.name,
    began: began.toISOString(),
    tables,
    plain: readable,
    leftOut: leftOutTables,
  };
  yield await zip.entry('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2)));
  yield zip.end();
}

export function snapshot<T>(
  database: Database,
  tenant: string,
  began: Date,
  work: (chunks: AsyncGenerator<Buffer>) => Promise<T>,
): Promise<T> {
  return inOneSnapshot(database, (client) => work(everything(client, tenant, began)));
}

export function noteExport(database: Database, tenant: string, operator: string, at: Date): Promise<void> {
  return database.withTenant(tenant, (client) =>
    record<'exported'>(client, { tenant, at, by: { operator }, action: 'exported' }),
  );
}
