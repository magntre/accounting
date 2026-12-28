import type { PoolClient } from 'pg';
import type { Database } from '../../../../libs/database/src/database.ts';
import type { CalculatedPay } from '../../../../libs/payroll-nz/src/nz/calc/pay-run.ts';
import { locked } from '../days/store.ts';
import { readBack } from '../runs/stored.ts';
import { journalId, type Period } from './id.ts';
import { linesOf } from './posting.ts';

async function giveId(client: PoolClient, tenant: string, run: string) {
  const { rows } = await client.query<Period & { number: number }>(
    `SELECT r.pay_cycle AS frequency, r.period_from::text AS "from", r.period_to::text AS "to",
       1 + coalesce(max(i.number), 0) AS number
     FROM pay_runs r
     JOIN pay_runs other ON other.tenant_id = r.tenant_id AND other.pay_cycle = r.pay_cycle
       AND other.period_from = r.period_from AND other.period_to = r.period_to
     LEFT JOIN pay_run_journal_ids i ON i.tenant_id = other.tenant_id AND i.run_id = other.id
     WHERE r.tenant_id = $1 AND r.id = $2
     GROUP BY r.pay_cycle, r.period_from, r.period_to`,
    [tenant, run],
  );
  const { number, ...period } = rows[0]!;
  await client.query('INSERT INTO pay_run_journal_ids (tenant_id, run_id, number, journal_id) VALUES ($1, $2, $3, $4)', [
    tenant,
    run,
    number,
    journalId(tenant, period, number),
  ]);
}

export async function keepJournal(client: PoolClient, tenant: string, run: string) {
  const { rows } = await client.query<{ pay: string }>(
    'SELECT pay::text AS pay FROM pay_run_pays WHERE tenant_id = $1 AND run_id = $2',
    [tenant, run],
  );
  const lines = linesOf(run, rows.map(({ pay }) => readBack<CalculatedPay>(pay)));
  await client.query('INSERT INTO pay_run_journals (tenant_id, run_id, lines) VALUES ($1, $2, $3)', [tenant, run, JSON.stringify(lines)]);
  const sent = await client.query('SELECT FROM pay_run_postings WHERE tenant_id = $1 AND run_id = $2', [tenant, run]);
  if (!sent.rowCount) await giveId(client, tenant, run);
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

export function recordLost(database: Database, tenant: string, run: string): Promise<boolean> {
  return database.withTenant(tenant, async (client) => {
    await locked(client, tenant);
    const { rows } = await client.query<{ refused: boolean }>(
      `SELECT n.state = 'NOT_SAVED' AND n.reason = 'ID_IN_USE' AS refused FROM pay_run_posting_answers n
       WHERE n.tenant_id = $1 AND n.run_id = $2 AND n.journal_id = (SELECT journal_id FROM pay_run_journal_ids
         WHERE tenant_id = $1 AND run_id = $2 ORDER BY number DESC LIMIT 1)
       ORDER BY n.number DESC LIMIT 1`,
      [tenant, run],
    );
    if (!rows[0]?.refused) return false;
    await giveId(client, tenant, run);
    return true;
  });
}
