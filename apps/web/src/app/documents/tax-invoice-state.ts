import { signal } from '@angular/core';
import { formatDay } from '../../../../../libs/web/src/format.ts';
import { ApiError } from '../api.ts';

const words: Record<string, string> = {
  bad_date: 'Give the day you got it: today or earlier.',
  held_already: 'A tax invoice is recorded for this already, or it has no GST to claim. Load the page again.',
  not_coded: 'This line is not coded any more. Load the page again.',
  entry_refused: 'The books do not hold this bill. See on the bill how its booking stands.',
};

export function claimedWhen(heldOn: string, year: number): string {
  return `Tax invoice recorded. The GST is claimed in the return that holds the later of ${formatDay(heldOn, year)} and the payment. If that return is already recorded as filed, it goes into a later one, marked Late.`;
}

export function notRecorded(error: ApiError): string {
  const [first] = error.details;
  if (first && Object.hasOwn(words, first.code)) return words[first.code]!;
  if (error.status === 403) return 'You are not allowed to record a tax invoice.';
  if (error.retryable) return 'It may not have gone through. Press the button again: it is only recorded once.';
  return `The tax invoice was not recorded.${error.requestId && ` Reference: ${error.requestId}`}`;
}

export class TaxInvoiceStore {
  readonly #sending = signal(false);
  readonly #stopped = signal('');
  readonly sending = this.#sending.asReadonly();
  readonly stopped = this.#stopped.asReadonly();

  forget(): void {
    this.#stopped.set('');
  }

  async record(heldOn: string, save: (heldOn: string) => Promise<void>): Promise<'done' | 'here'> {
    if (this.#sending()) return 'here';
    if (!heldOn) {
      this.#stopped.set(words['bad_date']!);
      return 'here';
    }
    this.#sending.set(true);
    try {
      await save(heldOn);
      return 'done';
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      this.#stopped.set(notRecorded(error));
      return 'here';
    } finally {
      this.#sending.set(false);
    }
  }
}
