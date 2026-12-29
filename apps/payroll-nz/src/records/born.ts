import type { Database } from '../../../../libs/database/src/database.ts';
import type { CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import type { PoolClient } from 'pg';
import { approvedRun, correctionOf, replacedRun } from '../runs/standing.ts';
import { approvedPays, readBetween, restingOnBirth } from './rests.ts';

export type BornSince = {
  readonly employmentId: string;
  readonly run: string;
  readonly from: CalendarDate;
  readonly to: CalendarDate;
  readonly payDate: CalendarDate;
  readonly readFrom: CalendarDate;
  readonly readTo: CalendarDate;
  readonly approved: boolean;
  readonly correction: string | null;
};

export type Touched = Pick<BornSince, 'run' | 'from' | 'to' | 'payDate'>;

export async function bornSince(
  client: PoolClient,
  tenant: string,
  { code = null, run = null }: { readonly code?: string | null; readonly run?: string | null },
): Promise<readonly BornSince[]> {
  const { rows } = await client.query<BornSince & { born: CalendarDate; was: CalendarDate | null }>(
    `SELECT y.employment_id AS "employmentId", r.id AS run, r.period_from::text AS "from", r.period_to::text AS "to",
       r.pay_date::text AS "payDate",
       ${readBetween('r', 'y')}, ${approvedRun('r')} AS approved, ${correctionOf('r')} AS correction, e.born::text AS born,
       (SELECT x.born::text FROM replaced_values x
          JOIN imports i ON i.tenant_id = x.tenant_id AND i.id = x.import_id
        WHERE x.tenant_id = r.tenant_id AND x.employee_id = e.id AND x.born IS NOT NULL
          AND i.imported_at >= r.calculated_at
        ORDER BY i.imported_at LIMIT 1) AS was
     FROM pay_run_pays y
     JOIN employments m ON m.tenant_id = y.tenant_id AND m.id = y.employment_id
     JOIN employees e ON e.tenant_id = m.tenant_id AND e.id = m.employee_id
     JOIN pay_runs r ON r.tenant_id = y.tenant_id AND r.id = y.run_id
     WHERE y.tenant_id = $1 AND ($2::text IS NULL OR e.code = $2) AND ($3::uuid IS NULL OR r.id = $3) AND NOT ${replacedRun('r')}
     ORDER BY r.period_from, r.pay_date`,
    [tenant, code, run],
  );
  return rows.flatMap(({ born, was, ...pay }) => (was && restingOnBirth([pay], was, born).length ? [pay] : []));
}

export async function touchedByBirth(client: PoolClient, tenant: string, person: string, was: CalendarDate, now: CalendarDate) {
  const pays = (await approvedPays(client, tenant, person)).filter(({ replaced }) => !replaced);
  const touched = restingOnBirth(pays, was, now);
  return [...new Map(touched.map(({ run, from, to, payDate }): [string, Touched] => [run, { run, from, to, payDate }])).values()];
}

export function touchedRuns(database: Database, tenant: string, code: string, born: CalendarDate): Promise<readonly Touched[]> {
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<{ id: string; born: CalendarDate; started: boolean }>(
      `SELECT e.id, e.born::text AS born,
         EXISTS (SELECT FROM employments m WHERE m.tenant_id = e.tenant_id AND m.employee_id = e.id AND m.starts < $3) AS started
       FROM employees e WHERE e.tenant_id = $1 AND e.code = $2`,
      [tenant, code, born],
    );
    const [person] = rows;
    return person && !person.started ? touchedByBirth(client, tenant, person.id, person.born, born) : [];
  });
}

export function bornSinceFor(database: Database, tenant: string, code: string): Promise<readonly BornSince[]> {
  return database.withTenant(tenant, async (client) => (await bornSince(client, tenant, { code })).filter(({ approved }) => approved));
}
