import type { PoolClient } from 'pg';

export type Change = { readonly employmentId: string; readonly hours: boolean; readonly leave: boolean; readonly rate: boolean };

const differ = (records: 'hours' | 'leave', day: 'worked_on' | 'taken_on', columns: string, amount: string) => `EXISTS (
  WITH used AS (SELECT c.${day}, ${columns} FROM ${records} c
      WHERE c.tenant_id = $1 AND c.id = ANY(p.${records}_ids) AND ${amount} > 0),
    now AS (SELECT c.${day}, ${columns} FROM ${records} c
      WHERE c.tenant_id = $1 AND c.employment_id = p.employment_id AND c.${day} BETWEEN r.period_from AND r.period_to AND ${amount} > 0
        AND NOT EXISTS (SELECT FROM ${records} n WHERE n.tenant_id = c.tenant_id AND n.replaces = c.id))
  (TABLE used EXCEPT TABLE now) UNION ALL (TABLE now EXCEPT TABLE used))`;

const terms = (t: string, known: '<=' | '>') => `terms ${t}
  JOIN imports ${t}i ON ${t}i.tenant_id = ${t}.tenant_id AND ${t}i.id = ${t}.import_id AND ${t}i.imported_at ${known} r.calculated_at
  WHERE ${t}.tenant_id = $1 AND ${t}.employment_id = p.employment_id`;

const rateChanged = `EXISTS (SELECT FROM ${terms('n', '>')} AND n.dated <= r.period_to
  AND NOT EXISTS (SELECT FROM terms s WHERE s.tenant_id = $1 AND s.employment_id = p.employment_id
    AND s.dated > n.dated AND s.dated <= r.period_from)
  AND ROW(n.rate_cents, n.overtime_rate_cents) IS DISTINCT FROM
    (SELECT ROW(o.rate_cents, o.overtime_rate_cents) FROM ${terms('o', '<=')} AND o.dated <= greatest(n.dated, r.period_from)
      ORDER BY o.dated DESC LIMIT 1))`;

export async function changedSince(client: PoolClient, tenant: string, runs: readonly string[]): Promise<Map<string, Change[]>> {
  const { rows } = await client.query<Change & { run: string }>(
    `SELECT * FROM (
       SELECT r.id AS run, p.employment_id AS "employmentId",
         ${differ('hours', 'worked_on', 'c.ordinary_hundredths, c.overtime_hundredths', 'c.ordinary_hundredths + c.overtime_hundredths')} AS hours,
         ${differ('leave', 'taken_on', 'c.kind, c.hours_hundredths', 'c.hours_hundredths')} AS leave,
         ${rateChanged} AS rate
       FROM pay_runs r
       CROSS JOIN LATERAL (
         SELECT y.employment_id, y.hours_ids, y.leave_ids FROM pay_run_pays y WHERE y.tenant_id = $1 AND y.run_id = r.id
         UNION ALL SELECT w, '{}'::uuid[], '{}'::uuid[] FROM unnest(r.without_hours) w
       ) p
       WHERE r.tenant_id = $1 AND r.id = ANY($2)
         AND NOT EXISTS (SELECT FROM pay_runs n WHERE n.tenant_id = r.tenant_id AND n.replaces = r.id)
     ) seen WHERE hours OR leave OR rate`,
    [tenant, runs],
  );
  return new Map([...Map.groupBy(rows, ({ run }) => run)].map(([run, all]) => [run, all.map(({ run: _, ...change }) => change)]));
}

export async function runsOver(client: PoolClient, tenant: string, from: string, to: string) {
  const { rows } = await client.query<{ id: string; from: string; to: string }>(
    `SELECT id, period_from::text AS "from", period_to::text AS "to" FROM pay_runs
     WHERE tenant_id = $1 AND period_from <= $3 AND period_to >= $2 ORDER BY period_from, id`,
    [tenant, from, to],
  );
  return rows;
}
