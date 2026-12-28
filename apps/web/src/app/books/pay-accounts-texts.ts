import type { ApiError } from '../api.ts';
import type { PayrollAccounts, PayrollRole } from './pay-accounts-api.ts';

export const payLabels: Record<PayrollRole, string> = {
  wages: 'Wages, the cost',
  employer_retirement: 'Employer KiwiSaver, the cost',
  tax_payable: 'PAYE owed to Inland Revenue',
  employer_contribution_tax_payable: 'Tax on employer KiwiSaver (ESCT) owed',
  retirement_payable: 'KiwiSaver owed',
  student_loan_payable: 'Student loan repayments owed',
  child_support_payable: 'Child support owed',
  other_deductions_payable: 'Other deductions from pay',
  net_pay_payable: 'Pay owed to employees',
};

const refusals: Record<string, string> = {
  no_account: 'No account has that code any more. Load the page again.',
  account_stopped: 'That account is not in use. Press Use again for it on Settings, Chart of accounts.',
  role_taken: 'That account is already used for something else. Choose another one.',
  bank_account: 'A bank account cannot be used for this. Choose another account.',
  role_type: 'That account is the wrong type for this.',
};

export function payProblem(error: ApiError): string {
  const code = error.details[0]?.code;
  if (code && Object.hasOwn(refusals, code)) return refusals[code]!;
  if (error.status === 403) return 'You are not allowed to choose payroll accounts.';
  if (error.retryable) return 'We could not tell whether it was saved. Press Save again: choosing the same account twice does no harm.';
  return `It was not saved.${error.requestId && ` Reference: ${error.requestId}`}`;
}

export function payOptions(types: readonly string[], candidates: PayrollAccounts['candidates']): PayrollAccounts['candidates'] {
  return candidates.filter(({ type }) => types.includes(type));
}

export function stillMissing(accounts: PayrollAccounts['accounts']): string {
  const missing = accounts.filter(({ code }) => code === null).length;
  if (!missing) return 'Each of them has an account.';
  const have = missing === 1 ? '1 has no account yet' : `${missing} have no account yet`;
  return `${have}. A pay run that needs ${missing === 1 ? 'it' : 'one of them'} is held until it is chosen here and the payroll system sends the run again.`;
}
