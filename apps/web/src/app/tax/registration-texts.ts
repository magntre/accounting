import { formatDay } from '../../../../../libs/web/src/format.ts';
import type { ApiError } from '../api.ts';
import type { Asked, TaxRegistrationState } from './registration-api.ts';

const month = new Intl.DateTimeFormat('en-NZ', { month: 'long', timeZone: 'UTC' });

export const monthNames = Array.from({ length: 12 }, (_, at) => month.format(Date.UTC(2000, at, 1)));

export const frequencies: readonly { readonly months: string; readonly label: string }[] = [
  { months: '1', label: 'Every month' },
  { months: '2', label: 'Every two months' },
  { months: '6', label: 'Every six months' },
];

export function periodWords(filingMonths: string | number, cycleEndMonth: string | number): string {
  const often = frequencies.find(({ months }) => months === String(filingMonths))?.label.toLowerCase() ?? `every ${filingMonths} months`;
  return String(filingMonths) === '1' ? often : `${often}, with a period ending in ${monthNames[Number(cycleEndMonth) - 1]}`;
}

export function historyWords({ from, filingMonths, cycleEndMonth, basis }: TaxRegistrationState['history'][number]): string {
  return `From ${formatDay(from, 0)}: ${basis} basis, returns ${periodWords(filingMonths, cycleEndMonth)}.`;
}

export function askedOf(fields: { get(name: string): unknown }): Asked | string {
  const [from, filingMonths, cycleEndMonth] = ['from', 'filingMonths', 'cycleEndMonth'].map((name) => String(fields.get(name) ?? ''));
  if (!from) return 'Give the date the registration starts.';
  if (!/^(19|[2-9]\d)\d\d-/.test(from)) return 'Give a year from 1900, in four digits.';
  if (!filingMonths) return 'Choose how often you file.';
  if (filingMonths !== '1' && !cycleEndMonth) return 'Choose a month a period ends in.';
  return { from, filingMonths, cycleEndMonth: filingMonths === '1' ? '1' : cycleEndMonth };
}

export function unpaidWords(account: TaxRegistrationState['unpaidAccount']): string {
  return account
    ? `GST on unpaid invoices and bills waits on ${account.code} ${account.name}.`
    : 'GST on unpaid invoices and bills needs an account of its own. None is chosen, so GSTUNPAID is added to the chart. To use one of yours, choose it first on Chart of accounts, under Accounts the books need.';
}

const refusals: Record<string, string> = {
  date: 'This is not a date. Choose it again.',
  no_balance_date: 'The books have no balance date yet. The person who runs the server records it.',
  tax_from: 'A new setting starts after the one already recorded.',
  tax_booked: 'GST is already booked up to that date or later, so a registration cannot start there.',
  'not-built': 'These periods cannot be set up yet: they have to end on your balance date.',
  registered: 'The business is registered for GST already.',
  tax_used: 'GST is booked or a return is recorded now, so the registration stays.',
  not_registered: 'The registration has already been taken back.',
  no_books: 'The books are not set up yet.',
};

export function registrationProblem(error: ApiError): string {
  const known = error.details.find(({ code }) => Object.hasOwn(refusals, code));
  if (known) return refusals[known.code]!;
  if (error.status === 403) return 'You are not allowed to change this.';
  if (error.status === 401) return 'Sign in again, then try once more.';
  if (error.status === 0 || error.status >= 500) return 'No clear answer, so it may or may not be saved. Load the page again to see.';
  return 'Nothing was saved.';
}
