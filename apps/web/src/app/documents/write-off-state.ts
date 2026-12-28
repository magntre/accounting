import { signal } from '@angular/core';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { ApiError, type Api } from '../api.ts';
import { undoWriteOff, writeOffTax } from './documents-api.ts';
import type { Stopped } from './void-state.ts';
import { booksNeedSentence } from '../missing-role-texts.ts';

const words: Record<string, string> = {
  claimed: 'A return recorded as filed holds this GST, so it cannot be written off: that needs an amendment.',
  held_already: 'A tax invoice is recorded now, so there is nothing to write off. Load the page again.',
  no_tax: 'There is no GST left to claim here. Load the page again.',
  written_off: 'This GST is written off already. Load the page again.',
  write_off_exists: 'An earlier try is stored already. Load the page again to see whether it stands.',
  not_booked: 'The books have not answered for this yet: try again shortly.',
  conflicted: 'The write-off stands: the books hold another entry where its reversal would go. The person who runs the server has to look, and trying again does not help.',
};

export function notWrittenOff(error: ApiError, year: number, undoing = false): Stopped {
  const [first] = error.details;
  const done = undoing ? 'The write-off was not undone.' : 'The GST was not written off.';
  if (first && (first.code === 'period_locked' || first.code === 'book_on') && first.value) {
    return { said: `The books are closed on that day. It can be booked on ${formatDay(first.value, year)}, the first open day.`, openDay: first.value };
  }
  if (first?.code === 'no_role') return { said: booksNeedSentence(first.value) };
  if (first && Object.hasOwn(words, first.code)) return { said: words[first.code]! };
  if (error.status === 403) return { said: 'You are not allowed to write off GST.' };
  if (error.retryable) return { said: 'It may not have gone through. Press the button again: it is only booked once.' };
  return { said: `${done}${error.requestId && ` Reference: ${error.requestId}`}` };
}

export class WriteOffStore {
  readonly #api: Api;
  readonly #newId: () => string;
  #id: string;
  readonly #sending = signal(false);
  readonly #unsaid = signal(false);
  readonly #stopped = signal<Stopped | null>(null);
  readonly sending = this.#sending.asReadonly();
  readonly unsaid = this.#unsaid.asReadonly();
  readonly stopped = this.#stopped.asReadonly();
  readonly reason = signal('');

  constructor(api: Api, newId: () => string = () => crypto.randomUUID()) {
    this.#api = api;
    this.#newId = newId;
    this.#id = newId();
  }

  forget(): void {
    this.#unsaid.set(false);
    this.#stopped.set(null);
  }

  async writeOff(bill: string, due: string, year: number): Promise<'done' | 'here'> {
    const reason = this.reason().trim();
    this.#unsaid.set(!reason);
    if (!reason) return 'here';
    return this.#attempt((bookOn) => writeOffTax(this.#api, bill, { id: this.#id, due, reason }, bookOn), year, false);
  }

  undo(bill: string, writeOff: string, year: number): Promise<'done' | 'here'> {
    return this.#attempt((bookOn) => undoWriteOff(this.#api, bill, writeOff, bookOn), year, true);
  }

  async #attempt(run: (bookOn?: string) => Promise<void>, year: number, undoing: boolean): Promise<'done' | 'here'> {
    if (this.#sending()) return 'here';
    const bookOn = this.#stopped()?.openDay;
    this.#sending.set(true);
    try {
      await run(bookOn);
      return 'done';
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (error.status === 404) return 'done';
      if (error.details.some(({ code }) => code === 'write_off_exists')) this.#id = this.#newId();
      this.#stopped.set(notWrittenOff(error, year, undoing));
      return 'here';
    } finally {
      this.#sending.set(false);
    }
  }
}
