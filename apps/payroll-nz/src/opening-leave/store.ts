import type { PoolClient } from 'pg';
import type { Database } from '../../../../libs/database/src/database.ts';
import { storedEmployments } from '../employments/store.ts';
import { storedSwitch } from '../opening-pay/store.ts';
import { csvLine, decimalOf, none } from '../records/cells.ts';
import { importing, type Refused } from '../records/import.ts';
import { allTaken, openingLeaveColumns, readOpeningLeave } from './file.ts';
import { planOpeningLeave, type Stored } from './plan.ts';

export type ImportedOpeningLeave = { added: number; unchanged: number } | Refused;

type Counted =
  | 'annualHundredths'
  | 'advanceHundredths'
  | 'cashedUpHundredths'
  | 'sickHundredths'
  | 'alternativeHundredths'
  | 'unpaidWeeksAgreed'
  | 'unpaidWeeksOther';

type Row = Omit<Stored, Counted> & Record<Counted, number | null>;

export async function storedLeave(client: PoolClient, tenant: string, employee?: string): Promise<Stored[]> {
  const { rows } = await client.query<Row>(
    `SELECT e.code AS employee, m.role, m.starts::text AS starts, l.annual_since::text AS "annualSince",
       l.annual_moved AS "annualMoved", l.annual_hundredths AS "annualHundredths",
       l.advance_hundredths AS "advanceHundredths", l.cashed_up_hundredths AS "cashedUpHundredths",
       l.sick_since::text AS "sickSince", l.sick_moved AS "sickMoved", l.sick_hundredths AS "sickHundredths",
       l.alternative_hundredths AS "alternativeHundredths", l.unpaid_weeks_agreed AS "unpaidWeeksAgreed",
       l.unpaid_weeks_other AS "unpaidWeeksOther"
     FROM opening_leave l
     JOIN employments m ON m.tenant_id = l.tenant_id AND m.id = l.employment_id
     JOIN employees e ON e.tenant_id = m.tenant_id AND e.id = m.employee_id
     WHERE l.tenant_id = $1 AND ($2::text IS NULL OR e.code = $2)
     ORDER BY e.code, m.starts, m.role`,
    [tenant, employee ?? null],
  );
  return rows.map((row) => ({
    ...row,
    annualHundredths: row.annualHundredths === null ? null : BigInt(row.annualHundredths),
    advanceHundredths: BigInt(row.advanceHundredths!),
    cashedUpHundredths: BigInt(row.cashedUpHundredths!),
    sickHundredths: row.sickHundredths === null ? null : BigInt(row.sickHundredths),
    alternativeHundredths: BigInt(row.alternativeHundredths!),
    unpaidWeeksAgreed: BigInt(row.unpaidWeeksAgreed!),
    unpaidWeeksOther: BigInt(row.unpaidWeeksOther!),
  }));
}

export async function importOpeningLeave(database: Database, tenant: string, by: string, text: string): Promise<ImportedOpeningLeave> {
  return importing(database, { tenant, by, kind: 'opening-leave', text }, async ({ client, begin }) => {
    const file = readOpeningLeave(text);
    if ('refused' in file) return file;
    const recorded = { switchesOn: await storedSwitch(client, tenant), records: await storedLeave(client, tenant) };
    const plan = planOpeningLeave(file.values, recorded, await storedEmployments(client, tenant));
    if ('refused' in plan) return plan;
    if (plan.writes.length) {
      const importId = await begin();
      for (const { employmentId, leave } of plan.writes) {
        await client.query(
          `INSERT INTO opening_leave (tenant_id, employment_id, import_id, annual_since, annual_moved, annual_hundredths,
             advance_hundredths, cashed_up_hundredths, sick_since, sick_moved, sick_hundredths, alternative_hundredths,
             unpaid_weeks_agreed, unpaid_weeks_other)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
          [
            tenant,
            employmentId,
            importId,
            leave.annualSince,
            leave.annualMoved,
            leave.annualHundredths,
            leave.advanceHundredths,
            leave.cashedUpHundredths,
            leave.sickSince,
            leave.sickMoved,
            leave.sickHundredths,
            leave.alternativeHundredths,
            leave.unpaidWeeksAgreed,
            leave.unpaidWeeksOther,
          ].map((value) => (typeof value === 'bigint' ? value.toString() : value)),
        );
      }
    }
    return { added: plan.writes.length, unchanged: plan.unchanged };
  });
}

export function leaveLine(leave: Stored): string {
  const days = (value: bigint) => (value ? decimalOf(value) : none);
  const left = (value: bigint | null) => (value === null ? none : value ? decimalOf(value) : allTaken);
  const weeks = (value: bigint) => (value ? String(value) : none);
  return csvLine([
    leave.employee,
    leave.role,
    leave.starts,
    leave.annualSince,
    leave.annualMoved,
    left(leave.annualHundredths),
    days(leave.advanceHundredths),
    days(leave.cashedUpHundredths),
    leave.sickSince,
    leave.sickMoved,
    left(leave.sickHundredths),
    days(leave.alternativeHundredths),
    weeks(leave.unpaidWeeksAgreed),
    weeks(leave.unpaidWeeksOther),
  ]);
}

export async function listOpeningLeave(database: Database, tenant: string): Promise<readonly string[]> {
  const stored = await database.withTenant(tenant, (client) => storedLeave(client, tenant));
  return [openingLeaveColumns.join(), ...stored.map(leaveLine)];
}
