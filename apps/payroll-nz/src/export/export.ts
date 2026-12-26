import type { PoolClient } from 'pg';
import type { Database } from '../../../../libs/database/src/database.ts';
import { dumpTables, inOneSnapshot } from '../../../../libs/database/src/export/tables.ts';
import { zipper } from '../../../../libs/database/src/export/zip.ts';
import { record } from '../../../../libs/signin/src/events.ts';

export const exportedTables = [
  'declarations',
  'employee_events',
  'employer_names',
  'employees',
  'employers',
  'employments',
  'events',
  'hours',
  'hours_approvals',
  'identities',
  'imports',
  'leave',
  'leave_approvals',
  'opening_days',
  'opening_leave',
  'opening_pay',
  'pay_run_approvals',
  'pay_run_pays',
  'pay_run_posting_answers',
  'pay_run_postings',
  'pay_runs',
  'switches',
  'terms',
  'users',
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
  const applied = await client.query<{ name: string }>('SELECT name FROM public.schema_migrations ORDER BY name DESC LIMIT 1');
  const manifest = {
    format: 2,
    application: 'payroll-nz',
    migration: applied.rows[0]!.name,
    began: began.toISOString(),
    tables,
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
