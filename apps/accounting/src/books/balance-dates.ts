import type { PoolClient } from 'pg';
import type { BalanceMonth } from '../reports/years.ts';

export const monthOf = (text: string): number | undefined => (/^([1-9]|1[0-2])$/.test(text) ? Number(text) : undefined);

export async function balanceDates(client: PoolClient, tenant: string): Promise<BalanceMonth[]> {
  const { rows } = await client.query<BalanceMonth>(
    `SELECT starts_on::text AS "startsOn", month AS "balanceMonth" FROM balance_dates
     WHERE tenant_id = $1 ORDER BY starts_on`,
    [tenant],
  );
  return rows;
}
