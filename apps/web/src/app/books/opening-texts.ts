import { largestAmount, type ErrorDetail } from '../../../../../libs/api/src/errors.ts';
import type { ApiError } from '../api.ts';
import { formatFigure } from '../../../../../libs/web/src/format.ts';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import type { OpeningEntry, OpeningGstMoved, OpeningGstView, OpeningLine, OpeningPlan } from './books-api.ts';
import { describe, fileProblem, type Words } from './file-texts.ts';
import { booksNeedSentence } from '../missing-role-texts.ts';

const words: Words = {
  bad_header: 'The first row must be code,debit,credit, or code,debit,credit,currency,home_value with money in another currency.',
  field_count: 'This row does not have as many fields as the first row.',
  currency: "The currency does not fit this account. Write USD or EUR for money held in one of them, and leave it empty for an account in your books' currency.",
  account: 'This account takes no opening balance.',
  account_stopped: 'That account is not in use. Press Use again for it on Settings, Chart of accounts.',
  'not-built': 'A balance below zero in another currency cannot be entered yet.',
  repeated_code: 'This code is in the file twice.',
  unknown_account: 'No account has this code.',
  bad_amount: `Enter an amount such as 1234.50, at most ${largestAmount}, without commas or a minus sign.`,
  both_sides: 'Fill in debit or credit, not both.',
  bad_date: 'The date cannot be in the future.',
  nothing_to_book: 'The file has no amount to book.',
  opening_exists: 'Opening balances are already booked with other figures. They cannot be changed; a correction is a new entry.',
  opening_added: 'Balances added after the first opening entry are still booked. Ask the person who runs the server to reverse them, then book the opening balances again.',
  reversal_pending: 'An earlier opening entry is still being reversed. Ask the person who runs the server to finish that first.',
  bank_first_date: 'A bank account starts on another day, so the date must be the day before its first day.',
  pay_run_date: 'A pay run is already booked on or before this date, so the date must be earlier than its pay day.',
  journal_before_opening: 'A journal is dated on or before this date, so the date must be earlier than it.',
  history_covers: 'An earlier year is imported beyond this date, so the date cannot be before the end of that year.',
  difference: 'The balancing amount has changed since you checked. Check the file again.',
};

const homeValue: Words = {
  bad_amount: "A row with a foreign amount needs its worth here, in your books' currency and above zero. Leave this empty on a row without one.",
};

const currencyNames: Words = { USD: 'US dollar', EUR: 'euro' };

const bankFirst = (currency = '') => {
  const name = currencyNames[currency] ?? currency;
  return `Add the ${name} bank account first, in Bank, Bank accounts. If this account does not hold ${name}s, leave the currency empty.`;
};

export function rowProblem(detail: ErrorDetail): string {
  if (detail.code === 'no_role') return booksNeedSentence(detail.value);
  if (detail.code === 'foreign_bank_first') return describe(detail, { ...words, foreign_bank_first: bankFirst(detail.value) });
  return describe(detail, detail.column === 'home_value' ? { ...words, ...homeValue } : words);
}

export const problem = (step: 'check' | 'book', error: ApiError) =>
  fileProblem(error, step === 'book', { done: 'booked', unsure: 'We could not tell whether the balances were booked. Reload the page to see what the books hold.' });

export function difference({ difference: { amount } }: OpeningPlan, decimals: number): string {
  if (amount === '0') return 'Debits and credits agree.';
  const short = amount.startsWith('-');
  return `Difference to Opening balances: ${formatFigure(short ? amount.slice(1) : amount, decimals)} ${short ? 'debit' : 'credit'}.`;
}

const states: Readonly<Record<OpeningEntry['state'], string>> = {
  pending: 'Not yet sent',
  booked: 'Booked',
  refused: 'Refused by the books',
  conflicted: 'Differs from the books',
};

export const stateWords = (entry: OpeningEntry) => (entry.reversed ? 'Reversed' : states[entry.state]);

export const neverSent = 'This installation delivers bookings for another business only, so what is booked here is saved and never sent to the ledger.';

export function entryWords(entry: OpeningEntry, sends: boolean): string {
  if (entry.state !== 'pending' || entry.reversed) return '';
  return sends ? 'It is sent by itself, which may take up to ten minutes.' : neverSent;
}

export const mayEnter = (entry: OpeningEntry | null) => !entry || entry.reversed || entry.state === 'refused';

const currenciesOf = (lines: readonly OpeningLine[]) => [...new Set(lines.map(({ amount }) => amount.currency))];

export function lineCount(lines: readonly OpeningLine[]): string {
  if (!lines.length) return 'No accounts';
  const accounts = new Set(lines.map(({ code }) => code)).size;
  return `${accounts} ${accounts === 1 ? 'account' : 'accounts'}, amounts in ${currenciesOf(lines).join(' and ')}`;
}

export function lineFigures(lines: readonly OpeningLine[], decimals: number) {
  const mixed = currenciesOf(lines).length > 1;
  const written = ({ amount, currency }: OpeningLine['amount']) =>
    mixed ? `${formatFigure(amount, decimals)} ${currency}` : formatFigure(amount, decimals);
  return lines.map(({ code, side, amount, home }) => {
    const figure = home ? `${written(amount)} (${written(home)})` : written(amount);
    return { code, debit: side === 'debit' ? figure : '', credit: side === 'credit' ? figure : '' };
  });
}

type GstMove = Extract<OpeningGstView, { date: string }>;

export function gstMove({ date, carried, held, difference, tax, unpaid, opening }: GstMove, names: ReadonlyMap<string, string>, decimals: number) {
  const figure = (amount: string) => formatFigure(amount.replace('-', ''), decimals);
  const owed = (amount: string) => (amount === '0' ? figure(amount) : `${figure(amount)} to ${amount.startsWith('-') ? 'claim' : 'pay'}`);
  const side = (balance: bigint) => (balance === 0n ? figure('0') : `${figure(String(balance))} ${balance < 0n ? 'debit' : 'credit'}`);
  const account = (code: string) => `${code} ${names.get(code) ?? ''}`.trim();
  const moved = BigInt(difference.amount);
  const [gst, waiting, balancing] = [BigInt(tax.balance.amount), BigInt(held.amount), BigInt(opening.balance.amount)];
  const row = (code: string, now: bigint, yes: bigint, no: bigint) => ({ account: account(code), now: side(now), yes: side(yes), no: side(no) });
  return {
    found: `The unpaid invoices and bills carry GST of ${owed(carried.amount)}. The opening balances hold ${owed(held.amount)} on ${account(unpaid)}. Until this is settled, those with GST cannot be paid or credited.`,
    question: `Is the GST on these unpaid invoices and bills already in the opening balance of ${account(tax.code)}?`,
    none: tax.opened ? '' : `${account(tax.code)} has no opening balance, so probably not.`,
    move: `Either answer books ${figure(difference.amount)} as at the end of ${formatDay(date, 0)}. This is what the opening balances then hold.`,
    rows: [
      row(tax.code, gst, gst - moved, gst),
      row(unpaid, waiting, waiting + moved, waiting + moved),
      row(opening.code, balancing, balancing, balancing - moved),
    ],
    button: `Move ${figure(difference.amount)}`,
  };
}

export function gstMoved({ date, from, to, amount }: OpeningGstMoved, names: ReadonlyMap<string, string>, decimals: number): string {
  const account = (code: string) => `${code} ${names.get(code) ?? ''}`.trim();
  return `${formatFigure(amount.amount, decimals)} was moved from ${account(from)} to ${account(to)}, as at the end of ${formatDay(date, 0)}. If that was the wrong answer, take it back and answer again. Nothing booked is removed: a second entry cancels the first.`;
}

export function gstShut({ date, closed }: { date: string; closed?: string }): string {
  if (!closed) return '';
  return `The books are closed through ${formatDay(closed, 0)}, and this is booked as at the end of ${formatDay(date, 0)}. Open them again to before that day in Settings, Close the books, move it, then close them again.`;
}

export function gstProblem({ status, retryable, details }: ApiError): string {
  if (details.some(({ code }) => code === 'difference')) return 'The amounts have changed since they were shown. Look at them again.';
  if (details.some(({ code }) => code === 'settled')) return 'This is settled already.';
  const closed = details.find(({ code }) => code === 'closed_books');
  if (closed) return `The books are closed through ${formatDay(closed.value!, 0)}, so nothing was booked. Open them again in Settings, Close the books.`;
  const locked = details.find(({ code }) => code === 'period_locked');
  if (locked) return `The books are locked through ${formatDay(locked.value!, 0)}, so nothing was booked.`;
  if (status === 403) return 'You are not allowed to do this. Ask an owner of the books.';
  return retryable ? 'We could not tell whether it was booked. Reload the page to see what the books hold.' : 'Nothing was booked.';
}
