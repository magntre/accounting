import { signal } from '@angular/core';
import { ApiError, unanswered, type Api } from '../api.ts';
import { codeProblem } from '../settings/authenticator-texts.ts';
import { movedDay } from '../moved-words.ts';
import { withReference } from './filing-view.ts';
import { withdrawReturn } from './return-api.ts';
import type { TaxReturnWithdrawn } from '../../../../../libs/api/src/routes.ts';

const refusals: Record<string, string> = {
  withdrawn: 'This return is already withdrawn. Reload the page.',
  amended: 'An amendment of this period was asked for, so this return cannot be withdrawn.',
  later_return: 'A return is recorded for a later period. Withdraw that one first.',
  rounding_unsettled: 'The difference booked with this return is not in the ledger yet. Try again shortly.',
  book_on: 'What is closed has changed, so nothing was changed. Type a new code and press the button again.',
};

const aboutCode = ['code_wrong', 'code_wait', 'not_enrolled', 'authenticator_not_set_up'];

export function withdrawProblem(error: ApiError, timeZone: string): string {
  if (error.details.some(({ code }) => aboutCode.includes(code))) return codeProblem(error, timeZone);
  const known = error.details.find(({ code }) => Object.hasOwn(refusals, code));
  if (known) return refusals[known.code]!;
  if (error.status === 403) return 'You are not allowed to withdraw a return.';
  if (error.status === 401) return 'Sign in again, then try again.';
  if (unanswered(error)) return 'No clear answer, so it may or may not be withdrawn. Reload the page to see.';
  return 'The return was not withdrawn. Reload the page and look at it.';
}

export const closedWords = (bookOn: string) =>
  `Nothing was changed yet. The books are closed for the last day of this period, so the difference booked with this return is undone on ${movedDay(bookOn)}, the first day that is open. Type a new code and press the button again.`;

export class WithdrawStore {
  readonly #api: Api;
  readonly #currency: () => string;
  readonly #timeZone: () => string;
  readonly #sending = signal(false);
  readonly #problem = signal('');
  readonly #bookOn = signal<string | undefined>(undefined);
  readonly sending = this.#sending.asReadonly();
  readonly problem = this.#problem.asReadonly();
  readonly bookOn = this.#bookOn.asReadonly();

  constructor(api: Api, currency: () => string, timeZone: () => string) {
    this.#api = api;
    this.#currency = currency;
    this.#timeZone = timeZone;
  }

  async withdraw(id: string, { was, reason }: TaxReturnWithdrawn, code: string): Promise<boolean> {
    if (this.#sending()) return false;
    this.#sending.set(true);
    this.#problem.set('');
    const bookOn = this.#bookOn();
    try {
      await withdrawReturn(this.#api, id, { was, reason: reason.trim(), code: code.replace(/\s/g, ''), ...(bookOn && { bookOn }) }, this.#currency());
      return true;
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      const closed = error.details.find(({ code }) => code === 'period_locked' || code === 'book_on');
      const coded = error.details.some(({ code }) => aboutCode.includes(code));
      if (!coded) this.#bookOn.set(closed?.value);
      this.#problem.set(closed?.value ? closedWords(closed.value) : withReference(withdrawProblem(error, this.#timeZone()), error));
      return false;
    } finally {
      this.#sending.set(false);
    }
  }
}
