import { dateFormats } from '../../../../../libs/api/src/bank-text.ts';
import { unanswered, type ApiError } from '../api.ts';
import type { Account } from '../books/books-api.ts';
import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import { today } from '../reports/report-texts.ts';
import type { BankAccountView, BankBalance, BankMapping, NewBankAccountRequest } from './accounts-api.ts';

export interface Fields {
  get(name: string): unknown;
}

const field = (fields: Fields, name: string) => String(fields.get(name) ?? '').trim();

export function mappingOf(fields: Fields): BankMapping | string {
  const skip = Number(field(fields, 'skip') || '0');
  const asInFile = Boolean(field(fields, 'picked'));
  const heading = (value: unknown) => (asInFile ? String(value ?? '') : String(value ?? '').trim());
  const column = heading(fields.get('date'));
  const two = field(fields, 'amounts') === 'two';
  const amount = two ? { in: heading(fields.get('moneyIn')), out: heading(fields.get('moneyOut')) } : heading(fields.get('amount'));
  const description = String(fields.get('description') ?? '').split(/\r?\n/).map(heading).filter(Boolean);
  if (!Number.isInteger(skip) || skip < 0 || skip > 100) return 'The rows above the headings are a number from 0 to 100.';
  if (typeof amount === 'string' ? !column || !amount : !column || !amount.in || !amount.out) {
    return two ? 'Give the headings of the date, money in and money out columns.' : 'Give the heading of the date column and of the amount column.';
  }
  if (typeof amount !== 'string' && amount.in === amount.out) return 'Money in and money out are two different columns.';
  if (!description.length || description.length > 10) return 'Give 1 to 10 headings for the details, one on each line.';
  const format = dateFormats.find((known) => known === field(fields, 'format')) ?? 'DD/MM/YYYY';
  return { skip, date: { column, format }, amount, description };
}

export function accountOf(fields: Fields): NewBankAccountRequest | string {
  const code = field(fields, 'code');
  const label = field(fields, 'label');
  if (!code) return 'Choose the account in the chart.';
  if (!label) return 'Give the account a name.';
  const mapping = mappingOf(fields);
  if (typeof mapping === 'string') return mapping;
  const firstDate = field(fields, 'firstDate');
  const currency = field(fields, 'currency');
  const kind = field(fields, 'kind');
  return { code, label, mapping, ...(currency && { currency }), ...(firstDate && { firstDate }), ...((kind === 'call' || kind === 'term') && { kind }) };
}

export const freeAccounts = (chart: readonly Account[], held: readonly BankAccountView[]) =>
  chart.filter((account) => (account.type === 'asset' || account.type === 'liability') && !account.reserved && !account.stopped && !held.some((each) => each.code === account.code));

const refusals: Readonly<Record<string, string>> = {
  unknown_account: 'The chart has no account with this code.',
  account_stopped: 'That account is not in use. Press Use again for it on Settings, Chart of accounts.',
  account_type: 'A bank account is an asset account, or a liability account for a card. An account the books use for something else cannot be one.',
  account_taken: 'This account in the chart is a bank account already.',
  label: 'The name is 1 to 100 characters.',
  first_date: 'This first day does not work for these books. Leave it empty to take it from the opening balances or your other bank accounts. With neither, give the first day of its lines; reversed opening balances do not count.',
  bad_date: 'The first day is not a date.',
  bad_mapping: 'The headings were not accepted. Each is at most 100 characters.',
};

export const giveFirstDay = 'Give the first day of its lines: these books have no opening balances yet to take it from.';

export function saveProblem(error: ApiError, doing: 'added' | 'saved', undated = false): string {
  if (error.status === 403) return `You do not have permission to do this. Nothing was ${doing}.`;
  if (error.status === 404) return 'That account is no longer there. Reload the page.';
  const words = undated ? { ...refusals, first_date: giveFirstDay } : refusals;
  const said = error.details.map(({ code }) => (Object.hasOwn(words, code) ? words[code] : 'This could not be accepted.'));
  if (said.length) return `Nothing was ${doing}. ${said.join(' ')}`;
  if (unanswered(error)) return `We could not tell whether it was ${doing}. Look at the list before doing it again.`;
  return `Nothing was ${doing}. Try again.`;
}

export function accountRows(accounts: readonly BankAccountView[], held: readonly BankBalance[], timeZone: string, year: number) {
  const day = (time: string) => formatDay(today(timeZone, new Date(time)), year);
  return accounts.map((account) => {
    const balance = held.find((each) => each.id === account.id);
    const amount = (money: { amount: string; currency: string }) => `${formatFigure(money.amount, account.decimals)} ${money.currency}`;
    const asAt = balance?.bank ? `on ${day(balance.bank.at)}` : balance?.pulledAt ? `bank feed read ${day(balance.pulledAt)}` : '';
    return {
      id: account.id,
      label: account.label,
      about: [`Account ${account.code}`, account.kind === 'call' ? 'on call' : account.kind === 'term' ? 'term deposit' : '', `lines from ${formatDay(account.firstDate, year)}`].filter(Boolean).join(', '),
      books: balance?.books ? amount(balance.books) : 'Not read',
      bank: balance?.bank ? amount(balance.bank.amount) : balance ? (balance.pulledAt ? 'The feed gives none' : 'Only a bank feed gives it') : 'Not read',
      asAt,
      atBank: balance?.bank ? `At the bank ${amount(balance.bank.amount)} ${asAt}` : '',
    };
  });
}
