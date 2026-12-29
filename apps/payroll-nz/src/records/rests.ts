import type { PoolClient } from 'pg';
import { agesReadInPeriod, agesReadOnPayDate } from '../../../../libs/payroll-nz/src/nz/calc/pay-run.ts';
import { addYears, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';

export type ApprovedPay = {
  readonly employmentId: string;
  readonly from: CalendarDate;
  readonly to: CalendarDate;
  readonly payDate: CalendarDate;
  readonly sawEnd: boolean;
  readonly replaced: boolean;
};

export async function approvedPays(client: PoolClient, tenant: string, person: string): Promise<readonly ApprovedPay[]> {
  const { rows } = await client.query<ApprovedPay>(
    `SELECT y.employment_id AS "employmentId", r.period_from::text AS "from", r.period_to::text AS "to", r.pay_date::text AS "payDate",
       coalesce(r.calculated_at > m.ends_recorded_at, true) AS "sawEnd",
       EXISTS (SELECT FROM pay_runs n JOIN pay_run_approvals w ON w.tenant_id = n.tenant_id AND w.run_id = n.id
         WHERE n.tenant_id = r.tenant_id AND n.replaces = r.id) AS replaced
     FROM pay_run_pays y
     JOIN employments m ON m.tenant_id = y.tenant_id AND m.id = y.employment_id
     JOIN pay_runs r ON r.tenant_id = y.tenant_id AND r.id = y.run_id
     JOIN pay_run_approvals a ON a.tenant_id = r.tenant_id AND a.run_id = r.id
     WHERE y.tenant_id = $1 AND m.employee_id = $2 ORDER BY r.period_from, r.pay_date`,
    [tenant, person],
  );
  return rows;
}

export const runNamed = ({ from, to }: ApprovedPay) => `the approved pay run for ${from} to ${to}`;

export function restsOnBirth(pays: readonly ApprovedPay[], was: CalendarDate, now: CalendarDate): ApprovedPay | undefined {
  const [first, last] = [was, now].toSorted() as [CalendarDate, CalendarDate];
  const differsOn = (ages: readonly number[], from: CalendarDate, to: CalendarDate) =>
    ages.some((age) => addYears(first, age) <= to && addYears(last, age) > from);
  return pays.find(({ from, to, payDate }) => differsOn(agesReadInPeriod, from, to) || differsOn(agesReadOnPayDate, payDate, payDate));
}

export function paidPast(pays: readonly ApprovedPay[], employmentId: string, ends: string) {
  const past = pays.filter((pay) => pay.employmentId === employmentId && !pay.sawEnd && !pay.replaced && pay.to > ends);
  return [...new Map(past.map(({ from, to }) => [`${from} ${to}`, { from, to }])).values()];
}

export function restsOnEnd(pays: readonly ApprovedPay[], employmentId: string, was: CalendarDate): ApprovedPay | undefined {
  return pays.find((pay) => pay.employmentId === employmentId && pay.sawEnd && pay.to >= was);
}
