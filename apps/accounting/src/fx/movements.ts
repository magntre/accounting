import type { PoolClient } from 'pg';
import { balancesFrom, type Held } from './carried.ts';

export type Of = { account: string; currency: string; date: string };

export async function heldIn(client: PoolClient, tenant: string, { account, currency, date }: Of) {
  const { rows } = await client.query<Record<'day' | 'foreign' | 'home', string> & { waiting: boolean }>(
    `WITH known AS (SELECT m.*, p.state = 'pending' AND m.foreign_amount > 0 AS unsettled
     FROM money_movements m JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id
     WHERE m.tenant_id = $1 AND m.account_id = $2 AND m.currency = $3
       AND p.state NOT IN ('refused', 'conflicted'))
     SELECT moved_on::text AS day, coalesce(sum(foreign_amount) FILTER (WHERE NOT unsettled), 0)::text AS foreign,
       coalesce(sum(home_amount) FILTER (WHERE NOT unsettled), 0)::text AS home, bool_or(unsettled) AS waiting
     FROM known GROUP BY moved_on ORDER BY moved_on`,
    [tenant, account, currency],
  );
  const days = rows.map(({ day, foreign, home }) => ({ day, foreign: BigInt(foreign), home: BigInt(home) }));
  const waiting = rows.some((row) => row.waiting && row.day <= date);
  return { balances: balancesFrom(days, date), waiting, pending: rows.some((row) => row.waiting) };
}

export async function heldOnEveryDay(client: PoolClient, tenant: string, { account, currency }: Omit<Of, 'date'>): Promise<Held> {
  const { rows } = await client.query<Record<'foreign' | 'home', string>>(
    `SELECT coalesce(sum(m.foreign_amount), 0)::text AS foreign, coalesce(sum(m.home_amount), 0)::text AS home
     FROM money_movements m JOIN postings p ON p.tenant_id = m.tenant_id AND p.id = m.posting_id
     WHERE m.tenant_id = $1 AND m.account_id = $2 AND m.currency = $3 AND p.state NOT IN ('refused', 'conflicted')`,
    [tenant, account, currency],
  );
  return { foreign: BigInt(rows[0]!.foreign), home: BigInt(rows[0]!.home) };
}
