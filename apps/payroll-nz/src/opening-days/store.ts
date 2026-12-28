import { showTime } from '../views/time.ts';
import type { PoolClient } from 'pg';
import type { Database } from '../../../../libs/database/src/database.ts';
import { storedEmployments } from '../employments/store.ts';
import { csvLine } from '../records/cells.ts';
import { importing, type Refused } from '../records/import.ts';
import { openingDaysColumns, readOpeningDays } from './file.ts';
import { planOpeningDays, type PayPeriod, type Stored } from './plan.ts';

export type ImportedOpeningDays = { added: number; unchanged: number } | Refused;

type Row = Omit<Stored, 'workedSeconds'> & { hours: number };

export async function storedDays(client: PoolClient, tenant: string, employee?: string): Promise<Stored[]> {
  const { rows } = await client.query<Row>(
    `SELECT e.code AS employee, m.role, m.starts::text AS starts, d.worked_on::text AS date, d.day,
       d.worked_seconds AS hours
     FROM opening_days d
     JOIN employments m ON m.tenant_id = d.tenant_id AND m.id = d.employment_id
     JOIN employees e ON e.tenant_id = m.tenant_id AND e.id = m.employee_id
     WHERE d.tenant_id = $1 AND ($2::text IS NULL OR e.code = $2)
     ORDER BY e.code, m.starts, m.role, d.worked_on, d.day DESC`,
    [tenant, employee ?? null],
  );
  return rows.map(({ hours, ...day }) => ({ ...day, workedSeconds: BigInt(hours) }));
}

async function storedPeriods(client: PoolClient, tenant: string): Promise<PayPeriod[]> {
  const { rows } = await client.query<PayPeriod>(
    `SELECT DISTINCT employment_id AS "employmentId", period_start::text AS start, period_end::text AS "end"
     FROM opening_pay WHERE tenant_id = $1`,
    [tenant],
  );
  return rows;
}

export async function importOpeningDays(database: Database, tenant: string, by: string, text: string): Promise<ImportedOpeningDays> {
  return importing(database, { tenant, by, kind: 'opening-days', text }, async ({ client, begin }) => {
    const file = readOpeningDays(text);
    if ('refused' in file) return file;
    const recorded = { days: await storedDays(client, tenant), periods: await storedPeriods(client, tenant) };
    const plan = planOpeningDays(file.values, recorded, await storedEmployments(client, tenant));
    if ('refused' in plan) return plan;
    if (plan.writes.length) {
      const importId = await begin();
      for (const { employmentId, days } of plan.writes) {
        for (const worked of days) {
          await client.query(
            `INSERT INTO opening_days (tenant_id, employment_id, worked_on, day, worked_seconds, import_id)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [tenant, employmentId, worked.date, worked.day, worked.workedSeconds.toString(), importId],
          );
        }
      }
    }
    return { added: plan.writes.reduce((sum, { days }) => sum + days.length, 0), unchanged: plan.unchanged };
  });
}

export function dayLine(worked: Stored): string {
  return csvLine([worked.employee, worked.role, worked.starts, worked.date, worked.day, showTime(worked.workedSeconds)]);
}

export async function listOpeningDays(database: Database, tenant: string): Promise<readonly string[]> {
  const stored = await database.withTenant(tenant, (client) => storedDays(client, tenant));
  return [openingDaysColumns.join(), ...stored.map(dayLine)];
}
