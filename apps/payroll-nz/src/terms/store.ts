import type { PoolClient } from 'pg';
import type { Database } from '../../../../libs/database/src/database.ts';
import { nzd } from '../../../../libs/payroll-nz/src/run/money.ts';
import { dollars } from '../compare.ts';
import { storedEmployments } from '../employments/store.ts';
import { csvLine, decimalOf } from '../records/cells.ts';
import { importing, type Refused } from '../records/import.ts';
import { showTime } from '../views/time.ts';
import { readTerms, termsColumns } from './file.ts';
import { planTerms, type Stored } from './plan.ts';

export type ImportedTerms = { added: number; corrected: number; unchanged: number; held: number } | Refused;

export type TermsChoices = { readonly include?: boolean; readonly correct?: boolean; readonly holding?: (row: string) => void };

type Row = Omit<Stored, 'rateCents' | 'overtimeRateCents' | 'weekDays' | 'daySeconds'> & {
  rate: string;
  overtime: string | null;
  week: number | null;
  day: number | null;
  revision: number;
  paid: boolean;
};

async function storedFor(client: PoolClient, tenant: string, correcting = false): Promise<Stored[]> {
  const { rows } = await client.query<Row>(
    `SELECT e.code AS employee, m.role, m.starts::text AS starts, t.dated::text AS dated, t.pay_fixed_by AS "payFixedBy",
       t.rate_cents::text AS rate, t.rate_per AS "ratePer", t.overtime_rate_cents::text AS overtime,
       t.pay_cycle AS "payCycle", t.work_pattern AS "workPattern",
       t.week_day_hundredths AS week, t.day_seconds AS day, t.agreed_by AS "agreedBy", t.agreed_on::text AS "agreedOn",
       t.holiday_region AS "holidayRegion", t.revision,
       $2 AND EXISTS (SELECT FROM terms f
         JOIN imports i ON i.tenant_id = f.tenant_id AND i.id = f.import_id
         JOIN pay_run_pays y ON y.tenant_id = f.tenant_id AND y.employment_id = f.employment_id
         JOIN pay_runs r ON r.tenant_id = y.tenant_id AND r.id = y.run_id
         JOIN pay_run_approvals a ON a.tenant_id = r.tenant_id AND a.run_id = r.id
         WHERE f.tenant_id = t.tenant_id AND f.employment_id = t.employment_id AND f.dated = t.dated
           AND a.approved_at >= i.imported_at AND r.period_to >= f.dated
           AND NOT EXISTS (SELECT FROM terms s
             JOIN imports si ON si.tenant_id = s.tenant_id AND si.id = s.import_id
             WHERE s.tenant_id = f.tenant_id AND s.employment_id = f.employment_id
               AND s.dated > f.dated AND s.dated <= r.period_from AND si.imported_at <= a.approved_at)) AS paid
     FROM current_terms t
     JOIN employments m ON m.tenant_id = t.tenant_id AND m.id = t.employment_id
     JOIN employees e ON e.tenant_id = m.tenant_id AND e.id = m.employee_id
     WHERE t.tenant_id = $1 ORDER BY e.code, m.starts, m.role, t.dated`,
    [tenant, correcting],
  );
  return rows.map(({ rate, overtime, week, day, ...terms }) => ({
    ...terms,
    rateCents: BigInt(rate),
    overtimeRateCents: overtime === null ? null : BigInt(overtime),
    weekDays: week === null ? null : BigInt(week),
    daySeconds: day === null ? null : BigInt(day),
  }));
}

export function importTerms(
  database: Database,
  tenant: string,
  by: string,
  text: string,
  { include = false, correct = false, holding }: TermsChoices = {},
): Promise<ImportedTerms> {
  return importing(database, { tenant, by, kind: 'terms', text }, async ({ client, today, begin }) => {
    const file = readTerms(text, today);
    if ('refused' in file) return file;
    const plan = planTerms(file.values, await storedFor(client, tenant, correct), await storedEmployments(client, tenant), { include, correct });
    if ('refused' in plan) return plan;
    if (holding) plan.held.forEach(holding);
    if (plan.writes.length) {
      const importId = await begin();
      for (const { terms, employmentId, revision } of plan.writes) {
        await client.query(
          `INSERT INTO terms (tenant_id, employment_id, dated, import_id, pay_fixed_by, rate_cents, rate_per, pay_cycle,
             work_pattern, week_day_hundredths, day_seconds, agreed_by, agreed_on, holiday_region, overtime_rate_cents, revision)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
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
            terms.daySeconds?.toString() ?? null,
            terms.agreedBy,
            terms.agreedOn,
            terms.holidayRegion,
            terms.overtimeRateCents?.toString() ?? null,
            revision,
          ],
        );
      }
    }
    const corrected = plan.writes.filter(({ revision }) => revision > 1).length;
    return { added: plan.writes.length - corrected, corrected, unchanged: plan.unchanged, held: plan.held.length };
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
        terms.daySeconds === null ? null : showTime(terms.daySeconds),
        terms.agreedBy,
        terms.agreedOn,
        terms.holidayRegion,
      ]),
    ),
  ];
}
