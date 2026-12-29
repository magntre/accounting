import { accountRoles, isAccountRole } from '../../../../../libs/api/src/account-roles.ts';
import type { ErrorDetail } from '../../../../../libs/api/src/errors.ts';
import type { Balance } from '../../../../../libs/api/src/routes.ts';
import type { ApiError } from '../api.ts';
import { money } from '../documents/documents-view.ts';
import type { Imported } from './books-api.ts';
import { describe, fileProblem, type Words } from './file-texts.ts';
import { payLabels } from './pay-accounts-texts.ts';
import type { PayrollRole } from './pay-accounts-api.ts';

const count = (number: number, word: string) => `${number} ${word}${number === 1 ? '' : 's'}`;

export const changes = ({ added, renamed }: Imported) => added + renamed;

export const summary = ({ added, renamed, unchanged, stopped }: Imported) =>
  `${count(added, 'new account')}, ${renamed} renamed, ${unchanged} unchanged.${stopped ? ` ${count(stopped, 'account')} in the file ${stopped === 1 ? 'is' : 'are'} not in use, and ${stopped === 1 ? 'stays' : 'stay'} so.` : ''}`;

export const listCaption = (accounts: number) => `${count(accounts, 'account')}, by code`;

export const stoppedHeading = (accounts: number) => `${count(accounts, 'account')} not in use`;

export function stopQuestion({ code, name }: { code: string; name: string }, balances: Balance[], home: string): string {
  const held = balances.map(({ amount, currency, decimals }) => {
    const credit = amount.startsWith('-');
    return `${money({ amount: credit ? amount.slice(1) : amount, currency }, decimals, home)}${currency === home ? ` ${home}` : ''} ${credit ? 'credit' : 'debit'}`;
  });
  const balance = held.length ? ` It has a balance of ${held.join(' and ')}.` : '';
  return `Stop using ${code} ${name}?${balance} It is offered in no list, and stays in the reports where it has figures.`;
}

const holding: Readonly<Record<string, (value: string) => string>> = {
  held_role: (role) => (isAccountRole(role) ? `the books need it for ${accountRoles[role].account.replace(/^an account for /, '')}` : 'the books book money from a payment gateway to it'),
  held_bank: () => 'it is a bank account',
  held_gateway: (gateway) => `money from ${gateway} is booked to it`,
  held_payroll: (role) => `pay runs book to it as "${payLabels[role as PayrollRole]}"`,
  held_repeating: (supplier) => `a repeating bill of ${supplier} names it`,
  held_bill_draft: () => 'a bill not yet approved names it',
  held_invoice_draft: () => 'an invoice not yet approved names it',
  held_year_end: () => 'a typed year-end line names it',
  held_asset: () => 'an asset in the register names it',
};

const freeing: Readonly<Record<string, (value: string) => string>> = {
  held_role: (role) => (isAccountRole(role) ? ' While nothing is booked to it, you can choose another account for that under Accounts the books need.' : ''),
  held_payroll: () => ' Choose another account for that on Settings, Payroll accounts first.',
};

export function useProblem(error: ApiError): string {
  const detail = error.details[0];
  if (detail && Object.hasOwn(holding, detail.code)) return `It stays in use: ${holding[detail.code]!(detail.value ?? '')}.${freeing[detail.code]?.(detail.value ?? '') ?? ''}`;
  if (error.status === 403) return 'You are not allowed to change the chart.';
  if (error.retryable) return 'We could not tell whether it was saved. Look at the list, then try again.';
  return `It was not saved.${error.requestId && ` Reference: ${error.requestId}`}`;
}

export const accountTypes = [
  { type: 'income', label: 'Income' },
  { type: 'expense', label: 'Expense' },
  { type: 'asset', label: 'Asset' },
  { type: 'liability', label: 'Liability' },
  { type: 'equity', label: 'Equity' },
] as const;

export const importLabel = (result: Imported) => `Import ${count(changes(result), 'account')}`;


const words: Words = {
  bad_code: 'Use 1 to 20 letters, digits, dots or hyphens.',
  repeated_code: 'This code is in the file twice.',
  bad_name: 'Give a name of 1 to 100 characters.',
  bad_type: 'Use asset, liability, equity, income or expense.',
  type_changed: 'This account already has another type, and a file cannot change it.',
  bad_header: 'The file’s headings were not found. Choose it again.',
};

const badFields: Readonly<Record<string, string>> = {
  bad_code: 'Use 1 to 20 letters, digits, dots or hyphens for the code.',
  bad_name: words.bad_name!,
  bad_type: 'Choose a type.',
  no_account: 'No account has this code any more. Load the page again.',
  code_taken: 'Another account already has this code.',
  report_line: 'This report line does not fit the type. Choose another.',
};

export function starterProblem(error: ApiError): string {
  if (error.details.some(({ code }) => code === 'chart_exists')) return 'These books already have accounts, so the ready-made chart cannot be added.';
  if (error.details.some(({ code }) => code === 'no_books')) return 'The books are not set up yet.';
  return 'The ready-made chart could not be read or added. Try again.';
}

export function accountProblem(error: ApiError): string {
  const codes = error.details.map(({ code }) => code);
  if (codes.includes('type_booked')) return 'The type stays: something is already booked on this account. The name can still change.';
  if (codes.includes('type_held')) {
    const held = error.details.find(({ code }) => Object.hasOwn(holding, code));
    return `The type stays while ${held ? holding[held.code]!(held.value ?? '') : 'the account is in use'}. The name can still change.`;
  }
  const bad = codes.filter((code) => Object.hasOwn(badFields, code));
  if (bad.length) return bad.map((code) => badFields[code]).join(' ');
  if (error.status === 403) return 'You are not allowed to change the chart.';
  if (error.retryable) return 'We could not tell whether it was saved. Look at the list, then try again.';
  return `It was not saved.${error.requestId && ` Reference: ${error.requestId}`}`;
}

export const rowProblem = (detail: ErrorDetail) => describe(detail, words);

export const problem = (step: 'check' | 'import', error: ApiError) =>
  fileProblem(error, step === 'import', { done: 'imported', unsure: 'We could not tell whether the chart was imported. Look at the list, then check the file again.' });
