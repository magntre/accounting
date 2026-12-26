import { largestAmount } from '../../../../../libs/api/src/errors.ts';
import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import type { ApiError } from '../api.ts';
import type { Journal, Moved } from './journals-api.ts';

export function total({ lines }: Journal, decimals: number): string {
  const debits = lines.reduce((sum, { side, amount }) => (side === 'debit' ? sum + BigInt(amount.amount) : sum), 0n);
  return formatFigure(String(debits), decimals);
}

const ledgerSays: Record<string, string> = {
  PERIOD_LOCKED: 'the period is locked',
  ALREADY_REVERSED: 'it was already undone',
};

export function refusalWords(refusal: string): string {
  const [code = '', ...rest] = refusal.split(' ');
  const through = /\bthrough (\d{4}-\d{2}-\d{2})\b/.exec(rest.join(' '))?.[1];
  const words = Object.hasOwn(ledgerSays, code) ? ledgerSays[code]! : `the ledger did not take it (${code})`;
  return through ? `${words}, up to ${formatDay(through, 0)}` : words;
}

export function undoRefused(refusal: string): string {
  const why = refusal ? ` (${refusalWords(refusal)})` : '';
  return `The books did not take the reversal${why}, so the journal is still in the books.`;
}

export function stateWords({ state, undo, refusal }: Journal): { words: string; wrong: boolean } {
  if (undo === 'booked') return { words: 'Undone', wrong: false };
  if (undo === 'pending') return { words: 'Being undone', wrong: false };
  if (undo === 'conflicted') return { words: 'Undoing it needs an administrator', wrong: true };
  if (state === 'booked') return { words: 'In the books', wrong: false };
  if (state === 'pending') return { words: 'On its way to the ledger', wrong: false };
  if (state === 'conflicted') return { words: 'Needs an administrator', wrong: true };
  return { words: refusal ? `Refused: ${refusalWords(refusal)}` : 'Refused', wrong: true };
}

export function movedWords({ bookedOn, years, gst }: Moved, dated?: string): string[] {
  const day = (date: string) => formatDay(date, 0);
  const first = `${day(bookedOn)}, the first day that is open. Reports up to the day before stay as they are.`;
  const words = [dated ? `Dated ${day(dated)}. The books are locked for that day, so it is booked on ${first}` : `The books are locked for the day it was booked, so the undo is booked on ${first}`];
  if (years) words.push(`It counts in the year to ${day(years.counts)}, not in the year to ${day(years.not)}.`);
  if (gst?.filed) words.push(`GST: the return for the period ending ${day(gst.periodEnd)} is recorded as filed. This is counted in a later return or needs an amendment, and the GST return page shows which.`);
  else if (gst) words.push(`GST: it counts in the return for the period ending ${day(gst.periodEnd)}.`);
  return words;
}

export const chooseDate = 'Choose a date.';
export const readAgain = 'The accounts and GST codes were read again for this date. Look them over, then press the button again.';

const faults: Record<string, string> = {
  bad_date: 'the date cannot be in the future',
  before_opening: 'the date must be after the opening balances',
  period_locked: 'the books are locked for this date',
  book_on: 'what is locked has changed since you checked. Check it again',
  unknown_account: 'no account has this code',
  account: 'this account takes no journal',
  bad_amount: `enter an amount above zero, at most ${largestAmount}, with no more decimals than the currency has`,
  'not-registered': 'no GST code applies on this date',
  no_tax_account: 'no account is set for GST. An administrator sets it',
  'unknown-tax-code': 'choose a GST code',
  'tax-reason': 'choose the reason that goes with this GST code',
  'not-built': 'this cannot be worked out here yet',
  supply_info: 'say whether the tax invoice is held, for a purchase with GST',
  unbalanced: 'the debits and the credits are not equal',
  bad_journal: 'write a reason of up to 200 characters and at least two lines',
  journal_exists: 'this journal was already written with other lines. Open Journals to see it',
  no_books: 'the books are not set up yet. An administrator runs setup first',
  not_booked: 'only a journal that is in the books can be undone',
};

const sentence = (words: string) => `${words[0]!.toUpperCase()}${words.slice(1)}.`;

export function problems(error: ApiError, sending: 'read' | 'write' | 'undo'): string[] {
  if (error.details.length) {
    return error.details.map(({ code, row }) => {
      const words = Object.hasOwn(faults, code) ? faults[code]! : `the books do not take this (${code})`;
      return row === undefined ? sentence(words) : `Line ${row}: ${words}.`;
    });
  }
  if (error.status === 403) return ['You are not allowed to do this.'];
  if (error.status === 429) return ['Too many tries. Wait a minute.'];
  if (sending === 'write' && error.retryable) return [`It is not known whether the journal was written. Stay on this page and press the same button again: it is never written twice.${error.requestId ? ` Reference: ${error.requestId}` : ''}`];
  if (sending === 'undo' && error.retryable) return ['It is not known whether the journal was undone. Load the page again to see.'];
  if (error.status === 0) return ['The app is not answering. Check your connection.'];
  return [`That did not work. Try again.${error.requestId ? ` Reference: ${error.requestId}` : ''}`];
}
