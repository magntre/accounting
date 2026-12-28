import type { PoolClient } from 'pg';
import type { CalculatedPay } from '../../../../libs/payroll-nz/src/nz/calc/pay-run.ts';
import { nzd } from '../../../../libs/payroll-nz/src/run/money.ts';
import { refused, type Refused } from '../../../../libs/signin/src/refused.ts';
import { readBack } from './stored.ts';

export const overpaymentAnswers = ['not-paid', 'paid-back', 'agreed', 'neither'] as const;

export type OverpaymentAnswer = (typeof overpaymentAnswers)[number];

export type Answered = { readonly employmentId: string; readonly answer: OverpaymentAnswer };

export type Overpayment = Answered & { readonly overCents: bigint };

export const isAnswer = (value: unknown): value is OverpaymentAnswer => overpaymentAnswers.some((answer) => answer === value);

export type Figures = Pick<
  CalculatedPay,
  'gross' | 'paye' | 'studentLoan' | 'kiwisaverEmployee' | 'deductions' | 'net' | 'kiwisaverEmployer' | 'esct'
> & { readonly extraCents: bigint };

export const extraCentsOf = (pay: CalculatedPay & { readonly extraCents?: bigint }): bigint =>
  pay.extraCents ?? pay.lines.reduce((cents, line) => (line.kind === 'extra' ? cents + line.amount.minor : cents), 0n);

export function figuresOf(pay: CalculatedPay): Figures {
  const { gross, paye, studentLoan, kiwisaverEmployee, deductions, net, kiwisaverEmployer, esct } = pay;
  return { gross, paye, studentLoan, kiwisaverEmployee, deductions, net, kiwisaverEmployer, esct, extraCents: extraCentsOf(pay) };
}

export function asPaid<Pay extends CalculatedPay>(pay: Pay, paid: Figures | null): Pay {
  if (!paid) return pay;
  const over = paid.gross.minor - pay.gross.minor;
  const line = { kind: 'other-pay', name: 'Paid more than worked out, before deductions', amount: nzd(over), minutes: 'not-wages' } as const;
  return { ...pay, ...paid, lines: [...pay.lines, line] };
}

type Compared = { readonly employmentId: string; readonly pay: CalculatedPay };

export type Over = { readonly overCents: bigint; readonly was: CalculatedPay };

export function overpaidBy(pays: readonly Compared[], before: readonly Compared[]): ReadonlyMap<string, Over> {
  const earlier = new Map(before.map(({ employmentId, pay }) => [employmentId, pay]));
  return new Map(
    pays.flatMap(({ employmentId, pay }) => {
      const was = earlier.get(employmentId);
      if (!was || was.gross.minor <= pay.gross.minor || was.net.minor <= pay.net.minor) return [];
      return [[employmentId, { overCents: was.net.minor - pay.net.minor, was }] as const];
    }),
  );
}

export function answersFor(over: ReadonlyMap<string, Over>, answered: readonly Answered[]): Refused | readonly (Answered & Over)[] {
  const paired = answered.flatMap((one) => {
    const found = over.get(one.employmentId);
    return found ? [{ ...one, ...found }] : [];
  });
  const whole = paired.length === answered.length && paired.length === over.size;
  return whole && new Set(paired.map(({ employmentId }) => employmentId)).size === over.size
    ? paired
    : refused('unanswered', 'say for each person paid too much what has happened to the money');
}

export async function paysAsPaid<Pay extends CalculatedPay>(client: PoolClient, tenant: string, run: string) {
  const { rows } = await client.query<{ employmentId: string; pay: string; paid: string | null; alternativeDates: string[] }>(
    `SELECT p.employment_id AS "employmentId", p.pay::text AS pay, o.paid::text AS paid,
       p.alternative_dates::text[] AS "alternativeDates"
     FROM pay_run_pays p
     LEFT JOIN pay_run_overpayments o ON o.tenant_id = p.tenant_id AND o.run_id = p.run_id AND o.employment_id = p.employment_id
     WHERE p.tenant_id = $1 AND p.run_id = $2`,
    [tenant, run],
  );
  return rows.map(({ pay, paid, ...rest }) => ({ ...rest, pay: asPaid(readBack<Pay>(pay), paid === null ? null : readBack<Figures>(paid)) }));
}

export async function overpaymentsOf(client: PoolClient, tenant: string, run: string): Promise<readonly Overpayment[]> {
  const { rows } = await client.query<{ employmentId: string; answer: OverpaymentAnswer; over: string }>(
    `SELECT employment_id AS "employmentId", answer, over_cents::text AS over
     FROM pay_run_overpayments WHERE tenant_id = $1 AND run_id = $2`,
    [tenant, run],
  );
  return rows.map(({ over, ...rest }) => ({ ...rest, overCents: BigInt(over) }));
}
