import { accountRoles, type AccountRole } from '../../../../../libs/api/src/account-roles.ts';
import type { ApiError } from '../api.ts';
import type { Account, RoleChoice } from './books-api.ts';

const refusals: Record<string, string> = {
  role_taken: 'That account is already chosen for something else.',
  bank_account: 'A bank account cannot be used for this. Choose another account.',
  payroll_account: 'Payroll books to that account. Choose another one.',
  role_type: 'That account is the wrong type for this.',
  account_used: 'Choose an account with nothing booked to it yet.',
  role_used: 'The account chosen now has entries booked to it, so it cannot be changed.',
  no_account: 'No account has that code any more. Load the page again.',
};

export function roleLabel(role: AccountRole): string {
  const words = accountRoles[role].account.replace(/^an account for /, '');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function eligible(role: AccountRole, accounts: readonly Account[], chosen: readonly RoleChoice[]): readonly Account[] {
  const types: readonly string[] = accountRoles[role].types;
  const elsewhere = new Set(chosen.filter((each) => each.role !== role).map((each) => each.code));
  return accounts.filter((account) => types.includes(account.type) && !elsewhere.has(account.code));
}

export function saveProblem(error: ApiError): string {
  const code = error.details[0]?.code;
  if (code && Object.hasOwn(refusals, code)) return refusals[code]!;
  if (error.status === 403) return 'You are not allowed to choose accounts.';
  if (error.retryable) return 'We could not tell whether it was saved. Press Save again: choosing the same account twice does no harm.';
  return `It was not saved.${error.requestId && ` Reference: ${error.requestId}`}`;
}
