import type { PoolClient } from 'pg';
import type { Database } from '../../../../libs/database/src/database.ts';
import { parseDate, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';
import { InvalidInput } from '../../../../libs/payroll-nz/src/run/invalid-input.ts';
import { nzd } from '../../../../libs/payroll-nz/src/run/money.ts';
import { dollars } from '../compare.ts';
import { storedEmployments } from '../employments/store.ts';
import { csvLine } from '../records/cells.ts';
import { importing, type Refused } from '../records/import.ts';
import { openingPayColumns, readOpeningPay } from './file.ts';
import { planOpeningPay, type Stored } from './plan.ts';

export type ImportedOpeningPay = { added: number; unchanged: number } | Refused;

type Row = Omit<Stored, 'amountCents'> & { amount: string };

export async function storedPayments(client: PoolClient, tenant: string, employee?: string): Promise<Stored[]> {
  const { rows } = await client.query<Row>(
    `SELECT e.code AS employee, m.role, m.starts::text AS starts, p.period_start::text AS "periodStart",
       p.period_end::text AS "periodEnd", p.earned_on::text AS "earnedOn", p.kind, p.amount_cents::text AS amount,
       p.contractual, p.regular
     FROM opening_pay p
     JOIN employments m ON m.tenant_id = p.tenant_id AND m.id = p.employment_id
     JOIN employees e ON e.tenant_id = m.tenant_id AND e.id = m.employee_id
     WHERE p.tenant_id = $1 AND ($2::text IS NULL OR e.code = $2)
     ORDER BY e.code, m.starts, m.role, p.period_start, p.earned_on, p.line`,
    [tenant, employee ?? null],
  );
  return rows.map(({ amount, ...paid }) => ({ ...paid, amountCents: BigInt(amount) }));
}

export async function storedSwitch(client: PoolClient, tenant: string): Promise<CalendarDate | null> {
  const { rows } = await client.query<{ on: string }>('SELECT switches_on::text AS on FROM switches WHERE tenant_id = $1', [tenant]);
  return rows[0] ? parseDate(rows[0].on) : null;
}

function switchDateOf(text: string): CalendarDate | undefined {
  try {
    return parseDate(text);
  } catch (error) {
    if (!(error instanceof InvalidInput)) throw error;
    return undefined;
  }
}

export async function importOpeningPay(
  database: Database,
  tenant: string,
  by: string,
  switchDate: string,
  text: string,
): Promise<ImportedOpeningPay> {
  const switchesOn = switchDateOf(switchDate);
  if (!switchesOn) return { refused: ['the switch date is a date written YYYY-MM-DD'] };
  return importing(database, { tenant, by, kind: 'opening-pay', text }, async ({ client, today, begin }) => {
    const file = readOpeningPay(text, today);
    if ('refused' in file) return file;
    const recorded = { switchesOn: await storedSwitch(client, tenant), payments: await storedPayments(client, tenant) };
    const plan = planOpeningPay(file.values, { switchesOn, today }, recorded, await storedEmployments(client, tenant));
    if ('refused' in plan) return plan;
    if (plan.writes.length) {
      const importId = await begin();
      if (!recorded.switchesOn) {
        await client.query('INSERT INTO switches (tenant_id, switches_on, import_id) VALUES ($1, $2, $3)', [tenant, switchesOn, importId]);
      }
      for (const { employmentId, payments } of plan.writes) {
        for (const [index, paid] of payments.entries()) {
          await client.query(
            `INSERT INTO opening_pay (tenant_id, employment_id, line, import_id, period_start, period_end, earned_on, kind,
               amount_cents, contractual, regular)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
            [
              tenant,
              employmentId,
              index + 1,
              importId,
              paid.periodStart,
              paid.periodEnd,
              paid.earnedOn,
              paid.kind,
              paid.amountCents.toString(),
              paid.contractual,
              paid.regular,
            ],
          );
        }
      }
    }
    return { added: plan.writes.reduce((sum, { payments }) => sum + payments.length, 0), unchanged: plan.unchanged };
  });
}

export function paymentLine(paid: Stored): string {
  const yes = (value: boolean) => (value ? 'yes' : 'no');
  return csvLine([
    paid.employee,
    paid.role,
    paid.starts,
    paid.periodStart,
    paid.periodEnd,
    paid.earnedOn,
    paid.kind,
    dollars(nzd(paid.amountCents)),
    yes(paid.contractual),
    yes(paid.regular),
  ]);
}

export async function listOpeningPay(database: Database, tenant: string): Promise<readonly string[]> {
  const stored = await database.withTenant(tenant, (client) => storedPayments(client, tenant));
  return [openingPayColumns.join(), ...stored.map(paymentLine)];
}
