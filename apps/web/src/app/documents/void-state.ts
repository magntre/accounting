import { signal } from '@angular/core';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { ApiError, type Api } from '../api.ts';
import { voidDocument, type Kind } from './documents-api.ts';

export type Stopped = { readonly said: string; readonly openDay?: string };

const nouns: Record<Kind, 'invoice' | 'bill'> = { sales: 'invoice', purchases: 'bill' };

const refusals = (noun: string): Record<string, string> => ({
  [`${noun}_paid`]: `A payment is recorded on this ${noun}: press Take back beside it first.`,
  [`${noun}_credited`]: `A credit note is recorded on this ${noun}: undo the credit note first.`,
  not_booked: `The books have not answered for this ${noun} yet: try again shortly.`,
  conflicted: `The books hold another entry for this ${noun}: an operator has to settle it first.`,
  open_item: noun === 'bill'
    ? 'This bill was loaded with your opening balances, so it cannot be voided here. Remove it on Settings, Unpaid invoices and bills.'
    : 'This invoice was not raised here, so it cannot be voided here. If you loaded it with your opening balances, remove it on Settings, Unpaid invoices and bills.',
});

export function notVoided(error: ApiError, year: number, kind: Kind): Stopped {
  const noun = nouns[kind];
  const words = refusals(noun);
  const [first] = error.details;
  if (first && (first.code === 'period_locked' || first.code === 'book_on') && first.value) {
    return { said: `The books are closed on the ${noun}'s date. The reversal can be booked on ${formatDay(first.value, year)}, the first open day.`, openDay: first.value };
  }
  if (first && Object.hasOwn(words, first.code)) return { said: words[first.code]! };
  if (error.status === 403) return { said: `You are not allowed to void ${noun}s.` };
  if (error.retryable) return { said: `It may not have been voided. Press the button again: ${noun === 'bill' ? 'a bill' : 'an invoice'} is only voided once.` };
  return { said: `The ${noun} was not voided.${error.requestId && ` Reference: ${error.requestId}`}` };
}

export const voidLabel = (kind: Kind, kept: string, openDay = '') =>
  openDay ? `Void it, booked on ${openDay}` : kept ? 'Book the reversal' : `Void this ${nouns[kind]}`;

export function voidMeans(kind: Kind, state: 'kept' | 'unbooked' | 'booked', total: string, day: string, bookedOn = ''): string {
  const noun = nouns[kind];
  const owed = kind === 'sales' ? 'what you are owed' : 'what you owe';
  if (state === 'kept') return `This ${noun} is void, but its reversal is not in the books.`;
  if (state === 'unbooked') return `The ledger did not take this ${noun}, so there is nothing to reverse. Voiding takes it off ${owed}. It cannot be undone.`;
  const means = `Voiding takes this ${noun} off ${owed} and reverses it in the books: ${total}, ${bookedOn ? `booked on ${bookedOn}` : `dated ${day}`}, with its GST. It cannot be undone.`;
  return kind === 'sales' ? `${means} If your customer already has this invoice, write a credit note instead.` : means;
}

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

  async send(kind: Kind, id: string, year: number, kept = '', known = ''): Promise<'done' | 'here'> {
    if (this.#sending()) return 'here';
    const reason = kept || this.reason().trim();
    this.#unsaid.set(!reason);
    if (!reason) return 'here';
    const bookOn = this.#stopped()?.openDay ?? known;
    this.#sending.set(true);
    try {
      await voidDocument(this.#api, kind, id, { reason, ...(bookOn && { bookOn }) });
      return 'done';
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (error.status === 404) return 'done';
      this.#stopped.set(notVoided(error, year, kind));
      return 'here';
    } finally {
      this.#sending.set(false);
    }
  }
}
