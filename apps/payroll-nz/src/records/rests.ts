import type { PoolClient } from 'pg';
import { agesReadInPeriod, agesReadOnPayDate } from '../../../../libs/payroll-nz/src/nz/calc/pay-run.ts';
import { addYears, type CalendarDate } from '../../../../libs/payroll-nz/src/run/dates.ts';

export type ApprovedPay = {
  readonly run: string;
  readonly employmentId: string;
  readonly from: CalendarDate;
  readonly to: CalendarDate;
  readonly payDate: CalendarDate;
  readonly readFrom: CalendarDate;
  readonly readTo: CalendarDate;
  readonly sawEnd: boolean;
  readonly replaced: boolean;
};

const takenOn = (pick: 'min' | 'max', pay: string) =>
  `(SELECT ${pick}((line->>'takenOn')::date) FROM jsonb_array_elements(${pay}.pay->'lines') line)`;

export const readBetween = (run: string, pay: string) =>
  `LEAST(${run}.period_from, ${takenOn('min', pay)})::text AS "readFrom",
       GREATEST(${run}.period_to, ${takenOn('max', pay)})::text AS "readTo"`;

export async function approvedPays(client: PoolClient, tenant: string, person: string): Promise<readonly ApprovedPay[]> {
  const { rows } = await client.query<ApprovedPay>(
    `SELECT r.id AS run, y.employment_id AS "employmentId", r.period_from::text AS "from", r.period_to::text AS "to", r.pay_date::text AS "payDate",
       ${readBetween('r', 'y')},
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

export function restingOnBirth<Pay extends Pick<ApprovedPay, 'payDate' | 'readFrom' | 'readTo'>>(
  pays: readonly Pay[],
  was: CalendarDate,
  now: CalendarDate,
): Pay[] {
  const [first, last] = [was, now].toSorted() as [CalendarDate, CalendarDate];
  const differsOn = (ages: readonly number[], from: CalendarDate, to: CalendarDate) =>
    ages.some((age) => {
      const [sooner, later] = [addYears(first, age), addYears(last, age)];
      return sooner < later && sooner <= to && later > from;
    });
  return pays.filter(({ readFrom, readTo, payDate }) => differsOn(agesReadInPeriod, readFrom, readTo) || differsOn(agesReadOnPayDate(payDate), payDate, payDate));
}

export function restsOnEnd(pays: readonly ApprovedPay[], employmentId: string, was: CalendarDate): ApprovedPay | undefined {
  return pays.find((pay) => pay.employmentId === employmentId && pay.sawEnd && pay.to >= was);
}
