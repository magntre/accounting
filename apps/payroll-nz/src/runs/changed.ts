import type { PoolClient } from 'pg';
import { approvedRun, correctionOf, draftCorrection, replacedRun } from './standing.ts';

export type Change = { readonly employmentId: string; readonly hours: boolean; readonly leave: boolean; readonly rate: boolean; readonly added: boolean };

const differ = (records: 'hours' | 'leave', day: 'worked_on' | 'taken_on', columns: string, amount: string) => `EXISTS (
  WITH used AS (SELECT c.${day}, ${columns} FROM ${records} c
      WHERE c.tenant_id = $1 AND c.id = ANY(p.${records}_ids) AND ${amount} > 0),
    now AS (SELECT c.${day}, ${columns} FROM ${records} c
      WHERE c.tenant_id = $1 AND c.employment_id = p.employment_id AND c.${day} BETWEEN r.period_from AND r.period_to AND ${amount} > 0
        AND NOT EXISTS (SELECT FROM ${records} n WHERE n.tenant_id = c.tenant_id AND n.replaces = c.id))
  (TABLE used EXCEPT TABLE now) UNION ALL (TABLE now EXCEPT TABLE used))`;

const terms = (t: string, known: '<=' | '>', table = 'terms') => `${table} ${t}
  JOIN imports ${t}i ON ${t}i.tenant_id = ${t}.tenant_id AND ${t}i.id = ${t}.import_id AND ${t}i.imported_at ${known} r.calculated_at
  WHERE ${t}.tenant_id = $1 AND ${t}.employment_id = p.employment_id`;

const rateChanged = `EXISTS (SELECT FROM ${terms('n', '>', 'current_terms')} AND n.dated <= r.period_to
  AND NOT EXISTS (SELECT FROM terms s WHERE s.tenant_id = $1 AND s.employment_id = p.employment_id
    AND s.dated > n.dated AND s.dated <= r.period_from)
  AND ROW(n.rate_cents, n.overtime_rate_cents) IS DISTINCT FROM
    (SELECT ROW(o.rate_cents, o.overtime_rate_cents) FROM ${terms('o', '<=')} AND o.dated <= greatest(n.dated, r.period_from)
      ORDER BY o.dated DESC, o.revision DESC LIMIT 1))`;

const current = (records: 'hours' | 'leave', day: 'worked_on' | 'taken_on', amount: string) => `EXISTS (SELECT FROM ${records} c
  WHERE c.tenant_id = $1 AND c.employment_id = m.id AND c.${day} BETWEEN r.period_from AND r.period_to AND ${amount} > 0
    AND NOT EXISTS (SELECT FROM ${records} n WHERE n.tenant_id = c.tenant_id AND n.replaces = c.id))`;

const paidElsewhere = `EXISTS (SELECT FROM pay_runs o JOIN pay_run_pays y ON y.tenant_id = o.tenant_id AND y.run_id = o.id
  WHERE o.tenant_id = $1 AND y.employment_id = m.id AND o.period_from <= r.period_to AND o.period_to >= r.period_from
    AND NOT ${replacedRun('o')} AND (o.id = r.id OR NOT ${draftCorrection('o')}))`;

const addedSince = `SELECT r.id, m.id, false, false, false, true
  FROM pay_runs r JOIN employments m ON m.tenant_id = r.tenant_id
  WHERE r.tenant_id = $1 AND r.id = ANY($2) AND m.id <> ALL(r.without_hours) AND NOT ${paidElsewhere}
    AND NOT EXISTS (SELECT FROM pay_run_left_out l WHERE l.tenant_id = $1 AND l.run_id = r.id AND l.employment_id = m.id)
    AND NOT ${replacedRun('r')}
    AND EXISTS (SELECT FROM current_terms t WHERE t.tenant_id = $1 AND t.employment_id = m.id AND t.pay_cycle = r.pay_cycle
      AND t.dated <= r.period_to AND NOT EXISTS (SELECT FROM terms s WHERE s.tenant_id = $1 AND s.employment_id = m.id
        AND s.dated > t.dated AND s.dated <= r.period_from))
    AND (${current('hours', 'worked_on', 'c.ordinary_seconds + c.overtime_seconds')}
      OR ${current('leave', 'taken_on', 'c.taken_seconds')})`;

export async function changedSince(client: PoolClient, tenant: string, runs: readonly string[]): Promise<Map<string, Change[]>> {
  const { rows } = await client.query<Change & { run: string }>(
    `SELECT * FROM (
       SELECT r.id AS run, p.employment_id AS "employmentId",
         ${differ('hours', 'worked_on', 'c.ordinary_seconds, c.overtime_seconds', 'c.ordinary_seconds + c.overtime_seconds')} AS hours,
         ${differ('leave', 'taken_on', 'c.kind, c.taken_seconds', 'c.taken_seconds')} AS leave,
         ${rateChanged} AS rate,
         false AS added
       FROM pay_runs r
       CROSS JOIN LATERAL (
         SELECT y.employment_id, y.hours_ids, y.leave_ids FROM pay_run_pays y WHERE y.tenant_id = $1 AND y.run_id = r.id
         UNION ALL SELECT w, '{}'::uuid[], '{}'::uuid[] FROM unnest(r.without_hours) w
       ) p
       WHERE r.tenant_id = $1 AND r.id = ANY($2)
         AND NOT ${replacedRun('r')}
     ) seen WHERE hours OR leave OR rate
     UNION ALL ${addedSince}`,
    [tenant, runs],
  );
  return new Map([...Map.groupBy(rows, ({ run }) => run)].map(([run, all]) => [run, all.map(({ run: _, ...change }) => change)]));
}

export async function runsOver(client: PoolClient, tenant: string, from: string, to: string) {
  const { rows } = await client.query<{ id: string; from: string; to: string; approved: boolean; correction: string | null }>(
    `SELECT r.id, r.period_from::text AS "from", r.period_to::text AS "to", ${approvedRun('r')} AS approved, ${correctionOf('r')} AS correction
     FROM pay_runs r
     WHERE r.tenant_id = $1 AND r.period_from <= $3 AND r.period_to >= $2 ORDER BY r.period_from, r.id`,
    [tenant, from, to],
  );
  return rows;
}
