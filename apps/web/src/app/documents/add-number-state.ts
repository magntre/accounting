import { signal } from '@angular/core';
import { ApiError, type Api } from '../api.ts';
import { numberBill } from './documents-api.ts';

const words: Record<string, string> = {
  bill_exists: 'This supplier has a bill with this number already. Check the number, or whether the bill was entered twice.',
  numbered: 'This bill has a number already. Load the page again.',
};

export function notNumbered(error: ApiError): string {
  const [first] = error.details;
  if (first && Object.hasOwn(words, first.code)) return words[first.code]!;
  if (error.status === 403) return 'You are not allowed to change this.';
  if (error.retryable) return 'It may not have gone through. Press Add again: a number is only added once.';
  return `The number was not added.${error.requestId && ` Reference: ${error.requestId}`}`;
}

export class NumberStore {
  readonly #api: Api;
  readonly #sending = signal(false);
  readonly #stopped = signal('');
  readonly sending = this.#sending.asReadonly();
  readonly stopped = this.#stopped.asReadonly();
  readonly number = signal('');

  constructor(api: Api) {
    this.#api = api;
  }

  forget(): void {
    this.#stopped.set('');
  }

  async send(id: string): Promise<'done' | 'here'> {
    if (this.#sending()) return 'here';
    const number = this.number().trim();
    this.#stopped.set(number ? '' : 'Write the number on the bill.');
    if (!number) return 'here';
    this.#sending.set(true);
    try {
      await numberBill(this.#api, id, number);
      return 'done';
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      this.#stopped.set(notNumbered(error));
      return 'here';
    } finally {
      this.#sending.set(false);
    }
  }
}
