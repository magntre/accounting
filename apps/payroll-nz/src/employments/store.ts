import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Database } from '../../../../libs/database/src/database.ts';
import { csvLine } from '../records/cells.ts';
import { importing, type Refused } from '../records/import.ts';
import { approvedPays, restsOnEnd, runNamed } from '../records/rests.ts';
import { employmentColumns, readEmployments } from './file.ts';
import { approvedRun, correctionOf, missedEnd, replacedRun } from '../runs/standing.ts';
import { planEmployments, type Person, type Stored, type Write } from './plan.ts';
import type { CalculatedPay } from '../../../../libs/payroll-nz/src/nz/calc/pay-run.ts';
import type { Figures } from '../runs/overpaid.ts';
import { readBack } from '../runs/stored.ts';

export type ImportedEmployments = { added: number; ended: number; unchanged: number } | Refused;

export async function storedEmployments(client: PoolClient, tenant: string): Promise<Stored[]> {
  const { rows } = await client.query<Stored>(
    `SELECT m.id, e.code AS employee, m.role, m.starts::text AS starts, m.ends::text AS ends,
       m.end_reason AS "endReason", m.continues_id AS "continuesId"
     FROM employments m JOIN employees e ON e.tenant_id = m.tenant_id AND e.id = m.employee_id
     WHERE m.tenant_id = $1 ORDER BY e.code, m.starts, m.role`,
    [tenant],
  );
  return rows;
}

async function endsRefused(client: PoolClient, tenant: string, writes: readonly Write[]): Promise<string[]> {
  const refused: string[] = [];
  for (const { employment, personId, was } of writes) {
    if (!was?.ends || was.ends === employment.ends) continue;
    const rests = restsOnEnd(await approvedPays(client, tenant, personId), was.id, was.ends);
    if (rests) refused.push(`${was.employee}, ${was.role}, end: cannot be corrected: ${runNamed(rests)} paid this employment on the end on record`);
  }
  return refused;
}

export type PaidAfter = {
  readonly from: string;
  readonly to: string;
  readonly run: string;
  readonly correction: string | null;
  readonly kept?: string;
};

export function paidAfter(database: Database, tenant: string, code: string) {
  return database.withTenant(tenant, async (client) => {
    const { rows } = await client.query<PaidAfter & { id: string }>(
      `SELECT m.id, r.period_from::text AS "from", r.period_to::text AS "to", r.id AS run, ${correctionOf('r')} AS correction
       FROM employments m
       JOIN employees e ON e.tenant_id = m.tenant_id AND e.id = m.employee_id
       JOIN pay_runs r ON r.tenant_id = m.tenant_id AND ${missedEnd('r', 'm')}
       WHERE m.tenant_id = $1 AND e.code = $2 AND ${approvedRun('r')} AND NOT ${replacedRun('r')}
       ORDER BY r.period_from, r.pay_date`,
      [tenant, code],
    );
    const { rows: kept } = await client.query<Omit<PaidAfter, 'kept'> & { id: string; pay: string; paid: string }>(
      `SELECT m.id, r.period_from::text AS "from", r.period_to::text AS "to", r.id AS run, ${correctionOf('r')} AS correction,
         p.pay::text AS pay, o.paid::text AS paid
       FROM employments m
       JOIN employees e ON e.tenant_id = m.tenant_id AND e.id = m.employee_id
       JOIN pay_run_overpayments o ON o.tenant_id = m.tenant_id AND o.employment_id = m.id AND o.answer = 'neither'
       JOIN pay_run_pays p ON p.tenant_id = o.tenant_id AND p.run_id = o.run_id AND p.employment_id = o.employment_id
       JOIN pay_runs r ON r.tenant_id = o.tenant_id AND r.id = o.run_id AND m.ends < r.period_to
       WHERE m.tenant_id = $1 AND e.code = $2 AND NOT ${replacedRun('r')}
         AND EXISTS (SELECT FROM pay_runs w WHERE w.tenant_id = r.tenant_id AND w.period_from = r.period_from
           AND w.period_to = r.period_to AND ${approvedRun('w')} AND ${missedEnd('w', 'm')})
       ORDER BY r.period_from, r.pay_date`,
      [tenant, code],
    );
    const all = [
      ...rows,
      ...kept.map(({ pay, paid, ...run }) => {
        const over = readBack<Figures>(paid).gross.minor - readBack<CalculatedPay>(pay).gross.minor;
        return { ...run, kept: String(over) };
      }),
    ];
    return new Map(all.map(({ id }) => [id, all.filter((row) => row.id === id).map(({ id: _, ...pay }) => pay)]));
  });
}

export function importEmployments(
  database: Database,
  tenant: string,
  by: string,
  text: string,
  { correct = false, expect }: { correct?: boolean; expect?: 'new' | 'known' } = {},
): Promise<ImportedEmployments> {
  return importing(database, { tenant, by, kind: 'employments', text }, async ({ client, record }) => {
    const file = readEmployments(text);
    if ('refused' in file) return file;
    const people = await client.query<Person & { code: string }>(
      'SELECT code, id, born::text AS born FROM employees WHERE tenant_id = $1',
      [tenant],
    );
    const plan = planEmployments(
      file.values,
      await storedEmployments(client, tenant),
      new Map(people.rows.map((person) => [person.code, person])),
      randomUUID,
      { correct, expect },
    );
    if ('refused' in plan) return plan;
    const rested = await endsRefused(client, tenant, plan.writes);
    if (rested.length) return { refused: rested };
    for (const { kind, employment, personId } of plan.writes) {
      const { id, role, starts, ends, endReason, continuesId } = employment;
      if (kind === 'add') {
        await client.query(
          `INSERT INTO employments (tenant_id, id, employee_id, role, starts, ends, end_reason, continues_id, ends_recorded_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, CASE WHEN $6::date IS NOT NULL THEN clock_timestamp() END)`,
          [tenant, id, personId, role, starts, ends, endReason, continuesId],
        );
      } else {
        await client.query(
          `UPDATE employments SET ends = $3, end_reason = $4,
             ends_recorded_at = CASE WHEN ends IS NOT DISTINCT FROM $3 THEN ends_recorded_at WHEN $3::date IS NOT NULL THEN clock_timestamp() END
           WHERE tenant_id = $1 AND id = $2`,
          [tenant, id, ends, endReason],
        );
      }
    }
    await record(
      plan.writes.map(({ kind, employment, personId }) => ({
        employee: personId,
        employment: employment.id,
        kind: kind === 'add' ? 'employment-added' : 'employment-ended',
        changed: kind === 'add' ? [] : ['ends', 'end_reason'],
      })),
      plan.writes.flatMap(({ was, personId }) =>
        was?.ends ? [{ employee: personId, employment: was.id, ends: was.ends, endReason: was.endReason }] : [],
      ),
    );
    const added = plan.writes.filter(({ kind }) => kind === 'add').length;
    return { added, ended: plan.writes.length - added, unchanged: plan.unchanged };
  });
}

export async function listEmployments(database: Database, tenant: string): Promise<readonly string[]> {
  const stored = await database.withTenant(tenant, (client) => storedEmployments(client, tenant));
  const byId = new Map(stored.map((employment) => [employment.id, employment]));
  return [
    employmentColumns.join(),
    ...stored.map(({ employee, role, starts, ends, endReason, continuesId }) => {
      const earlier = continuesId ? byId.get(continuesId) : undefined;
      return csvLine([employee, role, starts, ends, endReason, earlier?.role ?? null, earlier?.starts ?? null]);
    }),
  ];
}
