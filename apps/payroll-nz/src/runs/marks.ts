import type { PoolClient } from 'pg';
import type { Database } from '../../../../libs/database/src/database.ts';
import type { CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { refused, type Refused } from '../../../../libs/signin/src/refused.ts';
import { notAllowed, type Actor } from '../access/actor.ts';
import { locked } from '../days/store.ts';

export const markKinds = ['paid', 'filed'] as const;

export type MarkKind = (typeof markKinds)[number];

export type Marks = { readonly paidOn: string | null; readonly filedOn: string | null };

export type EarlierMark = { readonly on: string; readonly direct: boolean } | null;

export type Earlier = { readonly paid: EarlierMark; readonly filed: EarlierMark };

export type Mark = { readonly runId: string; readonly kind: MarkKind; readonly on: CalendarDate | null };

const latest = (run: string, kind: string) =>
  `(SELECT m.on_date::text FROM pay_run_marks m WHERE m.tenant_id = $1 AND m.run_id = ${run} AND m.kind = '${kind}'
     ORDER BY m.number DESC LIMIT 1)`;

export async function marksOf(client: PoolClient, tenant: string, run: string): Promise<{ readonly marks: Marks; readonly earlier: Earlier }> {
  const { rows } = await client.query<Marks & { depth: number }>(
    `WITH RECURSIVE chain AS (
       SELECT id, replaces, 0 AS depth FROM pay_runs WHERE tenant_id = $1 AND id = $2
       UNION ALL
       SELECT r.id, r.replaces, c.depth + 1 FROM pay_runs r JOIN chain c ON r.id = c.replaces WHERE r.tenant_id = $1
     )
     SELECT c.depth, ${latest('c.id', 'paid')} AS "paidOn", ${latest('c.id', 'filed')} AS "filedOn"
     FROM chain c JOIN pay_run_approvals a ON a.tenant_id = $1 AND a.run_id = c.id
     ORDER BY c.depth`,
    [tenant, run],
  );
  const own = rows.find(({ depth }) => depth === 0);
  const before = rows.filter(({ depth }) => depth > 0);
  const nearest = (field: keyof Marks): EarlierMark => {
    const found = before.find((one) => one[field] !== null);
    return found ? { on: found[field]!, direct: found === before[0] } : null;
  };
  return {
    marks: { paidOn: own?.paidOn ?? null, filedOn: own?.filedOn ?? null },
    earlier: { paid: nearest('paidOn'), filed: nearest('filedOn') },
  };
}

export function markRun(database: Database, actor: Actor, { runId, kind, on }: Mark): Promise<Refused | undefined> {
  const { tenant, user } = actor;
  return database.withTenant(tenant, async (client) => {
    await locked(client, tenant);
    const forbidden = await notAllowed(client, actor, 'pay.run');
    if (forbidden) return forbidden;
    const { rows } = await client.query<{ today: string; approved: boolean }>(
      `SELECT (now() AT TIME ZONE time_zone)::date::text AS today,
         EXISTS (SELECT FROM pay_run_approvals a WHERE a.tenant_id = e.tenant_id AND a.run_id = $2) AS approved
       FROM employers e WHERE e.tenant_id = $1`,
      [tenant, runId],
    );
    if (!rows[0]?.approved) return refused('not_approved', 'only an approved run can be marked');
    if (on !== null && on > rows[0].today) return refused('future_date', 'the date cannot be in the future');
    await client.query(
      `INSERT INTO pay_run_marks (tenant_id, run_id, kind, number, on_date, recorded_by)
       SELECT $1, $2, $3, coalesce(max(number), 0) + 1, $4::date, $5 FROM pay_run_marks
       WHERE tenant_id = $1 AND run_id = $2 AND kind = $3
       HAVING $4::date IS DISTINCT FROM (SELECT m.on_date FROM pay_run_marks m
         WHERE m.tenant_id = $1 AND m.run_id = $2 AND m.kind = $3 ORDER BY m.number DESC LIMIT 1)`,
      [tenant, runId, kind, on, user],
    );
    return undefined;
  });
}
