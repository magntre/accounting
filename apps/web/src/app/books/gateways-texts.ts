import { formatFigure } from '../../../../../libs/web/src/format.ts';
import type { ApiError } from '../api.ts';
import type { Choice, Gateways } from './gateways-api.ts';

const refusals: Record<string, string> = {
  gateway: 'Write the code as the billing system sends it: 1 to 32 of the small letters a to z, the digits and -.',
  currency: 'Choose a currency.',
  no_account: 'Choose an account.',
  account_stopped: 'That account is not in use. Press Use again for it on Settings, Chart of accounts.',
  role_taken: 'That account is already used for something else. Choose another one.',
  role_type: 'Choose an asset account.',
  bank_account: 'A bank account cannot be used for this. Choose another account.',
  payroll_account: 'Payroll books to that account. Choose another one.',
};

export function gatewayProblem(error: ApiError): string {
  const code = error.details[0]?.code;
  if (code && Object.hasOwn(refusals, code)) return refusals[code]!;
  if (error.status === 403) return 'You are not allowed to change payment gateways.';
  if (error.retryable) return 'We could not tell whether it was saved. Press Save again: saving the same twice does no harm.';
  return `It was not saved.${error.requestId && ` Reference: ${error.requestId}`}`;
}

export function inAccount(accounts: Gateways['accounts'], code: string): string {
  const balances = accounts.find((account) => account.code === code)?.balances ?? [];
  const said = balances
    .filter(({ amount }) => amount !== '0')
    .map(({ amount, currency, decimals }) => `${formatFigure(amount, decimals)} ${currency}`);
  return said.join(', ') || 'Nothing';
}

export function beforeSaving({ gateway, currency, code }: Choice, { gateways, accounts }: Gateways): string {
  const said: string[] = [];
  const now = gateways.find((each) => each.gateway === gateway && each.currency === currency);
  if (now && now.code !== code && now.paid) {
    said.push(`Payments already booked for ${gateway} in ${currency} stay in account ${now.code}. Later ones go to ${code}.`);
  }
  const account = accounts.find((each) => each.code === code);
  if (account && !account.clearing) said.push(`Account ${code} ${account.name} becomes a gateway account. That cannot be undone.`);
  return said.join(' ');
}
