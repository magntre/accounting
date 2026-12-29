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
  return rows;
}

export async function addBalanceDate(client: ClientBase, tenant: string, from: string, month: number): Promise<void> {
  await client.query(
    `INSERT INTO balance_dates (tenant_id, starts_on, month, seq)
     SELECT $1, $2, $3, coalesce(max(seq) + 1, 0) FROM balance_dates WHERE tenant_id = $1 AND starts_on = $2`,
    [tenant, from, month],
  );
}
