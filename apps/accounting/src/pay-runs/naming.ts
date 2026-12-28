import type { PayRunNamed } from '../../../../libs/api/src/pay-run-name.ts';
import { debitRoles } from './run.ts';

export type NamingRow = {
  periodFrom: string | null;
  periodTo: string | null;
  correction: boolean;
  tellingTotal: string | null;
  currency: string;
};

const costRoles = debitRoles.map((role) => `'${role}'`).join(', ');

export const namingColumns = (run: string) => `${run}.period_from::text AS "periodFrom", ${run}.period_to::text AS "periodTo",
  ${run}.replaces IS NOT NULL AND EXISTS (SELECT FROM pay_runs o WHERE o.tenant_id = ${run}.tenant_id AND o.pay_date = ${run}.pay_date AND o.id <> ${run}.id
      AND (o.period_from IS NULL OR ${run}.period_from IS NULL OR (o.period_from, o.period_to) = (${run}.period_from, ${run}.period_to))) AS correction,
  CASE WHEN EXISTS (SELECT FROM pay_runs o WHERE o.tenant_id = ${run}.tenant_id AND o.pay_date = ${run}.pay_date AND o.id <> ${run}.id
      AND o.period_from IS NOT DISTINCT FROM ${run}.period_from AND o.period_to IS NOT DISTINCT FROM ${run}.period_to
      AND (o.replaces IS NULL) = (${run}.replaces IS NULL))
    THEN (SELECT coalesce(sum(l.amount), 0)::text FROM pay_run_lines l
      WHERE l.tenant_id = ${run}.tenant_id AND l.run_id = ${run}.id AND l.role IN (${costRoles})) END AS "tellingTotal"`;

export const namingOf = ({ periodFrom, periodTo, correction, tellingTotal, currency }: Partial<NamingRow>): Omit<PayRunNamed, 'payDate'> => ({
  period: periodFrom && periodTo ? { from: periodFrom, to: periodTo } : null,
  correction: correction ?? false,
  tellingTotal: tellingTotal && currency ? { amount: tellingTotal, currency } : null,
});
