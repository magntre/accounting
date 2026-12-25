import { signal } from '@angular/core';
import { ApiError, type Api } from '../api.ts';
import type { TrialBalance } from '../../../../../libs/api/src/routes.ts';
import { trialBalance } from './reports-api.ts';

export type TrialBalanceState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly error: ApiError }
  | { readonly kind: 'ready'; readonly report: TrialBalance };

export class TrialBalanceStore {
  readonly #api: Api;
  readonly #state = signal<TrialBalanceState>({ kind: 'loading' });
  readonly state = this.#state.asReadonly();
  #turn = 0;

  constructor(api: Api) {
    this.#api = api;
  }

  async load(date: string): Promise<void> {
    const turn = ++this.#turn;
    this.#state.set({ kind: 'loading' });
    try {
      const report = await trialBalance(this.#api, date);
      if (turn === this.#turn) this.#state.set({ kind: 'ready', report });
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (turn === this.#turn) this.#state.set({ kind: 'failed', error });
    }
  }
}
