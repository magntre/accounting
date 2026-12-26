import { formatDay, formatFigure } from '../../../../../libs/web/src/format.ts';
import type { ApiError } from '../api.ts';
import type { Journal } from './journals-api.ts';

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

export function stateWords({ state, undo, refusal }: Journal): { words: string; wrong: boolean } {
  if (undo === 'booked') return { words: 'Undone', wrong: false };
  if (undo === 'pending') return { words: 'Being undone', wrong: false };
  if (undo === 'conflicted') return { words: 'Undoing it needs an administrator', wrong: true };
  if (state === 'booked') return { words: 'In the books', wrong: false };
  if (state === 'pending') return { words: 'On its way to the ledger', wrong: false };
  if (state === 'conflicted') return { words: 'Needs an administrator', wrong: true };
  return { words: refusal ? `Refused: ${refusalWords(refusal)}` : 'Refused', wrong: true };
}

const faults: Record<string, string> = {
  no_books: 'the books are not set up yet. An administrator runs setup first',
  not_booked: 'only a journal that is in the books can be undone',
};

const sentence = (words: string) => `${words[0]!.toUpperCase()}${words.slice(1)}.`;

export function problems(error: ApiError, sending: 'read' | 'undo'): string[] {
  if (error.details.length) {
    return error.details.map(({ code }) => sentence(Object.hasOwn(faults, code) ? faults[code]! : `the books do not take this (${code})`));
  }
  if (error.status === 403) return ['You are not allowed to do this.'];
  if (error.status === 429) return ['Too many tries. Wait a minute.'];
  if (sending === 'undo' && error.retryable) return ['It is not known whether the journal was undone. Load the page again to see.'];
  if (error.status === 0) return ['The app is not answering. Check your connection.'];
  return [`That did not work. Try again.${error.requestId ? ` Reference: ${error.requestId}` : ''}`];
}
