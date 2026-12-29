import type { ClientBase } from 'pg';
import type { BalanceMonth } from '../reports/years.ts';

export const monthOf = (text: string): number | undefined => (/^([1-9]|1[0-2])$/.test(text) ? Number(text) : undefined);

export async function balanceDates(client: ClientBase, tenant: string): Promise<BalanceMonth[]> {
  const { rows } = await client.query<BalanceMonth>(
    `SELECT starts_on::text AS "startsOn", month AS "balanceMonth" FROM balance_dates d
     WHERE tenant_id = $1 AND NOT EXISTS
       (SELECT FROM balance_dates n WHERE n.tenant_id = d.tenant_id AND n.starts_on = d.starts_on AND n.seq > d.seq)
     ORDER BY starts_on`,
    [tenant],
  );
  return rows.filter((dated, at) => dated.balanceMonth !== rows[at - 1]?.balanceMonth);
}

export async function addBalanceDate(client: ClientBase, tenant: string, from: string, month: number): Promise<void> {
  await client.query(
    `INSERT INTO balance_dates (tenant_id, starts_on, month, seq)
     SELECT $1, day, $3, coalesce((SELECT max(seq) + 1 FROM balance_dates WHERE tenant_id = $1 AND starts_on = day), 0)
     FROM (SELECT $2::date AS day UNION SELECT starts_on FROM balance_dates WHERE tenant_id = $1 AND starts_on >= $2) days`,
    [tenant, from, month],
  );
}

export async function startsBalanceDate(client: ClientBase, tenant: string, day: string): Promise<boolean> {
  const { rows } = await client.query('SELECT 1 FROM balance_dates WHERE tenant_id = $1 AND starts_on = $2 LIMIT 1', [tenant, day]);
  return rows.length > 0;
}
