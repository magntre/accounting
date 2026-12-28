import { signal } from '@angular/core';
import { ApiError } from '../../../../../libs/web/src/api.ts';
import type { Api } from '../api.ts';
import { booksNeedSentence } from '../missing-role-texts.ts';
import { bookAgain, markDealt, type RefusedBooking } from './figures-api.ts';

export type RefusedLine = { posting: string; moved?: string; problem?: string; rate?: true };

export const firstJournal = (bookings: readonly RefusedBooking[]): string | undefined => bookings.find(({ step }) => step === 'journal')?.posting;

type State = { busy: boolean; notice: string; line: RefusedLine | null };

const unknown = 'It is not known whether that was done. Press the same button again: it is never booked twice.';

const words: Record<string, string> = {
  owes_less: 'The invoice no longer owes as much as this payment: something else has been put against it since. If that is how this payment was entered, mark this line as dealt with.',
  UNKNOWN_GATEWAY: 'The gateway of this payment has no account here. Give it one in Settings, Payment gateways, then try again.',
  NO_RATE: 'There is no exchange rate for the day of this payment. Add it in Settings, Exchange rates, then try again.',
  still_owed: 'The invoice still owes this payment, so it cannot be marked as dealt with. Try to book it.',
};

function problem(error: unknown, payment: boolean): string {
  if (!(error instanceof ApiError) || error.retryable) return unknown;
  if (error.status === 403) return 'You are not allowed to do this now. If journals are locked, unlock them first.';
  if (!error.details.length) return 'That did not work. Load the page again.';
  const [{ code, value }] = error.details;
  if (code === 'no_role') return booksNeedSentence(value);
  const why = code === 'not_bookable' ? value! : code!;
  const said = words[why];
  if (said) return said;
  if (payment) return `The books do not take this payment as it stands. Tell the person who runs the server this code: ${why}`;
  return 'The books do not take it as it stands. If you have entered it yourself, mark this line as dealt with; if not, enter it by hand first.';
}

export class RefusedStore {
  readonly #api: Api;
  readonly #changed: () => void;
  readonly #state = signal<State>({ busy: false, notice: '', line: null });
  readonly state = this.#state.asReadonly();

  constructor(api: Api, changed: () => void) {
    this.#api = api;
    this.#changed = changed;
  }

  again({ posting, step }: Pick<RefusedBooking, 'posting' | 'step'>, bookOn?: string): Promise<boolean> {
    const done = 'Booked again. It is in the books once the ledger has taken it.';
    return this.#send(posting, step === 'payment', () => bookAgain(this.#api, step!, posting, bookOn), done);
  }

  dealt({ posting, step }: RefusedBooking, note: string): Promise<boolean> {
    if (!note.trim()) {
      this.#state.update((now) => ({ ...now, line: { posting, problem: 'Write a note that says where it is entered.' } }));
      return Promise.resolve(false);
    }
    return this.#send(posting, step === 'payment', () => markDealt(this.#api, posting, note.trim()), 'Marked as dealt with. Nothing was booked.');
  }

  async #send(posting: string, payment: boolean, send: () => Promise<void>, done: string): Promise<boolean> {
    if (this.#state().busy) return false;
    this.#state.set({ busy: true, notice: '', line: null });
    try {
      await send();
    } catch (error) {
      const details = error instanceof ApiError ? error.details : [];
      const moved = details.find(({ code }) => code === 'period_locked' || code === 'book_on')?.value;
      if (details.some(({ code }) => code === 'dealt_already')) {
        this.#state.set({ busy: false, notice: 'That line was already dealt with. The list has been read again.', line: null });
        this.#changed();
        return false;
      }
      const rate = details.some(({ value }) => value === 'NO_RATE');
      this.#state.set({ busy: false, notice: '', line: { posting, ...(moved ? { moved } : { problem: problem(error, payment), ...(rate && { rate }) }) } });
      if (details.some(({ code }) => code === 'owes_less' || code === 'still_owed')) this.#changed();
      return false;
    }
    this.#state.set({ busy: false, notice: done, line: null });
    this.#changed();
    return true;
  }
}
