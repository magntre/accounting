import { largestAmount } from '../../../../../libs/api/src/errors.ts';
import { closedFor, refusalReason } from '../../../../../libs/api/src/refusals.ts';
import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import type { ApiError } from '../api.ts';
import type { Journal } from './journals-api.ts';
import { booksNeed } from '../missing-role-texts.ts';

export function total({ lines }: Journal, decimals: number): string {
  const debits = lines.reduce((sum, { side, amount }) => (side === 'debit' ? sum + BigInt(amount.amount) : sum), 0n);
  return formatFigure(String(debits), decimals);
}

export const refusalWords = (refusal: string) => refusalReason(refusal, (date) => formatDay(date, 0));

export const writeAgain = (refusal: string | null) => (closedFor(refusal) ? 'Write it again with another date' : 'Write it again');

export function undoRefused(refusal: string): string {
  const why = refusal ? ` (${refusalWords(refusal)})` : '';
  return `The books did not take the reversal${why}, so the journal is still in the books.`;
}

export function stateWords({ state, undo, refusal }: Journal): { words: string; wrong: boolean } {
  if (undo === 'booked') return { words: 'Undone', wrong: false };
  if (undo === 'pending') return { words: 'Being undone', wrong: false };
  if (undo === 'conflicted') return { words: 'Not undone: tell the person who runs the server', wrong: true };
  if (state === 'booked') return { words: 'In the books', wrong: false };
  if (state === 'pending') return { words: 'On its way to the ledger', wrong: false };
  if (state === 'conflicted') return { words: 'Not booked: tell the person who runs the server', wrong: true };
  return { words: refusal ? `Refused: ${refusalWords(refusal)}` : 'Refused', wrong: true };
}

export const chooseDate = 'Choose a date.';
export const giveReason = 'Write the reason for this journal.';
export const writeAmounts = 'Write what is debited and what is credited first.';
export const readAgain = 'The accounts and GST codes were read again for this date. Look them over, then press the button again.';

const faults: Record<string, string> = {
  bad_date: 'the date cannot be in the future',
  before_opening: 'the date must be after the opening balances',
  period_locked: 'the books are closed for this date',
  book_on: 'what is closed has changed since you checked. Check it again',
  unknown_account: 'no account has this code',
  account: 'this account takes no journal',
  account_stopped: 'the account is not in use: press Use again for it on Settings, Chart of accounts',
  bad_amount: `enter an amount above zero, at most ${largestAmount}, with no more decimals than the currency has`,
  'not-registered': 'no GST code applies on this date',
  'unknown-tax-code': 'choose a GST code',
  tax_code: 'GST to give back is typed in Credit',
  'tax-reason': 'choose the reason that goes with this GST code',
  'not-built': 'this cannot be worked out here yet',
  supply_info: 'for a purchase with GST, say whether the tax invoice is held, or on a credit whether you claimed its GST',
  unbalanced: 'the debits and the credits are not equal',
  bad_journal: 'write a reason of up to 200 characters and at least two lines',
  journal_exists: 'this journal was already written with other lines. Open Journals to see it',
  dealt_already: 'the refused journal has already been booked again or marked as dealt with. Look under Journals before writing it',
  no_books: 'the books are not set up yet. The person who runs the server runs setup first',
  not_booked: 'only a journal that is in the books can be undone',
  conflicted: 'nothing was undone: the books hold another entry where the reversal would go. The person who runs the server has to look, and trying again does not help',
};

const sentence = (words: string) => `${words[0]!.toUpperCase()}${words.slice(1)}.`;

export function problems(error: ApiError, sending: 'read' | 'write' | 'undo'): string[] {
  if (error.details.length) {
    return error.details.map(({ code, row, value }) => {
      const known = Object.hasOwn(faults, code) ? faults[code]! : `the books do not take this (${code})`;
      const words = code === 'no_tax_account' ? booksNeed(value) : known;
      return row === undefined ? sentence(words) : `Line ${row}: ${words}.`;
    });
  }
  if (error.status === 403) return ['You are not allowed to do this. Ask an owner of the books.'];
  if (error.status === 429) return ['Too many tries. Wait a minute.'];
  if (sending === 'write' && error.retryable) return [`It is not known whether the journal was written. Stay on this page and press the same button again: it is never written twice.${error.requestId ? ` Reference: ${error.requestId}` : ''}`];
  if (sending === 'undo' && error.retryable) return ['It is not known whether the journal was undone. Load the page again to see.'];
  if (error.status === 0) return ['The app is not answering. Check your connection.'];
  return [`That did not work. Try again.${error.requestId ? ` Reference: ${error.requestId}` : ''}`];
}
