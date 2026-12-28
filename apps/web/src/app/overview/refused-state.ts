import { signal } from '@angular/core';
import { ApiError } from '../../../../../libs/web/src/api.ts';
import type { Api } from '../api.ts';
import { bookAgain, markDealt, type RefusedBooking } from './figures-api.ts';

export type RefusedLine = { posting: string; moved?: string; problem?: string };

type State = { busy: boolean; notice: string; line: RefusedLine | null };

const unknown = 'It is not known whether that was done. Press the same button again: it is never booked twice.';

const words: Record<string, string> = {
  owes_less: 'The invoice no longer owes as much as this payment: something else has been put against it since. If that is how this payment was entered, mark this line as dealt with.',
  UNKNOWN_GATEWAY: 'The gateway of this payment has no account here. Give it one in Settings, Payment gateways, then try again.',
  NO_RATE: 'There is no exchange rate for the day of this payment. Ask your operator to load it, then try again.',
};

function problem(error: unknown): string {
  if (!(error instanceof ApiError) || error.retryable) return unknown;
  if (error.status === 403) return 'You are not allowed to do this now. If journals are locked, unlock them first.';
  if (!error.details.length) return 'That did not work. Load the page again.';
  const [{ code, value }] = error.details;
  const said = words[code === 'not_bookable' ? value! : code!];
  if (said) return said;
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

  again({ posting, step }: RefusedBooking, bookOn?: string): Promise<boolean> {
    return this.#send(posting, () => bookAgain(this.#api, step!, posting, bookOn), 'Booked again. It is in the books once the ledger has taken it.');
  }

  dealt({ posting }: RefusedBooking, note: string): Promise<boolean> {
    if (!note.trim()) {
      this.#state.update((now) => ({ ...now, line: { posting, problem: 'Write a note that says where it is entered.' } }));
      return Promise.resolve(false);
    }
    return this.#send(posting, () => markDealt(this.#api, posting, note.trim()), 'Marked as dealt with. Nothing was booked.');
  }

  async #send(posting: string, send: () => Promise<void>, done: string): Promise<boolean> {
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
      this.#state.set({ busy: false, notice: '', line: { posting, ...(moved ? { moved } : { problem: problem(error) }) } });
      return false;
    }
    this.#state.set({ busy: false, notice: done, line: null });
    this.#changed();
    return true;
  }
}
