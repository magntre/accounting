import type { PoolClient } from 'pg';
import type { Database } from '../../../../libs/database/src/database.ts';
import { nzd } from '../../../../libs/payroll-nz/src/run/money.ts';
import { dollars } from '../compare.ts';
import { storedEmployments } from '../employments/store.ts';
import { csvLine, decimalOf } from '../records/cells.ts';
import { importing, type Refused } from '../records/import.ts';
import { readTerms, termsColumns } from './file.ts';
import { planTerms, type Stored } from './plan.ts';

export type ImportedTerms = { added: number; unchanged: number; held: number } | Refused;

export type NotByTheHour = { readonly include?: boolean; readonly holding?: (row: string) => void };

type Row = Omit<Stored, 'rateCents' | 'overtimeRateCents' | 'weekDays' | 'dayHours'> & {
  rate: string;
  overtime: string | null;
  week: number | null;
  day: number | null;
};

async function storedFor(client: PoolClient, tenant: string): Promise<Stored[]> {
  const { rows } = await client.query<Row>(
    `SELECT e.code AS employee, m.role, m.starts::text AS starts, t.dated::text AS dated, t.pay_fixed_by AS "payFixedBy",
       t.rate_cents::text AS rate, t.rate_per AS "ratePer", t.overtime_rate_cents::text AS overtime,
       t.pay_cycle AS "payCycle", t.work_pattern AS "workPattern",
       t.week_day_hundredths AS week, t.day_hour_hundredths AS day, t.agreed_by AS "agreedBy", t.agreed_on::text AS "agreedOn",
       t.holiday_region AS "holidayRegion"
     FROM terms t
     JOIN employments m ON m.tenant_id = t.tenant_id AND m.id = t.employment_id
     JOIN employees e ON e.tenant_id = m.tenant_id AND e.id = m.employee_id
     WHERE t.tenant_id = $1 ORDER BY e.code, m.starts, m.role, t.dated`,
    [tenant],
  );
  return rows.map(({ rate, overtime, week, day, ...terms }) => ({
    ...terms,
    rateCents: BigInt(rate),
    overtimeRateCents: overtime === null ? null : BigInt(overtime),
    weekDays: week === null ? null : BigInt(week),
    dayHours: day === null ? null : BigInt(day),
  }));
}

export function importTerms(
  database: Database,
  tenant: string,
  by: string,
  text: string,
  { include = false, holding }: NotByTheHour = {},
): Promise<ImportedTerms> {
  return importing(database, { tenant, by, kind: 'terms', text }, async ({ client, today, begin }) => {
    const file = readTerms(text, today);
    if ('refused' in file) return file;
    const plan = planTerms(file.values, await storedFor(client, tenant), await storedEmployments(client, tenant), include);
    if ('refused' in plan) return plan;
    if (holding) plan.held.forEach(holding);
    if (plan.writes.length) {
      const importId = await begin();
      for (const { terms, employmentId } of plan.writes) {
        await client.query(
          `INSERT INTO terms (tenant_id, employment_id, dated, import_id, pay_fixed_by, rate_cents, rate_per, pay_cycle,
             work_pattern, week_day_hundredths, day_hour_hundredths, agreed_by, agreed_on, holiday_region, overtime_rate_cents)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
          [
            tenant,
            employmentId,
            terms.dated,
            importId,
            terms.payFixedBy,
            terms.rateCents.toString(),
            terms.ratePer,
            terms.payCycle,
            terms.workPattern,
            terms.weekDays?.toString() ?? null,
            terms.dayHours?.toString() ?? null,
            terms.agreedBy,
            terms.agreedOn,
            terms.holidayRegion,
            terms.overtimeRateCents?.toString() ?? null,
          ],
        );
      }
    }
    return { added: plan.writes.length, unchanged: plan.unchanged, held: plan.held.length };
  });
}

export async function listTerms(database: Database, tenant: string): Promise<readonly string[]> {
  const stored = await database.withTenant(tenant, (client) => storedFor(client, tenant));
  const decimal = (value: bigint | null) => (value === null ? null : decimalOf(value));
  return [
    termsColumns.join(),
    ...stored.map((terms) =>
      csvLine([
        terms.employee,
        terms.role,
        terms.starts,
        terms.dated,
        terms.payFixedBy,
        dollars(nzd(terms.rateCents)),
        terms.ratePer,
        terms.overtimeRateCents === null ? null : dollars(nzd(terms.overtimeRateCents)),
        terms.payCycle,
        terms.workPattern,
        decimal(terms.weekDays),
        decimal(terms.dayHours),
        terms.agreedBy,
        terms.agreedOn,
        terms.holidayRegion,
      ]),
    ),
  ];
}
