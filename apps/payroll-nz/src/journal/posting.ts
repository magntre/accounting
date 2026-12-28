import { journalOf, type JournalRole } from '../../../../libs/payroll-nz/src/nz/calc/journal.ts';
import type { CalculatedPay } from '../../../../libs/payroll-nz/src/nz/calc/pay-run.ts';

const contractRoles = {
  wages: 'ROLE_WAGES',
  'employer-kiwisaver': 'ROLE_EMPLOYER_RETIREMENT',
  'paye-payable': 'ROLE_TAX_PAYABLE',
  'esct-payable': 'ROLE_EMPLOYER_CONTRIBUTION_TAX_PAYABLE',
  'kiwisaver-payable': 'ROLE_RETIREMENT_PAYABLE',
  'student-loan-payable': 'ROLE_STUDENT_LOAN_PAYABLE',
  'other-deductions-payable': 'ROLE_OTHER_DEDUCTIONS_PAYABLE',
  'net-pay-payable': 'ROLE_NET_PAY_PAYABLE',
} as const satisfies Record<JournalRole, string>;

export type Posting = {
  readonly id: string;
  readonly pay_date: string;
  readonly currency: 'NZD';
  readonly lines: readonly { readonly role: (typeof contractRoles)[JournalRole]; readonly amount: string }[];
  readonly replaces?: string;
  readonly period_from?: string;
  readonly period_to?: string;
};

export function linesOf(runId: string, pays: readonly CalculatedPay[]): Posting['lines'] {
  return journalOf(runId, pays).lines.map(({ role, minor }) => ({ role: contractRoles[role], amount: minor.toString() }));
}

export function postingOf(run: { id: string; payDate: string; from: string; to: string }, lines: Posting['lines'], replaces?: string): Posting {
  return { id: run.id, pay_date: run.payDate, period_from: run.from, period_to: run.to, currency: 'NZD', lines, ...(replaces && { replaces }) };
}

export const answerStates = ['SAVED', 'HELD', 'BOOKED', 'REFUSED', 'NOT_SAVED'] as const;

export type Answer = {
  readonly state: (typeof answerStates)[number];
  readonly reason: string;
  readonly bookedDate?: string;
  readonly reversalDate?: string;
};

export type Response = {
  readonly state?: string;
  readonly reason?: string;
  readonly booked_date?: string;
  readonly reversal_date?: string;
};

export function answerOf({ state, reason, booked_date, reversal_date }: Response): Answer {
  const known = answerStates.find((one) => one !== 'NOT_SAVED' && `POSTING_STATE_${one}` === state) ?? 'SAVED';
  return {
    state: known,
    reason: reason ?? '',
    ...(booked_date && { bookedDate: booked_date }),
    ...(reversal_date && { reversalDate: reversal_date }),
  };
}
