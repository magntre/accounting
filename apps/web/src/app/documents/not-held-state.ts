import { signal } from '@angular/core';
import { ApiError } from '../api.ts';

const words: Record<string, string> = {
  claimed: 'A recorded return holds this GST, so the tax invoice stays held.',
  credited: 'A credit note gave back GST that was claimed, so the tax invoice stays held.',
  held_at_coding: 'The line was coded with the tax invoice held. Take the coding back instead.',
  no_tax: 'There is no GST here that needs a tax invoice. Load the page again.',
  not_coded: 'This line is not coded any more. Load the page again.',
  entry_refused: 'The books do not hold this bill. See on the bill how its booking stands.',
};

export function notWithdrawn(error: ApiError): string {
  const [first] = error.details;
  if (first && Object.hasOwn(words, first.code)) return words[first.code]!;
  if (error.status === 403) return 'You are not allowed to change this.';
  if (error.retryable) return 'It may not have gone through. Press the button again: it is only changed once.';
  return `Nothing was changed.${error.requestId && ` Reference: ${error.requestId}`}`;
}

export class NotHeldStore {
  readonly #sending = signal(false);
  readonly #stopped = signal('');
  readonly sending = this.#sending.asReadonly();
  readonly stopped = this.#stopped.asReadonly();

  forget(): void {
    this.#stopped.set('');
  }

  async withdraw(save: () => Promise<void>): Promise<'done' | 'here'> {
    if (this.#sending()) return 'here';
    this.#sending.set(true);
    try {
      await save();
      return 'done';
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      this.#stopped.set(notWithdrawn(error));
      return 'here';
    } finally {
      this.#sending.set(false);
    }
  }
}
