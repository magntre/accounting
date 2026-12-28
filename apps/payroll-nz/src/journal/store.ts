import type { PoolClient } from 'pg';
import type { Database } from '../../../../libs/database/src/database.ts';
import type { CalculatedPay } from '../../../../libs/payroll-nz/src/nz/calc/pay-run.ts';
import { locked } from '../days/store.ts';
import { readBack } from '../runs/stored.ts';
import { linesOf } from './posting.ts';

export async function keepJournal(client: PoolClient, tenant: string, run: string) {
  const { rows } = await client.query<{ pay: string }>(
    'SELECT pay::text AS pay FROM pay_run_pays WHERE tenant_id = $1 AND run_id = $2',
    [tenant, run],
  );
  const lines = linesOf(run, rows.map(({ pay }) => readBack<CalculatedPay>(pay)));
  await client.query('INSERT INTO pay_run_journals (tenant_id, run_id, lines) VALUES ($1, $2, $3)', [tenant, run, JSON.stringify(lines)]);
}

export function keepMissingJournals(database: Database, tenant: string): Promise<number> {
  return database.withTenant(tenant, async (client) => {
    await locked(client, tenant);
    const { rows } = await client.query<{ run: string }>(
      `SELECT a.run_id AS run FROM pay_run_approvals a WHERE a.tenant_id = $1
         AND NOT EXISTS (SELECT FROM pay_run_journals j WHERE j.tenant_id = a.tenant_id AND j.run_id = a.run_id)`,
      [tenant],
    );
    for (const { run } of rows) await keepJournal(client, tenant, run);
    return rows.length;
  });
}
