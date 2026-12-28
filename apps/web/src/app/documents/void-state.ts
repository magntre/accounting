import { signal } from '@angular/core';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { ApiError, type Api } from '../api.ts';
import { voidBill } from './documents-api.ts';

export type Stopped = { readonly said: string; readonly openDay?: string };

const words: Record<string, string> = {
  bill_paid: 'A payment is recorded on this bill: press Take back beside it first.',
  bill_credited: 'A credit note is recorded on this bill: undo the credit note first.',
  not_booked: 'The books have not answered for this bill yet: try again shortly.',
  conflicted: 'The books hold another entry for this bill: an operator has to settle it first.',
  open_item: 'This bill was loaded with your opening balances, so it cannot be voided here. Ask the person who runs the server to remove it.',
};

export function notVoided(error: ApiError, year: number): Stopped {
  const [first] = error.details;
  if (first && (first.code === 'period_locked' || first.code === 'book_on') && first.value) {
    return { said: `The books are closed on the bill's date. The reversal can be booked on ${formatDay(first.value, year)}, the first open day.`, openDay: first.value };
  }
  if (first && Object.hasOwn(words, first.code)) return { said: words[first.code]! };
  if (error.status === 403) return { said: 'You are not allowed to void bills.' };
  if (error.retryable) return { said: 'It may not have been voided. Press the button again: a bill is only voided once.' };
  return { said: `The bill was not voided.${error.requestId && ` Reference: ${error.requestId}`}` };
}

export const voidLabel = (kept: string, openDay = '') => (openDay ? `Void it, booked on ${openDay}` : kept ? 'Book the reversal' : 'Void this bill');

export class VoidStore {
  readonly #api: Api;
  readonly #sending = signal(false);
  readonly #unsaid = signal(false);
  readonly #stopped = signal<Stopped | null>(null);
  readonly sending = this.#sending.asReadonly();
  readonly unsaid = this.#unsaid.asReadonly();
  readonly stopped = this.#stopped.asReadonly();
  readonly reason = signal('');

  constructor(api: Api) {
    this.#api = api;
  }

  forget(): void {
    this.#unsaid.set(false);
    this.#stopped.set(null);
  }

  async send(id: string, year: number, kept = ''): Promise<'done' | 'here'> {
    if (this.#sending()) return 'here';
    const reason = kept || this.reason().trim();
    this.#unsaid.set(!reason);
    if (!reason) return 'here';
    const bookOn = this.#stopped()?.openDay;
    this.#sending.set(true);
    try {
      await voidBill(this.#api, id, { reason, ...(bookOn && { bookOn }) });
      return 'done';
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (error.status === 404) return 'done';
      this.#stopped.set(notVoided(error, year));
      return 'here';
    } finally {
      this.#sending.set(false);
    }
  }
}
